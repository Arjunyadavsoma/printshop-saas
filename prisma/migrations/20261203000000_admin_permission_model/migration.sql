-- Admin permission model + platform settings stub (Phase D).
--
-- D.1: three ADDITIVE columns on "User" back the admin authorization model
-- (docs/ecosystem/05-ADMIN-UX-SPEC.md §5). Today the platform admin is a
-- single env-credential identity (ADMIN_EMAIL/ADMIN_PASSWORD) whose User row
-- is bootstrapped on first env login; v1 ships `admin` + permission flags,
-- extensible to multiple admins later (Open Decision #6).
--
--   isAdmin          — the row may act as a platform admin at all.
--   adminPermissions — JSON array of registry keys from
--                      src/lib/admin/permissions.ts (NULL = no permissions;
--                      the column stays TEXT so the registry can grow
--                      without a migration).
--   isSuperAdmin     — bypasses ALL permission checks. Set ONLY by the
--                      env-credential bootstrap path in
--                      /api/v1/auth/login (the spec's "env-credential
--                      bootstrap owner").
--
-- Defaults keep pre-existing rows honest: every non-admin user (and the
-- legacy admin row until its next env login, which self-heals the flags —
-- see ensureAdminFlags in the login route) reads as "no admin powers".
--
-- D.5: PlatformSetting — key-value platform configuration (feature flags
-- like SUBSCRIPTIONS_ENABLED for Phase E). Value is TEXT on purpose:
-- per-key parsing lives in code, and the table must never hold secrets.

-- AlterTable: admin permission model on "User".
ALTER TABLE "User" ADD COLUMN "isAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "adminPermissions" TEXT;
ALTER TABLE "User" ADD COLUMN "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: platform settings stub.
CREATE TABLE "PlatformSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);
