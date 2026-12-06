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
import pg from 'pg';
import { isSslDisabled, withNoVerifySsl } from './pg-tls.mjs';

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
 * DIRECT_DATABASE_URL (optional, set in Vercel env) is a DIRECT
 * (non-pooled) Postgres URL, e.g.
 *   postgresql://postgres:<password>@db.duyharicyurufmsjyhgs.supabase.co:5432/postgres
 * It bypasses the 15-slot session pooler entirely, so build-time DDL can
 * never be starved by live traffic. When it is absent everything falls
 * back to DATABASE_URL exactly as before — no behaviour change.
 *
 * Returns { connectionString, source } where source is the env var name
 * that supplied the URL ('DIRECT_DATABASE_URL' | 'DATABASE_URL'), or
 * { connectionString: undefined, source: null } when neither is set.
 * The URL itself is never logged by this module — callers log only `source`.
 */
export function resolveBuildConnectionString(env = process.env) {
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
 * Build a single pg.Client for build-time work: one connection (never a
 * pool), unverified TLS per pg-tls.mjs, and fail-fast timeouts so a stuck
 * connect / statement / lock does not hang the build until the shell
 * `timeout` backstop kills it.
 */
export function createBuildClient(connectionString, overrides = {}) {
  const sslDisabled = isSslDisabled(connectionString);
  return new pg.Client({
    connectionString: withNoVerifySsl(connectionString),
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
    const client = createClient();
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
