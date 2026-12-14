-- FLAG TEST TENANTS (P0-1, Premium UI Improvement Plan, Sprint 0)
--
-- Flags known diagnostic / verification tenants as isTest = true so they
-- never render on public surfaces. Review the SELECT first (run the
-- SELECT alone to preview), then run the UPDATE.
--
-- Matches:
--   1. Names/slugs that look like deployment verification shops
--      ("Deploy Verification", "Diag Check", "Recovery Test", …).
--   2. Shops whose OWNER's email ends with '.test' in a production
--      database (the local seed's fake owner accounts) — guarded by a
--      comment: in staging/dev DBs seeded via prisma/seed.ts, these are
--      the intended demo shops; SKIP statement 2 there and rely on the
--      staging-only DATABASE guard instead.
--
-- This script NEVER deletes data. Un-flag with
--   UPDATE "Shop" SET "isTest" = false WHERE "slug" = '<slug>';
-- or the admin PATCH /api/v1/admin/shops/:id endpoint.

-- ── 1. Preview (safe, read-only) ─────────────────────────────────────
SELECT "id", "slug", "name", "isActive", "createdAt"
FROM "Shop"
WHERE "name" ~* '(deploy verification|diag(nostic)? check|recovery test|smoke test|health check|verify deploy)'
   OR "slug" ~* '(deploy-verification|diag-check|recovery-test|smoke-test|health-check|verify-deploy|test-|diag-)';

-- ── 2. Flag diagnostic-named shops ───────────────────────────────────
UPDATE "Shop"
SET "isTest" = true, "updatedAt" = now()
WHERE "name" ~* '(deploy verification|diag(nostic)? check|recovery test|smoke test|health check|verify deploy)'
   OR "slug" ~* '(deploy-verification|diag-check|recovery-test|smoke-test|health-check|verify-deploy|test-|diag-)';

-- ── 3. PRODUCTION ONLY: flag seed-owned shops (owner emails ending .test)
--    In staging keep the seeded demo shops visible — do NOT run this there.
-- UPDATE "Shop" s
-- SET "isTest" = true, "updatedAt" = now()
-- WHERE EXISTS (
--   SELECT 1 FROM "User" u
--   WHERE u."id" = s."ownerUserId"
--     AND u."email" LIKE '%.test'
-- );

-- ── 4. Report the resulting public shop count ─────────────────────────
SELECT count(*) AS public_shops FROM "Shop" WHERE "isActive" AND NOT "isTest";
SELECT count(*) AS test_shops  FROM "Shop" WHERE "isTest";
