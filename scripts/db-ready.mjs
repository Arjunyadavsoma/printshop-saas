/**
 * scripts/db-ready.mjs — build-time database readiness probe (2026-12-12
 * production-recovery policy).
 *
 * WHY: `prisma migrate deploy` in the old build script used a single
 * DIRECT_DATABASE_URL with NO fallback. Supabase's direct host
 * (db.<ref>.supabase.co) is IPv6-ONLY (AAAA record, no A record) and the
 * Vercel builder has IPv4-only egress, so every build's migrate deploy died
 * with P1001 "Can't reach database server" while the pooled DATABASE_URL
 * worked fine for the ensure scripts (connectBuildClient() falls back) and
 * for runtime queries. The build then LOGGED the failure and continued,
 * shipping READY deployments whose schema was not current.
 *
 * New policy: verify database readiness BEFORE any migration command, pick
 * the first REACHABLE candidate URL for all build-time DB work, and fail the
 * build with an actionable, sanitized message when nothing can connect.
 *
 * Contract:
 *   stdout: exactly one line — "ok DIRECT_DATABASE_URL" or "ok DATABASE_URL"
 *           (the first candidate that connected and answered SELECT 1).
 *   stderr: one diagnostic line per candidate — env-var label, host:port,
 *           and the failure class. Hostnames and error classes only; URLs,
 *           passwords and query params are never printed.
 *   exit 0  — a candidate is ready (the summary line names it).
 *   exit 3  — no candidate could connect (or neither env var is set).
 *
 * Candidates are probed in the same order connectBuildClient() uses
 * (DIRECT_DATABASE_URL first, pooled DATABASE_URL second) so the choice here
 * matches the connection the node tools would make.
 *
 * Usage: bun scripts/db-ready.mjs
 */
import { createBuildClient, connectWithRetry } from './lib/pg-build-db.mjs';

/** Extract `host:port` from a postgres URL for logging — never credentials. */
function hostPort(url) {
  const match = String(url).match(/@([^:/?\s]+):(\d+)/);
  return match ? `${match[1]}:${match[2]}` : '(unparsed)';
}

const candidates = [];
if (process.env.DIRECT_DATABASE_URL) {
  // DQ-002 fail-fast: a malformed DIRECT_DATABASE_URL (the observed
  // production value has a DOUBLED '@' in the username segment, e.g.
  // postgresql://postgres.x@ref@aws-0...:5432) can never connect — probing
  // it burns the connect timeout on every candidate walk. Detect the
  // malformed shape up front, name the problem for the operator, and skip
  // straight to the pooled DATABASE_URL.
  const direct = process.env.DIRECT_DATABASE_URL;
  const atCount = (direct.match(/@/g) ?? []).length;
  const parses = (() => {
    try {
      const u = new URL(direct);
      return (u.protocol === 'postgresql:' || u.protocol === 'postgres:') && !!u.hostname;
    } catch {
      return false;
    }
  })();
  if (!parses || atCount > 1) {
    console.error(
      `  ✗ db-ready: DIRECT_DATABASE_URL is MALFORMED (${!parses ? 'does not parse as a postgres URL' : `contains ${atCount} '@' separators — doubled '@' in the user segment`}).`,
    );
    console.error(
      '  ✗ Fix it in Vercel env to the session-pooler URL (postgresql://postgres.<ref>@aws-0-<region>.pooler.supabase.com:5432/postgres) or unset it.',
    );
  } else {
    candidates.push(['DIRECT_DATABASE_URL', direct]);
  }
}
if (process.env.DATABASE_URL) {
  candidates.push(['DATABASE_URL (pooled)', process.env.DATABASE_URL]);
}

if (candidates.length === 0) {
  console.error('  ✗ db-ready: neither DIRECT_DATABASE_URL nor DATABASE_URL is set.');
  process.exit(3);
}

for (const [label, url] of candidates) {
  let client;
  try {
    client = await connectWithRetry(() => createBuildClient(url), {
      maxAttempts: 2,
      onRetry: (attempt, err, delayMs) => {
        console.error(
          `  ⚠ db-ready ${label} (${hostPort(url)}): attempt ${attempt} failed (${err instanceof Error ? err.message : String(err)}) — retrying in ${Math.round(delayMs / 1000)}s...`,
        );
      },
    });
    await client.query('SELECT 1');
    await client.end();
    console.error(`  ✓ db-ready: ${label} (${hostPort(url)}) reachable — SELECT 1 ok`);
    console.log(`ok ${label === 'DATABASE_URL (pooled)' ? 'DATABASE_URL' : 'DIRECT_DATABASE_URL'}`);
    process.exit(0);
  } catch (err) {
    try {
      await client.end();
    } catch {
      // The connection never established (or is already dead).
    }
    console.error(
      `  ✗ db-ready: ${label} (${hostPort(url)}) unreachable — ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

console.error('  ✗ db-ready: no candidate connection could be established.');
process.exit(3);
