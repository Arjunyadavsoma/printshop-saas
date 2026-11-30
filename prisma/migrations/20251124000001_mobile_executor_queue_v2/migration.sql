-- Mobile executor / queue v2 schema additions.
-- All columns have safe defaults; old PrintEXE builds are unaffected.
--
-- PHASE 17 REPAIR (2026-11-30, migration-correction review):
-- The "Printer" table is created by a LATER-dated migration
-- (20261121000000_product_phase1_models, timestamp 2026-11-21). On a fresh
-- `prisma migrate deploy` this migration runs FIRST (timestamp 2025-11-24)
-- and previously FAILED with PostgreSQL error 42P01
-- `relation "Printer" does not exist` at the unguarded
-- `ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"` — the
-- ADD COLUMN guard protects the COLUMN, not the TABLE. Execution-proven on
-- a disposable PostgreSQL 17 database (docs/integration/PHASE-17-MIGRATION-SAFETY.md).
--
-- The three Printer-dependent statements are now guarded on table existence
-- (`to_regclass`). Behavior is IDENTICAL on every database where "Printer"
-- already exists (the statements run exactly as before — no-op when the
-- column/index/FK are already present) and SKIPPED on a fresh chain, where
-- 20261121000000 creates "Printer" and 20261130120000_printerpath_forward_compat
-- adds the printerUuid column + index + the PrinterPath→Printer FK afterward.
-- The PrintAgent/PrintJob alterations and the PrinterPath table creation are
-- untouched (their targets exist earlier in the chain / are IF NOT EXISTS).
--
-- PRODUCTION-SAFETY PROOF (why editing this recorded migration is safe):
--   1. Production does NOT use `prisma migrate deploy` — the Vercel build
--      applies schema via `prisma db push` + surgical ensure-*.sql scripts
--      (scripts/vercel-build.sh), and pg-migrate-prod.sh uses `migrate diff`.
--      Production's `_prisma_migrations` was verified EMPTY (Phase 6.6,
--      docs/payments/PHASE_6_6_INDEPENDENT_PAYMENT_AUDIT.md). Editing
--      migration files cannot affect the production deploy path.
--   2. No database can have recorded this migration via a successful fresh
--      `migrate deploy` — the pre-repair chain always fails at this
--      migration before reaching 20261121000000 (the only creator of
--      "Printer" in the chain). Any `_prisma_migrations` row for this name
--      must have been written by `migrate resolve --applied` (which stores
--      the CURRENT file's checksum) or by direct SQL.
--   3. Every edited statement is existence-guarded, so the repaired file is
--      a no-op-or-correct on every possible database state (table present /
--      absent / partially migrated).

-- PrintAgent: mobile executor fields
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'PC';
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "platform" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "appVersion" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "capabilities" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "agentName" TEXT;
CREATE INDEX IF NOT EXISTS "PrintAgent_shopId_kind_idx" ON "PrintAgent"("shopId", "kind");

-- PrintJob: queue v2 fields
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "position" TEXT NOT NULL DEFAULT 'a0';
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "isHeld" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "executorMode" TEXT NOT NULL DEFAULT 'AUTO';
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimedByAgentId" TEXT;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimLeaseExpiresAt" TIMESTAMP(3);
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "lastExecutorKind" TEXT;
CREATE INDEX IF NOT EXISTS "PrintJob_shopId_isHeld_priority_position_idx" ON "PrintJob"("shopId", "isHeld", "priority", "position");
CREATE INDEX IF NOT EXISTS "PrintJob_claimedByAgentId_idx" ON "PrintJob"("claimedByAgentId");

-- Printer: UUID for merging
-- (Phase 17 repair: guarded on table existence — see header.)
DO $$
BEGIN
    IF to_regclass('public."Printer"') IS NOT NULL THEN
        ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid" TEXT;
        CREATE INDEX IF NOT EXISTS "Printer_printerUuid_idx" ON "Printer"("printerUuid");
    END IF;
END $$;

-- New table: PrinterPath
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

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_printerId_fkey')
       AND to_regclass('public."Printer"') IS NOT NULL THEN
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
