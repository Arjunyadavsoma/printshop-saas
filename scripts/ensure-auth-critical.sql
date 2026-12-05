-- AUTH-CRITICAL SCHEMA ENSURE (2026-12-05 production incident fix)
--
-- INCIDENT: every /api/v1/auth/login returned 500 INTERNAL_ERROR (surfaced
-- in the PrintEXE companion sign-in window). Root cause: the Phase-J code
-- deploy (Dec 4-5, commits c498946..d4f06db) shipped a Prisma client that
-- SELECTs User.isAdmin / User.adminPermissions / User.isSuperAdmin on
-- every user lookup, but the production database never received those
-- columns — the Vercel build's schema-sync steps (prisma migrate deploy:
-- fails instantly on the empty _prisma_migrations chain; prisma db push:
-- refuses on the Order.[shopId, customerToken] unique-index drift) both
-- failed silently on every deploy since Dec 4. Prisma error P2022
-- ("column does not exist") → toAppError → 500 for EVERY login attempt,
-- wrong password included (the query runs BEFORE password verification).
--
-- This script guarantees the minimum schema the AUTH PATH needs:
--   1. User admin-permission columns (Phase D.1 — queried by EVERY
--      findByEmail / verifyCredentials / withAuth principal load).
--   2. RefreshToken table (Dec 1 serverless rotation store — written on
--      every successful login by issueRefreshToken).
--   3. PasswordResetToken table guard (Nov 18 chain; exists in production
--      but guarded here so a fresh/rebuilt database converges too).
--
-- Everything is IF NOT EXISTS-guarded: a no-op on databases that already
-- have the objects, exact otherwise. Additive only — never drops, never
-- alters, never rewrites. Safe to run on EVERY deploy (and on any replica).
--
-- Applied by scripts/vercel-build.sh BEFORE any other schema step, and
-- VERIFIED afterwards by scripts/verify-auth-schema.mjs (a hard build
-- gate — a deploy whose auth schema is missing must never look green).

-- ── 1. Phase D.1: admin permission model on "User" ─────────────────────
-- Queried by every login (SELECT of all model columns), by withAuth on
-- every authenticated request, and by the admin permission guard.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "adminPermissions" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;

-- ── 2. RefreshToken: the serverless-safe rotation store (Dec 1 fix) ────
-- issueRefreshToken writes a jti row on EVERY successful login; the
-- consume() winner-take-all DELETE is the single-use replay guard that
-- works across lambda instances.
CREATE TABLE IF NOT EXISTS "RefreshToken" (
    "jti" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("jti")
);

-- Daily cron sweep scan (cron/reconcile-payments uses this shape too).
CREATE INDEX IF NOT EXISTS "RefreshToken_expiresAt_idx" ON "RefreshToken"("expiresAt");

-- ── 3. PasswordResetToken (chain since 20251118000001 — guard only) ────
-- Written by POST /api/v1/auth/forgot-password. Exists in production via
-- the original db push; guarded here so the auth surface converges on any
-- database regardless of which sync path it last saw.
CREATE TABLE IF NOT EXISTS "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");
CREATE INDEX IF NOT EXISTS "PasswordResetToken_userId_idx" ON "PasswordResetToken"("userId");
CREATE INDEX IF NOT EXISTS "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

-- FK to User (guarded add — same pattern as the 20261130120000 shim).
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PasswordResetToken_userId_fkey') THEN
        ALTER TABLE "PasswordResetToken"
            ADD CONSTRAINT "PasswordResetToken_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
