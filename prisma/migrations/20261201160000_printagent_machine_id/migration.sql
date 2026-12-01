-- Device linking (Phase 2): stable machine identity on PrintAgent.
--
-- PrintEXE generates a GUID once per machine (DPAPI-persisted alongside the
-- device token) and sends it at registration. The server stores it on the
-- PrintAgent row to answer "this PC already has an enabled row" (409
-- DEVICE_ALREADY_LINKED) instead of silently minting a second row for the
-- same physical PC — the gap that let the retired auto-repair path
-- accumulate duplicate device rows.
--
-- Semantics (see docs/device-linking/ARCHITECTURE.md):
--   * NON-SECRET by design — a dedupe/re-link/audit hint only. The device
--     token hash remains the sole credential; machineId NEVER grants or
--     changes authorization.
--   * Nullable — legacy rows and clients that don't send it simply skip
--     machine dedupe (fully backward compatible).
--   * Advisory, not a hard binding — a reinstalled Windows or a replaced
--     GUID must never brick authentication.
--
-- Additive ALTER only: no column drops, no type changes, no data rewrite.

ALTER TABLE "PrintAgent" ADD COLUMN "machineId" TEXT;

-- Dedupe lookups are always (shopId, machineId) scoped — an index-only
-- answer for the register route's pre-insert check.
CREATE INDEX "PrintAgent_shopId_machineId_idx" ON "PrintAgent"("shopId", "machineId");
