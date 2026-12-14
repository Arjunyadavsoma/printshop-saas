-- DB-4 fix (Phase 2 database audit, blueprint Phase 2 gate):
--
-- The public /o/lookup endpoint (src/app/api/v1/o/lookup/route.ts) performs a
-- cross-shop findOne on Order.orderNumber — previously WITHOUT an index,
-- forcing a full-table sequential scan on every public lookup. With order
-- volume growth this is both a latency and a resource hazard.
--
-- orderNumber is NOT globally unique (only (shopId, tokenNumber) is unique),
-- so this is a plain btree index, not a unique one. The lookup route pairs
-- orderNumber + last-4-phone as its verification tuple, so the query remains
-- deterministic enough to be indexed usefully; cross-shop collisions resolve
-- first-match (documented audit limitation DB-4 — the API contract keeps
-- orderNumber+phone, so this index closes the performance half of DB-4).
--
-- Guarded CREATE INDEX IF NOT EXISTS keeps this idempotent for the
-- ensure-tier convergence path; mirrored in prisma/pg-constraints.sql.
CREATE INDEX IF NOT EXISTS "Order_orderNumber_idx"
  ON "Order" ("orderNumber");
