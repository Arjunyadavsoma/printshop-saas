-- Phase 17 (migration-correction review) — chain → datamodel convergence.
--
-- CONTEXT: execution-verified on a disposable PostgreSQL 17 that a fresh
-- `prisma migrate deploy` (after the 20251124000001 repair) leaves the
-- database 10 items away from prisma/schema.prisma. The drift items are
-- PRE-EXISTING chain defects, not introduced by the repair:
--
--   1. UploadSession / UploadChunk exist in schema.prisma and in production
--      (scripts/ensure-upload-tables.sql) but were NEVER part of a migration —
--      a chain-fresh database could not accept uploads at all.
--   2. PrinterPath FKs were created with ON DELETE CASCADE (20251124000001 +
--      20261130120000) while the datamodel declares default RESTRICT for both
--      required relations (printer, agent). CASCADE would silently delete
--      path rows when an agent/printer is deleted — different behavior from
--      a db-push database.
--   3. ShopGmailConnection.shopId + PaymentEvidence.shopId FKs were created
--      with ON DELETE CASCADE (20261128000000 + ensure-gmail-reconciliation-
--      tables.sql) while the datamodel declares RESTRICT.
--   4. PrinterPath.updatedAt carries a DB-side DEFAULT CURRENT_TIMESTAMP
--      (from 20251124000001's CREATE TABLE) while the datamodel (@updatedAt)
--      sets the value client-side with no DB default.
--   5. CustomerAccount.clerkId @@index was missing (20261126130000 created
--      only the UNIQUE index; the datamodel declares both).
--   6. Order.customerId FK to CustomerAccount was missing (column + index
--      were added by 20261126130000; the relation was never enforced).
--   7. PaymentEvidence / Refund partial unique indexes (WHERE ... IS NOT
--      NULL) do not match the datamodel's full @@unique declarations. In
--      PostgreSQL a full unique index permits multiple NULLs, so the full
--      form preserves the partial's semantics for nullable columns while
--      matching the datamodel (and a db-push database) exactly.
--
-- TARGET: prisma/schema.prisma is the source of truth (prisma generate,
-- client expectations, db push). This migration converges a chain-fresh
-- database to the datamodel: `prisma migrate diff --from-url
-- --to-schema-datamodel prisma/schema.prisma --script` is EMPTY afterward
-- (verified in src/lib/queue/migration-execution.test.ts).
--
-- SAFETY:
--   - Additive / convergent only: no table, column, or row is dropped; FKs
--     are replaced with the datamodel's referential actions via
--     DROP CONSTRAINT IF EXISTS + guarded ADD (same name, corrected action).
--   - Fully guarded (IF NOT EXISTS / pg_constraint checks / DROP DEFAULT is
--     inherently idempotent) — a no-op-or-correct on every database state,
--     including production (which does not run `migrate deploy`; and on the
--     baseline-adoption path every statement is already satisfied).
--   - Prisma applies each migration inside one transaction, so the
--     partial→full index replacement (DROP + CREATE) is atomic.

-- ─── 1. UploadSession / UploadChunk (datamodel + ensure-upload-tables parity) ───

CREATE TABLE IF NOT EXISTS "UploadSession" (
    "uploadId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "orderToken" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "declaredSize" INTEGER NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastChunkAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("uploadId")
);

CREATE TABLE IF NOT EXISTS "UploadChunk" (
    "id" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadChunk_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "UploadSession_lastChunkAt_idx" ON "UploadSession"("lastChunkAt");
CREATE INDEX IF NOT EXISTS "UploadSession_createdAt_idx" ON "UploadSession"("createdAt");
CREATE INDEX IF NOT EXISTS "UploadChunk_uploadId_idx" ON "UploadChunk"("uploadId");
CREATE UNIQUE INDEX IF NOT EXISTS "UploadChunk_uploadId_idx_key" ON "UploadChunk"("uploadId", "idx");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UploadChunk_uploadId_fkey') THEN
        ALTER TABLE "UploadChunk"
            ADD CONSTRAINT "UploadChunk_uploadId_fkey"
            FOREIGN KEY ("uploadId") REFERENCES "UploadSession"("uploadId")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- ─── 2. FK referential-action convergence (CASCADE → RESTRICT per datamodel) ───

ALTER TABLE "PrinterPath" DROP CONSTRAINT IF EXISTS "PrinterPath_printerId_fkey";
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_printerId_fkey') THEN
        ALTER TABLE "PrinterPath"
            ADD CONSTRAINT "PrinterPath_printerId_fkey"
            FOREIGN KEY ("printerId") REFERENCES "Printer"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

ALTER TABLE "PrinterPath" DROP CONSTRAINT IF EXISTS "PrinterPath_agentId_fkey";
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_agentId_fkey') THEN
        ALTER TABLE "PrinterPath"
            ADD CONSTRAINT "PrinterPath_agentId_fkey"
            FOREIGN KEY ("agentId") REFERENCES "PrintAgent"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

ALTER TABLE "ShopGmailConnection" DROP CONSTRAINT IF EXISTS "ShopGmailConnection_shopId_fkey";
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ShopGmailConnection_shopId_fkey') THEN
        ALTER TABLE "ShopGmailConnection"
            ADD CONSTRAINT "ShopGmailConnection_shopId_fkey"
            FOREIGN KEY ("shopId") REFERENCES "Shop"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

ALTER TABLE "PaymentEvidence" DROP CONSTRAINT IF EXISTS "PaymentEvidence_shopId_fkey";
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PaymentEvidence_shopId_fkey') THEN
        ALTER TABLE "PaymentEvidence"
            ADD CONSTRAINT "PaymentEvidence_shopId_fkey"
            FOREIGN KEY ("shopId") REFERENCES "Shop"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

-- ─── 3. PrinterPath.updatedAt: no DB-side default (@updatedAt is client-side) ───

ALTER TABLE "PrinterPath" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- ─── 4. CustomerAccount.clerkId @@index (UNIQUE already exists) ───

CREATE INDEX IF NOT EXISTS "CustomerAccount_clerkId_idx" ON "CustomerAccount"("clerkId");

-- ─── 5. Order.customerId FK (column + index exist since 20261126130000) ───

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Order_customerId_fkey') THEN
        ALTER TABLE "Order"
            ADD CONSTRAINT "Order_customerId_fkey"
            FOREIGN KEY ("customerId") REFERENCES "CustomerAccount"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- ─── 6. Partial → full unique indexes (datamodel @@unique parity) ───
-- Atomic per-migration transaction: DROP + CREATE with the same name.

DROP INDEX IF EXISTS "PaymentEvidence_sourceType_externalId_key";
CREATE UNIQUE INDEX "PaymentEvidence_sourceType_externalId_key"
    ON "PaymentEvidence"("sourceType", "externalId");

DROP INDEX IF EXISTS "PaymentEvidence_transactionRef_key";
CREATE UNIQUE INDEX "PaymentEvidence_transactionRef_key"
    ON "PaymentEvidence"("transactionRef");

DROP INDEX IF EXISTS "Refund_provider_providerRefundId_key";
CREATE UNIQUE INDEX "Refund_provider_providerRefundId_key"
    ON "Refund"("provider", "providerRefundId");
