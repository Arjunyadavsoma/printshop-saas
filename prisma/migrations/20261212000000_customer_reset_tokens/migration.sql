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

-- FK to CustomerAccount, ON DELETE CASCADE — a deleted customer's reset
-- tokens disappear with them. Guarded DO block for idempotency (same
-- pattern as PasswordResetToken_userId_fkey).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'CustomerResetToken_customerId_fkey'
    ) THEN
        ALTER TABLE "CustomerResetToken"
            ADD CONSTRAINT "CustomerResetToken_customerId_fkey"
            FOREIGN KEY ("customerId") REFERENCES "CustomerAccount" ("id")
            ON DELETE CASCADE;
    END IF;
END$$;

CREATE INDEX IF NOT EXISTS "CustomerResetToken_customerId_idx"
    ON "CustomerResetToken" ("customerId");
CREATE INDEX IF NOT EXISTS "CustomerResetToken_expiresAt_idx"
    ON "CustomerResetToken" ("expiresAt");
