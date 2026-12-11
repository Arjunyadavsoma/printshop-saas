-- Ensure the PrintAgent local-storage telemetry columns exist (PC-first
-- delivery, commit 9d80b1b / migrations 20261209000000 + 20261209000001).
--
-- WHY THIS SCRIPT EXISTS (2026-12-11 production incident):
-- The shop dashboard's "Devices & Printers" page
-- (GET /api/v1/shops/me/devices) and EVERY device-authenticated companion
-- call (heartbeat, job poll, sync) 500-ed in production with
-- "Internal server error" the moment commit 9d80b1b deployed, because:
--
--   * prisma/schema.prisma + the deployed Prisma client SELECT all
--     PrintAgent columns, including the five storage telemetry fields.
--   * The production database is missing those columns. `prisma migrate
--     deploy` never applies anything on production (it fails instantly on
--     the empty _prisma_migrations chain — see vercel-build.sh) and
--     `prisma db push` refuses on the unrelated Order.[shopId,
--     customerToken] drift, so it creates NOTHING.
--   * Unlike machineId (ensure-printagent-machineid.sql) and the presence
--     columns (ensure-phase-bc-defg-tables.sql), the storage telemetry
--     columns had NO ensure script — the convergence gap this file closes.
--
-- Every Prisma read/write of PrintAgent then fails with P2022
-- ("Column does not exist"): the Devices page can't list, the companion
-- can't authenticate (findByTokenHash is a full-row select), heartbeats
-- can't persist telemetry — the whole device sync path is down.
--
-- This script creates exactly the missing columns + precision, idempotently,
-- touching nothing else. Run by scripts/vercel-build.sh before the db push
-- attempt, via scripts/run-sql-file.mjs.
--
-- Mirrors prisma/migrations/20261209000000_printagent_storage_telemetry +
-- 20261209000001_printagent_storage_timestamp_precision and the schema
-- fields PrintAgent.storageUsedMb / storageFileCount / storageQuotaMb /
-- storageFreeDiskMb / storageReportedAt. Additive only: no drops, no data
-- rewrite. All nullable — null means "not reported" (never zero).

-- ── PC-first delivery: companion local document-store telemetry ──────────
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageUsedMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageFileCount" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageQuotaMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageFreeDiskMb" INTEGER;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "storageReportedAt" TIMESTAMP(3);

-- Precision convergence (migration 20261209000001): Prisma's DateTime? maps
-- to TIMESTAMP(3). SET DATA TYPE is a no-op when the column is already
-- TIMESTAMP(3) and truncates nothing Prisma wrote (Prisma only writes
-- millisecond values), so it is safe to run on every deploy.
ALTER TABLE "PrintAgent" ALTER COLUMN "storageReportedAt" SET DATA TYPE TIMESTAMP(3);

-- ── Defence-in-depth: re-assert the other additive PrintAgent columns ────
-- All IF NOT EXISTS-guarded no-ops where they already exist. These are each
-- already covered by their own ensure script / earlier migration; repeating
-- them here costs nothing and makes this file a complete PrintAgent schema
-- convergence pass (any ONE missing column breaks every full-row select).
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "connectionState" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "updateState" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "machineId" TEXT;
CREATE INDEX IF NOT EXISTS "PrintAgent_shopId_machineId_idx" ON "PrintAgent"("shopId", "machineId");
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "prevTokenHash" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "tokenRotatedAt" TIMESTAMP(3);
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'PC';
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "platform" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "appVersion" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "capabilities" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "agentName" TEXT;
CREATE INDEX IF NOT EXISTS "PrintAgent_shopId_kind_idx" ON "PrintAgent"("shopId", "kind");
