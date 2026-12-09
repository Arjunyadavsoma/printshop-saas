-- PrintAgent local-storage telemetry (PC-first delivery).
-- Reported by the Windows companion's heartbeat; shown on the shop
-- dashboard's Devices page as "PC storage: 312 MB · 12 files".
-- All nullable and additive — old clients never report them, and a null
-- means "not reported" (never zero). Stored as MB (Int4) so byte-precision
-- dashboards can never overflow the column.
ALTER TABLE "PrintAgent" ADD COLUMN "storageUsedMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN "storageFileCount" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN "storageQuotaMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN "storageFreeDiskMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN "storageReportedAt" TIMESTAMP;
