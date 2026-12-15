-- Remove the platform-admin panel (2026-12-16):
-- the 2FA authentication chain tables, the admin permission columns on User,
-- and the admin-only working-notes column on SupportTicket.
--
-- Idempotent by design: every statement guards with IF EXISTS so a partially
-- drifted database (tables/columns already absent) still applies cleanly.

DROP TABLE IF EXISTS "AdminSession";
DROP TABLE IF EXISTS "AdminAuthChallenge";
DROP TABLE IF EXISTS "AdminBackupCode";
DROP TABLE IF EXISTS "AdminMfa";

ALTER TABLE "User" DROP COLUMN IF EXISTS "isAdmin";
ALTER TABLE "User" DROP COLUMN IF EXISTS "adminPermissions";
ALTER TABLE "User" DROP COLUMN IF EXISTS "isSuperAdmin";

ALTER TABLE "SupportTicket" DROP COLUMN IF EXISTS "internalNote";
