-- Ensure the DeviceCommand.deliveries column exists (idempotent).
-- Mirrors prisma/migrations/20261202120000_devicecommand_deliveries.
-- Run by scripts/vercel-build.sh alongside the other ensure-guards so a
-- failed `prisma migrate deploy` (Supabase pooled-connection timeouts)
-- cannot leave the GET /companion/commands update writing to a missing
-- column (that update would 500 on PostgreSQL).

ALTER TABLE "DeviceCommand" ADD COLUMN IF NOT EXISTS "deliveries" INTEGER NOT NULL DEFAULT 0;
