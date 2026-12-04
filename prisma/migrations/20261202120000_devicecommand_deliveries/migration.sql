-- Unified-device-control ADR-7.3: delivery-loop observability counter.
-- Additive only: nullable-safe default 0, no data rewrite, no drops.

ALTER TABLE "DeviceCommand" ADD COLUMN IF NOT EXISTS "deliveries" INTEGER NOT NULL DEFAULT 0;
