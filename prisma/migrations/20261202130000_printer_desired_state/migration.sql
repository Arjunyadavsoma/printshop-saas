-- Unified device control ADR-9/ADR-10 — additive only.
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "stateReasons" TEXT;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "defaultColorMode" TEXT;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "defaultDuplex" TEXT;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "defaultPaperSize" TEXT;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "desiredConfig" TEXT;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "desiredVersion" INTEGER;

CREATE TABLE IF NOT EXISTS "DeviceConfigState" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "desired" TEXT NOT NULL DEFAULT '{}',
    "desiredBy" TEXT,
    "desiredAt" TIMESTAMP(3),
    "appliedVersion" INTEGER NOT NULL DEFAULT 0,
    "appliedAt" TIMESTAMP(3),
    "applyError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeviceConfigState_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DeviceConfigState_agentId_key" ON "DeviceConfigState"("agentId");

-- FK to PrintAgent matching the datamodel relation (required → RESTRICT/CASCADE).
-- Idempotent guard: databases that already applied the first revision of this
-- migration (which shipped without the constraint) converge on re-run tooling;
-- `prisma migrate deploy` itself never re-applies an applied migration, so the
-- guard is defense-in-depth only.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'DeviceConfigState_agentId_fkey'
          AND conrelid = '"DeviceConfigState"'::regclass
    ) THEN
        ALTER TABLE "DeviceConfigState"
            ADD CONSTRAINT "DeviceConfigState_agentId_fkey"
            FOREIGN KEY ("agentId") REFERENCES "PrintAgent"("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
