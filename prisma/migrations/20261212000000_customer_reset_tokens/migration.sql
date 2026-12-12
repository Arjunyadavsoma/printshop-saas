-- Customer password reset tokens — the CustomerAccount twin of
-- PasswordResetToken (20261207180000 added the customer passwordHash; this
-- closes the loop with the customer forgot/reset flow).
--
-- Why a separate table instead of a discriminator on PasswordResetToken:
-- that table's "userId" is a hard FK to "User" (shopkeepers). Storing a
-- CustomerAccount id there would violate the FK, and dropping the FK to
-- accommodate both tables would trade a hard integrity guarantee for a
-- soft one. A parallel table keeps each identity space fully isolated.
--
-- Same contract as PasswordResetToken:
--   - single-use (usedAt, guarded by a conditional UPDATE in the route)
--   - 15-minute TTL (expiresAt)
--   - SHA-256 hash only — the plaintext token is emailed, never persisted
--   - UNIQUE index on tokenHash as the durable reuse guard
--   - indexes for the hot paths: token lookup (UNIQUE), per-customer
--     stockpile invalidation, and cron expiry sweeps
--
-- Additive only (CREATE TABLE IF NOT EXISTS + guarded FK) — existing
-- installs and the production ensure-script convergence path are
-- unaffected; fresh `migrate deploy` chains apply it cleanly.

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
-- `ON DELETE RESTRICT ON UPDATE CASCADE` — the Prisma default for a required
-- relation, and the exact action the twin's own chain converged to in
-- 20251118000003_align_pairing_command_columns_and_fks (which re-issued
-- PasswordResetToken_userId_fkey as RESTRICT after 20251118000001 had first
-- created it CASCADE). The first version of THIS migration copied the twin's
-- PRE-alignment CASCADE — migration-integrity caught the divergence (fresh
-- chains drifted vs prisma/schema.prisma: DropForeignKey/AddForeignKey on
-- this constraint). Never applied to production (the table did not exist —
-- verified live), so editing it is safe under the repo's edited-migration
-- tolerance contract.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CustomerResetToken_customerId_fkey'
    ) THEN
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
