/**
 * Shared build-time Postgres helpers for Vercel build scripts.
 *
 * WHY THIS EXISTS (2026-12-06, deploy dpl_8ASD): the auth-critical ensure
 * step failed with EMAXCONNSESSION — Supabase's session-mode pooler has
 * 15 slots, and the build's connections compete with live serverless
 * functions holding pooled connections. A retry 4 minutes later succeeded,
 * so this is transient contention, not a broken schema. The build tooling
 * therefore has to (a) use as few connections as possible, (b) fail fast
 * when a connection or statement sticks, and (c) retry transient
 * connection failures with backoff + jitter instead of a single attempt
 * followed by fixed 15s sleeps.
 *
 * What this module provides:
 *   - resolveBuildConnectionString(): prefer DIRECT_DATABASE_URL (a direct
 *     db.<ref>.supabase.co:5432 connection that bypasses the pooler
 *     entirely) when set, else DATABASE_URL. Nothing here changes the
 *     production DATABASE_URL value or any Supabase pooler setting.
 *   - createBuildClient(): a single pg.Client (never a pool) with a
 *     connect timeout, a statement timeout and a lock timeout, so a stuck
 *     step fails fast and the shell retry loop can try again cleanly.
 *   - connectWithRetry(): retries ONLY transient connection errors
 *     (pool exhaustion, reset/timeout) with exponential backoff + jitter.
 *     A genuinely broken schema / auth error still fails immediately.
 *   - withConnectionLimit(): bounds Prisma CLI commands (migrate deploy,
 *     db push) to a small pool instead of Prisma's default
 *     (2 * CPUs + 1) connections per command.
 *
 * Scope: build-time tooling only (scripts/run-sql-file.mjs,
 * scripts/verify-auth-schema.mjs, scripts/vercel-build.sh). The runtime
 * app connects via Prisma and is unaffected.
 *
 * TLS posture: reuses scripts/lib/pg-tls.mjs (sslmode=no-verify) — see
 * that file for the pg >= 8.14 precedence history.
 */
import { setDefaultResultOrder } from 'node:dns';
import { lookup } from 'node:dns/promises';
import pg from 'pg';
import { isSslDisabled, withNoVerifySsl } from './pg-tls.mjs';

// Prefer IPv4 DNS resolution when the host publishes both A and AAAA
// records. NOTE: Supabase's DIRECT host (db.<ref>.supabase.co) is
// IPv6-ONLY — it has no A record (dns.resolve4 returns ENOTFOUND), so
// this preference has no effect for the direct endpoint. The real fix
// for the direct host is connectBuildClient()'s fallback to the pooled
// DATABASE_URL (a different host that serves IPv4). This setting is
// kept as a belt-and-braces for any host that IS dual-stack, and is
// harmless when there is no IPv4 to prefer.
setDefaultResultOrder('ipv4first');

/** How long a single connect() may take before it fails fast. */
export const BUILD_CONNECT_TIMEOUT_MS = 8000;
/** Server-side cap per statement in an ensure-*.sql file. */
export const BUILD_STATEMENT_TIMEOUT_MS = 25000;
/** Server-side cap waiting for a DDL lock (live traffic may hold locks). */
export const BUILD_LOCK_TIMEOUT_MS = 5000;
/** Client-side read timeout per query (backstop behind statement_timeout). */
export const BUILD_QUERY_TIMEOUT_MS = 30000;
/** Default connect-retry budget for one run-sql-file / verify invocation. */
export const DEFAULT_CONNECT_ATTEMPTS = 5;

/**
 * Which connection string the build-time tools should use.
 *
 * Resolution order (DQ-002 fix — "single probe, cache the result for the
 * whole build"):
 *   1. PRINTSHOP_BUILD_DB_URL — the URL PINNED by scripts/db-ready.mjs at
 *      the very top of the build (the first candidate that actually
 *      answered SELECT 1). vercel-build.sh exports it after the probe, so
 *      every subsequent ensure step connects DIRECTLY to the known-good
 *      URL instead of re-probing DIRECT_DATABASE_URL (malformed +
 *      IPv6-only) with a full retry budget — the defect that inflated
 *      builds by ~10 minutes (13 ensure steps × 5 retries × backoff).
 *   2. DIRECT_DATABASE_URL (optional, set in Vercel env) — a DIRECT
 *      (non-pooled) Postgres URL that bypasses the 15-slot session
 *      pooler. When malformed/unreachable the fallback below still
 *      applies.
 *   3. DATABASE_URL (pooled).
 *
 * Returns { connectionString, source } where source names the env var
 * that supplied the URL ('PRINTSHOP_BUILD_DB_URL' |
 * 'DIRECT_DATABASE_URL' | 'DATABASE_URL'), or
 * { connectionString: undefined, source: null } when none is set.
 * The URL itself is never logged by this module — callers log only `source`.
 */
export function resolveBuildConnectionString(env = process.env) {
  const pinned = env.PRINTSHOP_BUILD_DB_URL;
  if (pinned) return { connectionString: pinned, source: 'PRINTSHOP_BUILD_DB_URL' };
  const direct = env.DIRECT_DATABASE_URL;
  if (direct) return { connectionString: direct, source: 'DIRECT_DATABASE_URL' };
  const pooled = env.DATABASE_URL;
  if (pooled) return { connectionString: pooled, source: 'DATABASE_URL' };
  return { connectionString: undefined, source: null };
}

/**
 * True when the error is a TRANSIENT connection failure worth retrying:
 * pool exhaustion (Supabase PgBouncer EMAXCONNSESSION / Postgres 53300),
 * or a reset/timeout/refused socket. Everything else — auth failures,
 * TLS errors, validation errors, missing relations — is NOT transient and
 * must fail immediately so a genuinely broken build is never masked as
 * "still retrying".
 */
export function isTransientConnectionError(err) {
  if (!err) return false;
  const code = err.code || '';
  if (code === '53300' || code === '57P03') return true; // too_many_connections / cannot_connect_now
  if (['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE'].includes(code)) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /EMAXCONNSESSION|maxclientsinsessionmode|max clients reached|too many clients|too many connections|remaining connection slots|connection terminated|timed out|timeout/i.test(
    message,
  );
}

/**
 * Exponential backoff with jitter for retry attempt `attempt` (0-based).
 *   delay = min(maxMs, baseMs * 2^attempt) + random() * jitterMs
 * `random` is injectable so tests can assert exact delays.
 */
export function backoffDelayMs(
  attempt,
  { baseMs = 1000, maxMs = 8000, jitterMs = 500, random = Math.random } = {},
) {
  const backoff = Math.min(maxMs, baseMs * 2 ** attempt);
  return backoff + Math.floor(random() * jitterMs);
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolve the hostname in a postgres connection string to its IPv4
 * address via string surgery (no URL reparse, so passwords and query
 * params are untouched). Belt-and-braces behind
 * setDefaultResultOrder('ipv4first'): if the host is already an IP,
 * localhost, or resolution fails, the URL is returned unchanged so pg
 * resolves it normally (ipv4first still applies). When resolution
 * succeeds the URL's `@host:port` segment is rewritten to
 * `@<ipv4>:port`, so pg connects to the IPv4 endpoint directly —
 * dodging any Node version quirk where tls.connect / net.connect might
 * still prefer the AAAA record.
 *
 * TLS note: sslmode=no-verify (rejectUnauthorized:false) means the cert
 * hostname is not checked, so connecting by IP is safe. Supabase's DIRECT
 * endpoint does not route by SNI (only the pooler/edge does), so omitting
 * servername is correct for direct connections.
 */
async function resolveIpv4Host(connectionString) {
  if (!connectionString) return connectionString;
  // Match `@HOST:PORT` in postgresql://user:pass@host:port/db?params —
  // the host is between the credentials '@' and the port ':'.
  const match = connectionString.match(/@([^:/?\s]+):(\d+)/);
  if (!match) return connectionString;
  const host = match[1];
  const port = match[2];
  if (/^[\d.]+$/.test(host) || host === 'localhost') return connectionString;
  try {
    const result = await lookup(host, { family: 4, all: false });
    if (result && result.address) {
      return connectionString.replace(`@${host}:${port}`, `@${result.address}:${port}`);
    }
  } catch {
    // Resolution failed — return the original URL; pg will resolve it
    // and setDefaultResultOrder('ipv4first') still prefers IPv4.
  }
  return connectionString;
}

/**
 * Build a single pg.Client for build-time work: one connection (never a
 * pool), unverified TLS per pg-tls.mjs, and fail-fast timeouts so a stuck
 * connect / statement / lock does not hang the build until the shell
 * `timeout` backstop kills it.
 *
 * Now async: resolves the connection-string host to IPv4 first (see
 * resolveIpv4Host) so the connection lands on Supabase's working IPv4
 * endpoint instead of the IPv6 address that refuses connections.
 * Callers pass this as the factory to connectWithRetry, which awaits it.
 */
export async function createBuildClient(connectionString, overrides = {}) {
  const sslDisabled = isSslDisabled(connectionString);
  const noVerifyUrl = withNoVerifySsl(connectionString);
  const resolvedUrl = await resolveIpv4Host(noVerifyUrl);
  return new pg.Client({
    connectionString: resolvedUrl,
    ...(sslDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
    connectionTimeoutMillis: BUILD_CONNECT_TIMEOUT_MS,
    statement_timeout: BUILD_STATEMENT_TIMEOUT_MS,
    lock_timeout: BUILD_LOCK_TIMEOUT_MS,
    query_timeout: BUILD_QUERY_TIMEOUT_MS,
    ...overrides,
  });
}

/**
 * Connect with retries on transient failures only.
 *
 * `createClient` is a zero-arg factory returning a fresh pg.Client (a
 * client whose connect() failed must not be reused). On a transient
 * error the failed client is ended quietly and the next attempt waits
 * backoffDelayMs(attempt) — so a pool slot freed a few seconds later is
 * picked up instead of failing the whole build step. Non-transient
 * errors rethrow immediately; after `maxAttempts` the last error is
 * rethrown so the caller (and the shell retry loop above it) sees the
 * real failure.
 *
 * `onRetry` is called as onRetry(attemptNumber, error, delayMs), where
 * attemptNumber is 1-based, so callers can log the wait. `sleep` and
 * tests; defaults are the real timer / Math.random.
 */
export async function connectWithRetry(
  createClient,
  {
    maxAttempts = DEFAULT_CONNECT_ATTEMPTS,
    baseMs = 1000,
    maxMs = 8000,
    jitterMs = 500,
    random = Math.random,
    sleep = defaultSleep,
    onRetry = () => {},
  } = {},
) {
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // createClient may now be async (createBuildClient resolves IPv4
    // before constructing the pg.Client), so await the factory.
    const client = await createClient();
    try {
      await client.connect();
      return client;
    } catch (err) {
      lastError = err;
      try {
        await client.end();
      } catch {
        // Ignore — the connection never established (or is already dead).
      }
      if (!isTransientConnectionError(err) || attempt === maxAttempts - 1) {
        throw err;
      }
      const delayMs = backoffDelayMs(attempt, { baseMs, maxMs, jitterMs, random });
      onRetry(attempt + 1, err, delayMs);
      await sleep(delayMs);
    }
  }
  // Unreachable (the loop either returns or throws), but keeps the
  // control flow explicit for readers and type-checkers.
  throw lastError;
}

/**
 * Return the URL with Prisma's `connection_limit` query param set to
 * `limit` (replacing it when already present). Prisma CLI commands
 * default to a pool of 2 * CPUs + 1 connections; build-time migrate/db
 * push run strictly serially, so a limit of 2 leaves pooler slots for
 * live traffic when DIRECT_DATABASE_URL is absent. Pure string surgery —
 * no connection is opened.
 */
export function withConnectionLimit(rawUrl, limit = 2) {
  if (!rawUrl) return rawUrl;
  if (/[?&]connection_limit=/i.test(rawUrl)) {
    return rawUrl.replace(/([?&])connection_limit=[^&]*/i, `$1connection_limit=${limit}`);
  }
  return rawUrl + (rawUrl.includes('?') ? '&' : '?') + `connection_limit=${limit}`;
}

/**
 * Connect a build-time pg.Client, trying DIRECT_DATABASE_URL first and
 * falling back to DATABASE_URL (pooled) if the direct connection is
 * unreachable. Each URL gets connectWithRetry's full retry budget.
 *
 * WHY THE FALLBACK (2026-12-06, deploy of c4602cc): Supabase's DIRECT
 * host (db.<ref>.supabase.co) resolves to IPv6-ONLY — it has no A
 * (IPv4) record, so neither setDefaultResultOrder('ipv4first') nor
 * resolveIpv4Host() can produce an IPv4 address. The IPv6 endpoint
 * refuses connections from the Vercel builder (ECONNREFUSED
 * 2406:da18:...:5432) on every retry. The POOLED host
 * (aws-0-<region>.pooler.supabase.com) is a different host on AWS that
 * serves IPv4, so the fallback connection succeeds. The pooled URL was
 * the original build-time connection before DIRECT_DATABASE_URL was
 * introduced (for pool-exhaustion avoidance); this restores it as a
 * fallback when the direct endpoint is unreachable.
 *
 * Returns the connected pg.Client. Throws the last error if every
 * candidate URL is unreachable or neither env var is set. Callers
 * should catch and exit with a "connection unreachable" exit code (75)
 * so the shell script can distinguish a connectivity failure (non-fatal
 * for the auth gates — the schema was applied by previous deploys) from
 * a genuine schema/SQL failure (fatal).
 *
 * `options` is forwarded to each connectWithRetry call (maxAttempts,
 * sleep, etc.). The onRetry callback is set per-URL with the URL label
 * so the build log shows which connection is retrying.
 */
export async function connectBuildClient(options = {}) {
  // DQ-002: the PINNED probe result short-circuits the candidate walk —
  // db-ready.mjs already established which URL is reachable at the top of
  // the build, so ensure steps connect straight to it with NO DIRECT
  // retries (the old per-step re-probe of the malformed IPv6-only
  // DIRECT_DATABASE_URL wasted minutes on every one of ~13 steps).
  const pinned = process.env.PRINTSHOP_BUILD_DB_URL;
  if (pinned) {
    return connectWithRetry(() => createBuildClient(pinned), {
      ...options,
      onRetry: (attempt, err, delayMs) => {
        console.error(
          `  ⚠ PRINTSHOP_BUILD_DB_URL: connect attempt ${attempt} failed (${err instanceof Error ? err.message : String(err)}) — retrying in ${Math.round(delayMs / 1000)}s...`,
        );
      },
    });
  }

  const direct = process.env.DIRECT_DATABASE_URL;
  const pooled = process.env.DATABASE_URL;
  const candidates = [];
  if (direct) candidates.push({ url: direct, label: 'DIRECT_DATABASE_URL' });
  if (pooled && pooled !== direct) candidates.push({ url: pooled, label: 'DATABASE_URL (pooled)' });

  if (candidates.length === 0) {
    const err = new Error('neither DIRECT_DATABASE_URL nor DATABASE_URL is set');
    err.code = 'ENODATABASEURL';
    throw err;
  }

  let lastError;
  for (let i = 0; i < candidates.length; i++) {
    const { url, label } = candidates[i];
    try {
      const client = await connectWithRetry(() => createBuildClient(url), {
        ...options,
        onRetry: (attempt, err, delayMs) => {
          console.error(
            `  ⚠ ${label}: connect attempt ${attempt} failed (${err instanceof Error ? err.message : String(err)}) — retrying in ${Math.round(delayMs / 1000)}s...`,
          );
        },
      });
      if (i > 0) {
        console.log(`  ✓ fell back to ${label} (direct connection unreachable)`);
      }
      return client;
    } catch (err) {
      lastError = err;
      if (i < candidates.length - 1) {
        console.error(`  ⚠ ${label} unreachable — falling back to pooled DATABASE_URL...`);
      }
    }
  }
  throw lastError;
}
