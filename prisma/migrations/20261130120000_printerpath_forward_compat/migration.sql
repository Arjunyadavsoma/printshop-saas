-- Phase 17 — forward-compatibility shim for the 20251124000001 migration's
-- Printer / PrinterPath dependencies.
--
-- HISTORICAL DEFECT (P1-14):
--   20251124000001_mobile_executor_queue_v2 (timestamp 2025-11-24) executed:
--     ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"
--     CREATE TABLE IF NOT EXISTS "PrinterPath" (FK REFERENCES "Printer")
--   But the "Printer" table is CREATED by a LATER-timestamped migration:
--     20261121000000_product_phase1_models (timestamp 2026-11-21).
--   Prisma applies migrations in ascending timestamp order, so 20251124000001
--   ran FIRST and failed on a FRESH `migrate deploy` with 42P01
--   `relation "Printer" does not exist` (execution-proven on a disposable
--   PostgreSQL 17 — docs/integration/PHASE-17-MIGRATION-SAFETY.md).
--
-- REPAIR (same review): 20251124000001's Printer-dependent statements are now
-- table-existence-guarded (to_regclass), so a fresh chain SKIPS them here and
-- this shim — which runs AFTER 20261121000000 creates "Printer" — adds:
--   the printerUuid column + index, and the PrinterPath→Printer FK.
-- The 20261130130000_chain_schema_convergence migration then aligns the FK
-- referential actions with the datamodel (RESTRICT) and completes the
-- remaining chain→schema.prisma convergence (zero drift, execution-verified).
--
-- PRODUCTION IMPACT: none. Production does not use `prisma migrate deploy`
-- (Vercel build = prisma db push + surgical ensure-*.sql scripts; production's
-- `_prisma_migrations` verified EMPTY in Phase 6.6). This shim is a no-op on
-- production (every statement IF NOT EXISTS-guarded) and only materializes
-- objects on chain-fresh databases.
--
-- This migration never drops, never resets, never edits another migration.

-- Ensure PrinterPath exists (no-op if 20251124000001 already created it
-- successfully, or if this DB applied 20261121000000 first and then this
-- shim creates the table 20251124000001 could not).
CREATE TABLE IF NOT EXISTS "PrinterPath" (
    "id"           TEXT NOT NULL,
    "printerId"    TEXT NOT NULL,
    "agentId"      TEXT NOT NULL,
    "kind"         TEXT NOT NULL,
    "uri"          TEXT NOT NULL,
    "lastSeenAt"   TIMESTAMP(3),
    "status"       TEXT NOT NULL DEFAULT 'unknown',
    "capabilities" TEXT NOT NULL DEFAULT '{}',
    "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PrinterPath_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PrinterPath_printerId_agentId_kind_key"
    ON "PrinterPath"("printerId", "agentId", "kind");
CREATE INDEX IF NOT EXISTS "PrinterPath_printerId_idx" ON "PrinterPath"("printerId");
CREATE INDEX IF NOT EXISTS "PrinterPath_agentId_idx" ON "PrinterPath"("agentId");

-- Ensure the FKs exist (no-op if already present). These require "Printer"
-- and "PrintAgent" to exist — they DO by the time this migration runs
-- (20261121000000 created Printer earlier in the chain; PrintAgent was
-- created by the init migration).
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_printerId_fkey') THEN
        ALTER TABLE "PrinterPath"
            ADD CONSTRAINT "PrinterPath_printerId_fkey"
            FOREIGN KEY ("printerId") REFERENCES "Printer" ("id") ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_agentId_fkey') THEN
        ALTER TABLE "PrinterPath"
            ADD CONSTRAINT "PrinterPath_agentId_fkey"
            FOREIGN KEY ("agentId") REFERENCES "PrintAgent" ("id") ON DELETE CASCADE;
    END IF;
END $$;

-- Ensure Printer.printerUuid exists (no-op if 20251124000001 already added it).
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid" TEXT;
CREATE INDEX IF NOT EXISTS "Printer_printerUuid_idx" ON "Printer"("printerUuid");
