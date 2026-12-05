/**
 * Minimal SQL file runner — executes a .sql file against DATABASE_URL.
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
 * Usage: bun scripts/run-sql-file.mjs <file.sql>
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { isSslDisabled, withNoVerifySsl } from './lib/pg-tls.mjs';

const file = process.argv[2];
if (!file) {
  console.error('usage: run-sql-file.mjs <file.sql>');
  process.exit(1);
}
const sql = readFileSync(file, 'utf8');

const rawConnectionString = process.env.DATABASE_URL;
const sslDisabled = isSslDisabled(rawConnectionString);
const client = new pg.Client({
  // The URL must carry sslmode=no-verify itself: pg >= 8.14 lets the URL's
  // sslmode override the config ssl below, so normalizing the URL is the
  // only way to land on unverified TLS with current pg. The config ssl is
  // kept for older pg where config-over-URL still holds.
  connectionString: withNoVerifySsl(rawConnectionString),
  ...(sslDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
});
try {
  await client.connect();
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
