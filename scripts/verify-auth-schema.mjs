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
 *   Skipped (exit 0) when neither DIRECT_DATABASE_URL nor DATABASE_URL is
 *   set so local/preview builds without a database still work — mirroring
 *   vercel-build.sh's gating.
 */
import {
  connectWithRetry,
  createBuildClient,
  resolveBuildConnectionString,
} from './lib/pg-build-db.mjs';

const { connectionString } = resolveBuildConnectionString();
if (!connectionString) {
  console.log('  (verify-auth-schema: neither DIRECT_DATABASE_URL nor DATABASE_URL is set — skipping gate)');
  process.exit(0);
}

// Same TLS posture as run-sql-file.mjs (see scripts/lib/pg-tls.mjs): the
// URL's sslmode is normalized to no-verify because pg >= 8.14 lets it
// override the config-object ssl, and Neon/Supabase pooler certificates
// fail Node's chain verification ("self signed certificate in certificate
// chain"). Prisma's engine doesn't trip on them, so this gate must not
// either — otherwise the verification step itself would fail every build
// the same way the ensure step did.
//
// Connection hardening (2026-12-06, dpl_8ASD EMAXCONNSESSION): connect
// retries with exponential backoff + jitter on transient pool-exhaustion
// errors, via scripts/lib/pg-build-db.mjs, and DIRECT_DATABASE_URL support
// (direct connection bypassing the pooler when set). The HARD GATE is
// unchanged: a successful connection that finds missing schema still
// exits 1, and a connection that never establishes after retries also
// exits 1 — only the *transient* failure mode is retried, never the
// verdict. The pg client is created inside pg-build-db.mjs.

const missing = [];

let client;
try {
  client = await connectWithRetry(() => createBuildClient(connectionString), {
    onRetry: (attempt, err, delayMs) => {
      console.error(
        `  ⚠ verify-auth-schema: connect attempt ${attempt} failed (${err instanceof Error ? err.message : String(err)}) — retrying in ${Math.round(delayMs / 1000)}s...`,
      );
    },
  });
} catch (err) {
  console.error(
    `  ✗ verify-auth-schema: database check failed: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
}

try {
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
