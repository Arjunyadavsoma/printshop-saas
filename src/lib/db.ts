import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

// In dev: log every SQL query (useful for debugging).
// In production: log only warnings + errors (avoids noisy stdout, reduces
// log volume, and avoids logging query structure — Prisma parameterizes
// queries so no actual values leak, but the structure is unnecessarily
// verbose in production logs).
export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'production' ? ['warn', 'error'] : ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

/**
 * The provider of the GENERATED Prisma client ('postgresql', 'sqlite', …).
 *
 * Read from the engine config (internal but stable across Prisma 6.x);
 * returns 'postgresql' when unavailable so callers fail safe toward the
 * canonical provider. The container uses this to distinguish the repo's
 * local-dev SQLite workflow (scripts/dev-sqlite.mjs → `bun run
 * dev:generate` regenerates the client from the SQLite clone, so a
 * `file:` DATABASE_URL is valid) from a stale PostgreSQL client that would
 * crash on a `file:` URL with "the URL must start with the protocol
 * `postgresql:`".
 */
export function activePrismaProvider(): string {
  const engine = (db as unknown as { _engineConfig?: { activeProvider?: string } })._engineConfig
  return engine?.activeProvider ?? 'postgresql'
}