-- Admin authentication MFA/session tables + SupportTicket (P0 support system).
--
-- This migration closes the migration-drift that caused CI #284's
-- FINAL SCHEMA CORRECTNESS test to fail: prisma/schema.prisma declared
-- AdminMfa, AdminBackupCode, AdminAuthChallenge, AdminSession, and
-- SupportTicket, but no migration created them. `prisma migrate diff`
-- from a freshly-migrated database to the datamodel produced CREATE
-- statements for these five tables — nonzero drift.
--
-- The admin authentication flow (src/lib/admin-auth/) depends on all
-- four admin tables at runtime (TOTP enrollment, backup-code redemption,
-- challenge verification, server-side session revocation). The support
-- ticketing system (src/lib/repositories/support.repository.ts) depends
-- on SupportTicket. Without this migration, a fresh `migrate deploy`
-- leaves the database missing every table the admin login + support
-- submission paths need.
--
-- Production databases that were provisioned via `prisma db push` (the
-- documented production path — see scripts/ensure-auth-critical.sql and
-- scripts/ensure-support-ticket-tables.sql) already have these tables;
-- adopting this migration via `migrate resolve --applied` is a no-op for
-- them. Fresh installs (CI, staging, new replicas) now get them from the
-- migration chain itself.
--
-- All five tables are additive (CREATE TABLE + indexes only). No ALTER
-- on existing tables, no data migration, no destructive operations.

-- CreateTable: AdminMfa — one row per administrator (TOTP secret as
-- AES-256-GCM ciphertext, replay-prevention counter, lockout state).
CREATE TABLE "AdminMfa" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "username" TEXT,
    "totpSecretEnc" TEXT,
    "enrolledAt" TIMESTAMP(3),
    "lastTotpCounter" INTEGER,
    "failedOtpCount" INTEGER NOT NULL DEFAULT 0,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminMfa_pkey" PRIMARY KEY ("id")
);

-- CreateTable: AdminBackupCode — single-use recovery codes (SHA-256
-- hash only; usedAt set atomically on redemption).
CREATE TABLE "AdminBackupCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminBackupCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable: AdminAuthChallenge — short-lived pending-2FA challenge
-- (tokenHash is SHA-256 of the bearer token; never the raw token).
CREATE TABLE "AdminAuthChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuthChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable: AdminSession — server-side fully-authenticated session
-- (jti = row id; revocation is a DB delete/update).
CREATE TABLE "AdminSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable: SupportTicket — customer support tickets (public ref +
-- access token gate the status-check endpoint; never exposed across
-- accounts).
CREATE TABLE "SupportTicket" (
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

-- CreateIndex: AdminMfa
CREATE UNIQUE INDEX "AdminMfa_userId_key" ON "AdminMfa"("userId");
CREATE UNIQUE INDEX "AdminMfa_username_key" ON "AdminMfa"("username");
CREATE INDEX "AdminMfa_userId_idx" ON "AdminMfa"("userId");

-- CreateIndex: AdminBackupCode
CREATE INDEX "AdminBackupCode_userId_idx" ON "AdminBackupCode"("userId");
CREATE UNIQUE INDEX "AdminBackupCode_userId_codeHash_key" ON "AdminBackupCode"("userId", "codeHash");

-- CreateIndex: AdminAuthChallenge
CREATE UNIQUE INDEX "AdminAuthChallenge_tokenHash_key" ON "AdminAuthChallenge"("tokenHash");
CREATE INDEX "AdminAuthChallenge_userId_idx" ON "AdminAuthChallenge"("userId");

-- CreateIndex: AdminSession
CREATE INDEX "AdminSession_userId_idx" ON "AdminSession"("userId");
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

-- CreateIndex: SupportTicket
CREATE UNIQUE INDEX "SupportTicket_ticketRef_key" ON "SupportTicket"("ticketRef");
CREATE INDEX "SupportTicket_status_createdAt_idx" ON "SupportTicket"("status", "createdAt");
CREATE INDEX "SupportTicket_email_createdAt_idx" ON "SupportTicket"("email", "createdAt");
