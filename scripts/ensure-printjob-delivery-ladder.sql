-- Mirrors prisma/migrations/20261203100000_printjob_delivery_ladder.
-- Idempotent: safe to run on any schema state (fresh or already-migrated).

ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "nextClaimAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "PrintJob_status_nextClaimAt_idx"
  ON "PrintJob"("status", "nextClaimAt");
