-- PrintAgent local-storage telemetry (PC-first delivery).
-- Reported by the Windows companion's heartbeat; shown on the shop
-- dashboard's Devices page as "PC storage: 312 MB · 12 files".
-- All nullable and additive — old clients never report them, and a null
-- means "not reported" (never zero). Stored as MB (Int4) so byte-precision
-- dashboards can never overflow the column.
--
-- EDITED-MIGRATION TOLERANCE CONTRACT (2026-12-11 production incident):
-- the original statement used bare ADD COLUMN (no IF NOT EXISTS guard).
-- Production never applies this chain (migrate deploy fails instantly on
-- the empty _prisma_migrations chain there) and converges via
-- scripts/ensure-printagent-storage.sql instead — same DDL, guarded. The
-- guard here follows the same contract as 20261207000000 (presence
-- diagnostics): a clean column-add on fresh installs, a verified no-op on
-- databases already converged by the ensure script. Production has no
-- recorded checksum for this migration (the chain never applied), so the
-- edit cannot desync an applied install.
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageUsedMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageFileCount" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageQuotaMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageFreeDiskMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageReportedAt" TIMESTAMP(3);
