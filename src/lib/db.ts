import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

/**
 * Cap the Prisma connection pool when running against PostgreSQL on a
 * serverless runtime (Vercel).
 *
 * Why (2026-12-07 incident — intermittent HTTP 500 "Internal server error"
 * on shopkeeper page loads): every serverless instance constructs its own
 * PrismaClient, and Prisma's default pool size (num_cpus × 2 + 1) can open
 * 10+ connections per cold instance. The Supabase session-mode pooler in
 * front of the database has only 15 slots SHARED by every function
 * instance — a page load that fires several API calls in parallel spins up
 * multiple cold instances at once, their pools open simultaneously, and the
 * pooler rejects the overflow (EMAXCONNSESSION — the same contention the
 * Vercel build script already works around with connection_limit=2 for
 * build-time CLI commands, see scripts/vercel-build.sh). The requests that
 * lose the race 500; retrying a moment later succeeds once the first
 * instances have settled. Capping each instance to 2 connections keeps a
 * burst of cold starts well inside the pooler budget.
 *
 * DQ-001 fix (2026-12-15 audit — pool exhaustion blocked 3 consecutive
 * deploys): the URL's pooler MODE now picks the cap:
 *   - TRANSACTION pooler (port 6543, `pooler.supabase.com` host): the
 *     recommended runtime URL for serverless. Each instance gets
 *     `pgbouncer=true&connection_limit=1&pool_timeout=10` — transaction
 *     mode cannot safely share prepared statements across pool sessions,
 *     so Prisma MUST run in pgBouncer mode, and 1 connection per instance
 *     is the whole point of transaction pooling (dozens of serverless
 *     instances fit in a small shared budget instead of each holding
 *     dedicated session slots). Idle session accumulation (the observed
 *     15 idle sessions, oldest ~40 days) cannot happen on transaction
 *     mode — sessions are held only for the duration of a transaction.
 *   - SESSION pooler (port 5432 at a pooler host) or a direct
 *     db.<ref>.supabase.co URL: connection_limit=2 & pool_timeout=10 as
 *     before.
 *
 * Non-PostgreSQL URLs (local dev SQLite `file:`) are returned untouched,
 * and an explicit connection_limit already present in the URL is respected.
 */
function withServerlessPoolCap(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return rawUrl
  // Only PostgreSQL URLs get the pool cap — SQLite (file:) and anything
  // else is left exactly as configured.
  if (!/^postgres(ql)?:\/\//i.test(rawUrl)) return rawUrl
  // Respect an explicit connection_limit the operator already set.
  if (/[?&]connection_limit=/i.test(rawUrl)) return rawUrl
  const isPoolerHost = /pooler\.supabase\.com/i.test(rawUrl)
  const isTransactionPort = /:6543(\/|\?|$)/.test(rawUrl)
  const sep = rawUrl.includes('?') ? '&' : '?'
  if (isPoolerHost && isTransactionPort) {
    // Transaction pooler: pgBouncer-compat mode + a single connection per
    // instance (see the DQ-001 note above). Also force pgbouncer=true
    // when missing so Prisma disables incompatible prepared-statement
    // reuse even if the operator forgot it.
    const withPgbouncer = /[?&]pgbouncer=/i.test(rawUrl)
      ? rawUrl
      : `${rawUrl}${sep}pgbouncer=true`
    const sep2 = withPgbouncer.includes('?') ? '&' : '?'
    return `${withPgbouncer}${sep2}connection_limit=1&pool_timeout=10&connect_timeout=10`
  }
  return `${rawUrl}${sep}connection_limit=2&pool_timeout=10&connect_timeout=10`
}

// In dev: log every SQL query (useful for debugging).
// In production: log only warnings + errors (avoids noisy stdout, reduces
// log volume, and avoids logging query structure — Prisma parameterizes
// queries so no actual values leak, but the structure is unnecessarily
// verbose in production logs).
const cappedUrl = withServerlessPoolCap(process.env.DATABASE_URL)
export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'production' ? ['warn', 'error'] : ['query'],
    // Only override the datasource URL when we actually have one to pass —
    // an explicit `url: undefined` would clobber the schema's
    // env("DATABASE_URL") resolution.
    ...(cappedUrl ? { datasources: { db: { url: cappedUrl } } } : {}),
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
