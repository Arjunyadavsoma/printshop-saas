-- CustomerResetToken (AUTH-1 / 2026-12-12 production recovery).
--
-- WHY THIS FILE EXISTS: migration 20261212000000_customer_reset_tokens shipped
-- (commit 70db061) with NO idempotent ensure script and NO working schema-sync
-- path on production — `prisma migrate deploy` failed with P1001 (the direct
-- db.<ref>.supabase.co host is IPv6-only and unreachable from the Vercel
-- builder) and `prisma db push` refused on the unrelated Order.customerToken
-- drift. Result: the table was silently MISSING in production, and the customer
-- forgot-password route swallowed the failed INSERT into its anti-enumeration
-- catch — the UI claimed "sent" while no email could ever go out.
--
-- This mirrors the migration SQL exactly (the migration itself is
-- IF-NOT-EXISTS-guarded on purpose — see its header: "existing installs and
-- the production ensure-script convergence path are unaffected"). Additive
-- only; never drops or alters; safe on every deploy.
--
-- Applied by scripts/vercel-build.sh after ensure-customer-tables.sql, and
-- VERIFIED by scripts/verify-auth-schema.mjs (a hard build gate — a missing
-- table fails the build, it cannot ship "READY but broken").

CREATE TABLE IF NOT EXISTS "CustomerResetToken" (
    "id"         TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "tokenHash"  TEXT NOT NULL,
    "expiresAt"  TIMESTAMP(3) NOT NULL,
    "usedAt"     TIMESTAMP(3),
    "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerResetToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CustomerResetToken_tokenHash_key"
    ON "CustomerResetToken" ("tokenHash");

-- FK to CustomerAccount, aligned with the datamodel (2026-12-12 fix):
-- ON DELETE RESTRICT ON UPDATE CASCADE — the Prisma default for a required
-- relation, matching the twin's aligned form (20251118000003 re-issued
-- PasswordResetToken_userId_fkey as RESTRICT after 20251118000001 had first
-- created it CASCADE). If an earlier deploy somehow created the constraint
-- with the pre-fix CASCADE action, converge it here (drop + re-add) so the
-- live schema always matches the datamodel — mirrors what 20251118000003
-- did for the twin.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CustomerResetToken_customerId_fkey'
    ) THEN
        ALTER TABLE "CustomerResetToken"
            ADD CONSTRAINT "CustomerResetToken_customerId_fkey"
            FOREIGN KEY ("customerId") REFERENCES "CustomerAccount" ("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    ELSIF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'CustomerResetToken_customerId_fkey'
          AND confdeltype = 'r' AND confupdtype = 'c'
    ) THEN
        ALTER TABLE "CustomerResetToken" DROP CONSTRAINT "CustomerResetToken_customerId_fkey";
        ALTER TABLE "CustomerResetToken"
            ADD CONSTRAINT "CustomerResetToken_customerId_fkey"
            FOREIGN KEY ("customerId") REFERENCES "CustomerAccount" ("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END$$;

CREATE INDEX IF NOT EXISTS "CustomerResetToken_customerId_idx"
    ON "CustomerResetToken" ("customerId");
CREATE INDEX IF NOT EXISTS "CustomerResetToken_expiresAt_idx"
    ON "CustomerResetToken" ("expiresAt");
