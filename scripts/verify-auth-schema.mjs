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
 * What is checked (the minimum for login + session refresh + logout +
 * admin MFA + support ticketing + the consumer identity space):
 *   1. User."isAdmin", User."adminPermissions", User."isSuperAdmin" columns
 *      — queried by EVERY login (SELECT of all model columns) and by
 *        withAuth on every authenticated request.
 *   2. The "RefreshToken" table — written by every successful login
 *      (issueRefreshToken) and consumed by /auth/refresh rotation.
 *   3. The four admin-auth tables — AdminMfa, AdminBackupCode,
 *      AdminAuthChallenge, AdminSession — required by the admin login
 *      pipeline (TOTP enrollment/verification, backup-code redemption,
 *      challenge tracking, server-side session revocation). Without them
 *      every admin login 500s (Prisma P2021).
 *   4. The "SupportTicket" table — written by every /contact submission
 *      and read by the status-check endpoint.
 *   5. (2026-12-12 recovery) CustomerAccount."passwordHash" + the
 *      "CustomerAccount" and "CustomerResetToken" tables — the consumer
 *      email+password and forgot/reset paths. The 3b0537f deployment
 *      shipped AUTH-1 with CustomerResetToken silently missing: the
 *      forgot-password INSERT failed into a swallowed catch and the UI
 *      claimed "sent" while no email could ever go out. A build that
 *      cannot prove these objects exist must never look green.
 *
 * Usage: bun scripts/verify-auth-schema.mjs
 *   exits 0  = schema present.
 *   exits 1  = missing objects (fails the build — broken auth).
 *   exits 75 = database unreachable from the build machine (non-fatal in
 *              vercel-build.sh — the schema was applied by previous deploys;
 *              retrying cannot fix a connectivity issue).
 *   Skipped (exit 0) when neither DIRECT_DATABASE_URL nor DATABASE_URL is
 *   set so local/preview builds without a database still work — mirroring
 *   vercel-build.sh's gating.
 */
import { connectBuildClient } from './lib/pg-build-db.mjs';

const hasDbUrl = !!(process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL);
if (!hasDbUrl) {
  console.log('  (verify-auth-schema: neither DIRECT_DATABASE_URL nor DATABASE_URL is set — skipping gate)');
  process.exit(0);
}

// Same TLS posture as run-sql-file.mjs (see scripts/lib/pg-tls.mjs): the
// URL's sslmode is normalized to no-verify because pg >= 8.14 lets it
// override the config-object ssl, and Neon/Supabase pooler certificates
// fail Node's chain verification ("self signed certificate in
// certificate chain"). Prisma's engine doesn't trip on them, so this
// gate must not either — otherwise the verification step itself would
// fail every build the same way the ensure step did.
//
// Connection strategy (2026-12-06, deploy of c4602cc): connectBuildClient
// tries DIRECT_DATABASE_URL first and falls back to the pooled
// DATABASE_URL when the direct endpoint is unreachable (Supabase's
// direct host is IPv6-only and refuses connections from the Vercel
// builder). Exit 75 = "cannot verify". 2026-12-12 policy: vercel-build.sh
// now treats 75 as FATAL too — the db-ready precheck proved reachability
// minutes earlier, so a build that cannot VERIFY the auth schema must
// never report success. A successful connection that finds missing
// schema still exits 1.

const missing = [];

let client;
try {
  client = await connectBuildClient();
} catch (err) {
  console.error(
    `  ⚠ verify-auth-schema: database unreachable: ${err instanceof Error ? err.message : String(err)}`,
  );
  console.error('  ⚠ Cannot verify the auth schema — the build machine cannot connect to the database.');
  console.error('  ⚠ 2026-12-12 policy: vercel-build.sh now treats this (exit 75) as FATAL —');
  console.error('  ⚠ the db-ready precheck proved reachability minutes earlier, so a build that cannot');
  console.error('  ⚠ VERIFY the auth schema must never report success. Retry the deployment.');
  process.exit(75);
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

  // 1b. CustomerAccount.passwordHash (2026-12-12 recovery): the customer
  //     email+password sign-in path SELECTs/UPDATEs this column on every
  //     login and password reset — migration 20261207180000 had no ensure
  //     coverage; this gate now proves the column exists.
  const custColumns = await client.query(`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'CustomerAccount'
      AND column_name IN ('passwordHash')
  `);
  const custPresent = new Set(custColumns.rows.map((r) => r.column_name));
  if (!custPresent.has('passwordHash')) missing.push('CustomerAccount."passwordHash"');

  // 2. The RefreshToken rotation table + the four admin-auth tables +
  //    SupportTicket — all required by the login + admin MFA + support
  //    submission paths. A missing table means Prisma P2021 at runtime.
  //    CustomerAccount backs the consumer identity space (email+password and
  //    Google/Clerk sign-in); CustomerResetToken backs the customer
  //    forgot/reset flow (AUTH-1) — its absence made the production
  //    forgot-password silently swallow the INSERT failure ("sent":true
  //    with no email), which is exactly what this gate exists to prevent.
  const tables = await client.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN (
      'RefreshToken',
      'AdminMfa', 'AdminBackupCode', 'AdminAuthChallenge', 'AdminSession',
      'SupportTicket',
      'CustomerAccount', 'CustomerResetToken'
    )
  `);
  const presentTables = new Set(tables.rows.map((r) => r.table_name));
  for (const t of [
    'RefreshToken',
    'AdminMfa', 'AdminBackupCode', 'AdminAuthChallenge', 'AdminSession',
    'SupportTicket',
    'CustomerAccount', 'CustomerResetToken',
  ]) {
    if (!presentTables.has(t)) missing.push(`table "${t}"`);
  }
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

console.log('  ✓ verify-auth-schema: auth-path schema verified (User admin columns + CustomerAccount.passwordHash + RefreshToken + AdminMfa/BackupCode/AuthChallenge/Session + SupportTicket + CustomerAccount + CustomerResetToken)');
process.exit(0);
