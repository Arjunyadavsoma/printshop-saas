/**
 * Minimal SQL file runner — executes a .sql file against the build-time
 * database connection.
 *
 * Why not `prisma db execute`: the bunx-resolved Prisma CLI version varies
 * between environments (6.19.2 locally on Vercel, 8.x if bunx fetches
 * fresh), and `db execute` was removed in Prisma 8. A 20-line pg runner is
 * version-proof and needs nothing beyond the `pg` package that is already
 * a dependency. Used by scripts/vercel-build.sh to apply the idempotent
 * ensure-*.sql scripts.
 *
 * TLS posture (2026-11-26 original fix + 2026-12-06 regression): the
 * runner failed on Vercel builds with "self signed certificate in
 * certificate chain" while Prisma connected fine from the same build —
 * managed poolers present certificates Node's chain verifier rejects, and
 * node-postgres verifies whenever the URL's sslmode asks for it. The
 * original fix passed `ssl: { rejectUnauthorized: false }` in the Client
 * config object; that worked while pg let the config override the URL.
 * pg >= 8.14 (pg-connection-string 2.7) inverted the precedence —
 * ConnectionParameters does Object.assign({}, config, parse(url)), so the
 * URL's sslmode=require (a verify-full alias pre-v3) overrides the config
 * ssl with `ssl:{}`, Node's tls.connect defaults rejectUnauthorized back
 * to true, and every ensure-*.sql step fails the build. The URL itself is
 * now normalized to sslmode=no-verify via scripts/lib/pg-tls.mjs —
 * unverified TLS under every pg version, with the config ssl kept as
 * belt-and-braces for older pg. Failures are printed explicitly before
 * exiting, so a future failure is diagnosable from the build log instead
 * of a bare crash banner.
 *
 * Connection hardening (2026-12-06, deploy dpl_8ASD failed with
 * EMAXCONNSESSION — the 15-slot session-mode pooler was fully busy with
 * live serverless connections): connection setup lives in
 * scripts/lib/pg-build-db.mjs — a single client (never a pool) with
 * connect/statement/lock timeouts, connect retries with exponential
 * backoff + jitter on transient pool-exhaustion errors, and
 * DIRECT_DATABASE_URL support (a direct db.<ref>.supabase.co:5432 URL
 * bypasses the pooler entirely when set in Vercel env; falls back to
 * DATABASE_URL when absent).
 *
 * Usage: bun scripts/run-sql-file.mjs <file.sql>
 */
import { readFileSync } from 'node:fs';
import {
  connectWithRetry,
  createBuildClient,
  resolveBuildConnectionString,
} from './lib/pg-build-db.mjs';

const file = process.argv[2];
if (!file) {
  console.error('usage: run-sql-file.mjs <file.sql>');
  process.exit(1);
}
const sql = readFileSync(file, 'utf8');

const { connectionString, source } = resolveBuildConnectionString();
if (!connectionString) {
  console.error('  ✗ failed: neither DIRECT_DATABASE_URL nor DATABASE_URL is set');
  process.exit(1);
}
if (source === 'DIRECT_DATABASE_URL') {
  console.log('  (build DB: direct connection — bypasses the pooler)');
} else {
  console.log('  (build DB: pooled DATABASE_URL — set DIRECT_DATABASE_URL in Vercel to bypass the pooler)');
}

let client;
try {
  client = await connectWithRetry(() => createBuildClient(connectionString), {
    onRetry: (attempt, err, delayMs) => {
      console.error(
        `  ⚠ connect attempt ${attempt} failed (${err instanceof Error ? err.message : String(err)}) — retrying in ${Math.round(delayMs / 1000)}s...`,
      );
    },
  });
} catch (err) {
  console.error(
    `  ✗ failed ${file}: could not connect: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
}

try {
  await client.query(sql);
  console.log(`  ✓ applied ${file}`);
} catch (err) {
  console.error(
    `  ✗ failed ${file}: ${err instanceof Error ? err.message : String(err)}`,
  );
  try {
    await client.end();
  } catch {
    // Ignore — the process is exiting anyway.
  }
  process.exit(1);
}
await client.end();
