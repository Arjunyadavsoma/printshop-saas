-- AUTH-CRITICAL SCHEMA ENSURE (2026-12-05 production incident fix)
--
-- INCIDENT: every /api/v1/auth/login returned 500 INTERNAL_ERROR (surfaced
-- in the PrintEXE companion sign-in window). Root cause: the Phase-J code
-- deploy (Dec 4-5, commits c498946..d4f06db) shipped a Prisma client that
-- did not match the production database schema — the Vercel build's
-- schema-sync steps (prisma migrate deploy:
-- fails instantly on the empty _prisma_migrations chain; prisma db push:
-- refuses on the Order.[shopId, customerToken] unique-index drift) both
-- failed silently on every deploy since Dec 4. Prisma error P2022
-- ("column does not exist") → toAppError → 500 for EVERY login attempt,
-- wrong password included (the query runs BEFORE password verification).
--
-- This script guarantees the minimum schema the AUTH PATH needs:
--   1. RefreshToken table (Dec 1 serverless rotation store — written on
--      every successful login by issueRefreshToken).
--   2. PasswordResetToken table guard (Nov 18 chain; exists in production
--      but guarded here so a fresh/rebuilt database converges too).
--   3. SupportTicket table — written by every /contact submission and
--      read by the public status-check endpoint.
--
-- Everything is IF NOT EXISTS-guarded: a no-op on databases that already
-- have the objects, exact otherwise. Additive only — never drops, never
-- alters, never rewrites. Safe to run on EVERY deploy (and on any replica).
--
-- Applied by scripts/vercel-build.sh BEFORE any other schema step, and
-- VERIFIED afterwards by scripts/verify-auth-schema.mjs (a hard build
-- gate — a deploy whose auth schema is missing must never look green).

-- ── 1. RefreshToken: the serverless-safe rotation store (Dec 1 fix) ────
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

-- ── 2. PasswordResetToken (chain since 20251118000001 — guard only) ────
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

-- ── 3. SupportTicket (P0 support system) ───────────────────────────────
-- Customers submit from /contact; the public ref + access token pair
-- gates the status-check endpoint. Matches migration 20261208000000.
CREATE TABLE IF NOT EXISTS "SupportTicket" (
    "id" TEXT NOT NULL,
    "ticketRef" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "category" TEXT NOT NULL,
    "orderRef" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "internalNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicket_ticketRef_key" ON "SupportTicket"("ticketRef");
CREATE INDEX IF NOT EXISTS "SupportTicket_status_createdAt_idx" ON "SupportTicket"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "SupportTicket_email_createdAt_idx" ON "SupportTicket"("email", "createdAt");
