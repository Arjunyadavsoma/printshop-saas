-- Unified-device-control ADR-11.1: delivery-attempt backoff ladder.
-- Additive only: nullable column, no data rewrite, no drops. NULL = claimable now.

ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "nextClaimAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "PrintJob_status_nextClaimAt_idx"
  ON "PrintJob"("status", "nextClaimAt");
