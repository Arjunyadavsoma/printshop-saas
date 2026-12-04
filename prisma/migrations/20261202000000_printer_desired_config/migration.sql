-- Printer desired/reported config (Phase C.2 — remote management).
--
-- Closes the "desired vs reported configuration" gap
-- (docs/ecosystem/03-DEVICE-ARCHITECTURE.md §7): the shopkeeper pushes
-- printer settings via the new apply_printer_settings command; the cloud
-- records what it WANTS (desiredConfig @ desiredConfigRev) and what the
-- device CONFIRMED it applied (configAckRev @ configAckAt, reported via
-- POST /api/v1/agents/config/ack). desiredConfigRev > configAckRev means
-- config is pending on the device; a failed application never clears the
-- desired config and never advances the ack revision — the error goes to
-- the audit log, so a server-accepted command never implies applied
-- configuration.
--
-- Additive only: four NULLABLE columns on "Printer". Existing rows
-- (pre-migration printers, printers that never received pushed settings)
-- keep NULL — read paths treat NULL desiredConfigRev as 0 and NULL
-- configAckRev as "never acknowledged". No defaults needed: the rev is
-- seeded to 1 on the FIRST apply_printer_settings push (code-side), not by
-- the database, so the migration never fabricates revisions.

-- AlterTable: desired/reported printer configuration.
ALTER TABLE "Printer" ADD COLUMN "desiredConfig" TEXT;
ALTER TABLE "Printer" ADD COLUMN "desiredConfigRev" INTEGER;
ALTER TABLE "Printer" ADD COLUMN "configAckRev" INTEGER;
ALTER TABLE "Printer" ADD COLUMN "configAckAt" TIMESTAMP(3);
