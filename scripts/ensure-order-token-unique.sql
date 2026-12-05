-- Order.[shopId, customerToken] UNIQUE INDEX ENSURE (2026-12-05 incident fix)
--
-- WHY THIS IS ISOLATED IN ITS OWN FILE: this is the ONE schema object whose
-- creation can legitimately fail on real data — if duplicate (shopId,
-- customerToken) pairs exist, CREATE UNIQUE INDEX aborts, and because the
-- SQL runner executes a whole file inside one implicit transaction, every
-- earlier statement in that file would ROLL BACK. The auth-critical and
-- Phase B–G ensure scripts must NEVER be held hostage by this object, so
-- it runs separately (scripts/vercel-build.sh invokes it after them).
--
-- WHY IT MATTERS: prisma db push has been refusing to sync ANY schema
-- change because this index is missing in production (a unique-index
-- addition is always flagged as possible-data-loss, so db push demands
-- --accept-data-loss and then applies NOTHING — the Dec 4–5 Phase B–J
-- deploys shipped code against a schema that never arrived, breaking
-- every login with P2022). Creating the index here removes the drift so
-- db push goes back to being a no-op-or-additive sync.
--
-- DUPLICATE POLICY: NEVER fail and NEVER delete data silently. If the
-- table has duplicate groups, keep the data, skip the index, and raise a
-- WARNING with the duplicate count so the operator sees it in the build
-- log and can dedupe deliberately. (Duplicates would be a token-generator
-- collision — the 20251117000001 migration's analysis — and must be
-- resolved by hand, not by an automated deploy step.)

DO $$
DECLARE
    duplicate_groups INTEGER;
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public' AND indexname = 'Order_shopId_customerToken_key'
    ) THEN
        RETURN; -- already present — no-op
    END IF;

    SELECT COUNT(*) INTO duplicate_groups FROM (
        SELECT "shopId", "customerToken"
        FROM "Order"
        GROUP BY "shopId", "customerToken"
        HAVING COUNT(*) > 1
    ) AS dupes;

    IF duplicate_groups = 0 THEN
        CREATE UNIQUE INDEX "Order_shopId_customerToken_key"
            ON "Order"("shopId", "customerToken");
        RAISE NOTICE 'created Order_shopId_customerToken_key (no duplicates present)';
    ELSE
        RAISE WARNING 'Order has % duplicate (shopId, customerToken) groups — unique index NOT created; prisma db push will keep reporting drift until they are deduped by hand', duplicate_groups;
    END IF;
END $$;
