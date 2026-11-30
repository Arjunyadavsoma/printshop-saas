-- Phase 17 — forward-compatibility shim for the 20251124000001 migration's
-- Printer / PrinterPath dependencies.
--
-- CONFIRMED DEFECT (P1-14):
--   20251124000001_mobile_executor_queue_v2 (timestamp 2025-11-24) executes:
--     ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"   (line 25)
--     CREATE TABLE IF NOT EXISTS "PrinterPath" (... FK REFERENCES "Printer")  (lines 29-59)
--   But the "Printer" table is CREATED by a LATER-timestamped migration:
--     20261121000000_product_phase1_models (timestamp 2026-11-21, line 67).
--   Prisma applies migrations in ascending timestamp order, so 20251124000001
--   runs FIRST and its ALTER TABLE "Printer" fails on a FRESH deploy with
--   `relation "Printer" does not exist` (ADD COLUMN IF NOT EXISTS guards the
--   column, NOT the table existence).
--
-- PRODUCTION IMPACT:
--   None. Production already has the Printer + PrinterPath tables (they exist
--   in the deployed schema), so 20251124000001 was historically applied after
--   the tables existed (out-of-order or via a prior manual CREATE). This
--   migration is a NO-OP in production (every statement is IF NOT EXISTS).
--
-- WHAT THIS MIGRATION DOES:
--   - Ensures PrinterPath exists with its indexes + FKs (idempotent).
--   - Ensures Printer.printerUuid exists with its index (idempotent).
--   It runs AFTER 20261121000000 (Printer creation) in timestamp order, so
--   the ALTER TABLE "Printer" statements here are safe (Printer exists by
--   the time this migration runs).
--
-- WHAT THIS MIGRATION DOES NOT DO:
--   It does NOT fix the fresh-deploy ordering defect in 20251124000001
--   itself. The release policy FORBIDS editing an already-applied migration.
--   On a FRESH `prisma migrate deploy`, 20251124000001 still runs before
--   20261121000000 and still fails. The authorized recovery procedure for a
--   fresh deploy is documented in docs/integration/PHASE-17-MIGRATION-SAFETY.md
--   (apply 20261121000000's Printer creation manually before re-running
--   migrate deploy, OR — pending explicit authorization + a verified backup —
--   reorder 20251124000001 to a timestamp after 20261121000000).
--
-- This migration is the safe, additive, idempotent net that catches any
-- database that reached the current schema via a non-standard apply order
-- (e.g. a staging replica that partially applied 20251124000001 before
-- failing, then continued). It never drops, never resets, never edits an
-- applied migration.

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
