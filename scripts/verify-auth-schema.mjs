/**
 * AUTH-SCHEMA VERIFICATION GATE (2026-12-05 production incident fix)
 *
 * HARD GATE for scripts/vercel-build.sh: after the ensure-*.sql steps run,
 * verify that the database actually has the schema the AUTH PATH needs.
 * If any object is missing, EXIT 1 so the deployment FAILS LOUDLY.
 *
 * WHY THIS EXISTS: on Dec 4–5 the production deploys looked green while
 * every login returned 500 INTERNAL_ERROR — the shipped Prisma client
 * SELECTs User.isAdmin / User.adminPermissions / User.isSuperAdmin, but
 * the schema-sync steps (prisma migrate deploy on the empty
 * _prisma_migrations chain; prisma db push refusing on the
 * Order.[shopId, customerToken] drift) failed silently on every build.
 * "Build succeeded" must never again mean "auth is broken in production".
 *
 * What is checked (the minimum for login + session refresh + logout):
 *   1. User."isAdmin", User."adminPermissions", User."isSuperAdmin" columns
 *      — queried by EVERY login (SELECT of all model columns) and by
 *        withAuth on every authenticated request.
 *   2. The "RefreshToken" table — written by every successful login
 *      (issueRefreshToken) and consumed by /auth/refresh rotation.
 *
 * Usage: bun scripts/verify-auth-schema.mjs
 *   exits 0 = schema present; exits 1 = missing objects (fails the build).
 *   Skipped (exit 0) when DATABASE_URL is unset so local/preview builds
 *   without a database still work — mirroring vercel-build.sh's gating.
 */
import pg from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.log('  (verify-auth-schema: DATABASE_URL not set — skipping gate)');
  process.exit(0);
}

const sslDisabled = /sslmode=disable/i.test(connectionString);
const client = new pg.Client({
  connectionString,
  // Same TLS posture as run-sql-file.mjs: Neon/Supabase pooler certificates
  // fail Node's chain verification; Prisma's engine doesn't trip on them,
  // so the SQL tooling must not either.
  ...(sslDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
});

const missing = [];

try {
  await client.connect();

  // 1. The three Phase-D admin-permission columns on "User".
  const columns = await client.query(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'User'
      AND column_name IN ('isAdmin', 'adminPermissions', 'isSuperAdmin')
  `);
  const present = new Set(columns.rows.map((r) => r.column_name));
  for (const col of ['isAdmin', 'adminPermissions', 'isSuperAdmin']) {
    if (!present.has(col)) missing.push(`User."${col}"`);
  }

  // 2. The RefreshToken rotation table.
  const tables = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'RefreshToken'
  `);
  if (tables.rows.length === 0) missing.push('table "RefreshToken"');
} catch (err) {
  console.error(
    `  ✗ verify-auth-schema: database check failed: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
} finally {
  try {
    await client.end();
  } catch {
    // ignore — exiting anyway
  }
}

if (missing.length > 0) {
  console.error('  ✗ verify-auth-schema: AUTH PATH SCHEMA IS MISSING:');
  for (const m of missing) console.error(`  ✗   - ${m}`);
  console.error('  ✗ Login would 500 for every user (Prisma P2022 / P2021).');
  console.error('  ✗ The ensure-*.sql steps above failed — fix them before deploying.');
  console.error('  ✗ Refusing to complete a build that would ship broken auth.');
  process.exit(1);
}

console.log('  ✓ verify-auth-schema: auth-path schema verified (User admin columns + RefreshToken)');
process.exit(0);
