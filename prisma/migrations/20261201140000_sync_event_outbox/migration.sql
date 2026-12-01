-- Device-sync transactional outbox (Phase 6).
--
-- The companion's incremental sync previously relied on `updatedAt >
-- cursor` timestamps (sync.repository.ts pullSince) — unreliable under
-- concurrent writes (same-millisecond collisions) and clock skew. This
-- migration introduces the strictly-monotonic replacement:
--
--   * Shop.syncRev — per-shop revision counter. Every mutation appends a
--     SyncEvent in the SAME transaction, taking the next rev via an
--     atomic UPDATE ... SET "syncRev" = "syncRev" + 1 RETURNING. Two
--     concurrent transactions for the same shop serialize on the Shop
--     row lock, so revs are strictly monotonic per shop.
--   * SyncEvent — the outbox row itself. Devices pull WHERE
--     (shopId, rev > cursor). A cursor older than the retention window
--     falls back to a full snapshot.
--
-- Additive only: one new column on Shop (NOT NULL DEFAULT 0 — existing
-- rows get rev 0, meaning "no events yet"; devices with no cursor or
-- cursor 0 take the full-snapshot path), one new table, no FK (mirrors
-- the RefreshToken migration style — logical tenant scoping, no cascade
-- risk), no existing table otherwise touched.

-- AlterTable: per-shop monotonic sync revision counter.
ALTER TABLE "Shop" ADD COLUMN "syncRev" INTEGER NOT NULL DEFAULT 0;

-- CreateTable: transactional outbox.
CREATE TABLE "SyncEvent" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "rev" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncEvent_pkey" PRIMARY KEY ("id")
);

-- One rev per shop per event (the monotonicity guarantee at the DB level).
CREATE UNIQUE INDEX "SyncEvent_shopId_rev_key" ON "SyncEvent"("shopId", "rev");

-- The delta-pull scan: WHERE "shopId" = ? AND "rev" > ? ORDER BY "rev".
CREATE INDEX "SyncEvent_shopId_rev_idx" ON "SyncEvent"("shopId", "rev");

-- Retention sweep (daily cleanup cron prunes events older than the window).
CREATE INDEX "SyncEvent_createdAt_idx" ON "SyncEvent"("createdAt");
