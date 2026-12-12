-- Repair double-encoded PriceRule slabs (2026-12-12 production recovery).
--
-- ROOT CAUSE: the register API's rule seeding (Defect-7/8, both the
-- anonymous and finish-setup paths) inserted slabs as
--   slabs: JSON.stringify([{ minPages: 1, perPagePaise: ... }])
-- into a Prisma `Json` (jsonb) column. Prisma stores that JS string as a
-- JSON *string value* — i.e. the column now contains the TEXT of the
-- intended array, double-encoded. Every reader then sees a string:
--   - the public shop page's buildPricingBoard spreads it into characters
--     → cheapest.perPagePaise undefined → "from ₹NaN/page";
--   - the quote engine's `rule.slabs[0]` is the character "[" → the
--     ruleMissing fallback ("Estimated price — some pricing rules are
--     missing") and the invisible ₹5 min-order clamp — exactly what the
--     Defect-7/8 seeding was meant to close.
-- Every shop registered through the API since that commit is affected
-- (verified live: a fresh test shop's public page rendered "₹NaN/page").
--
-- THE FIX has two halves: the register route now writes object arrays
-- (matching the seed), and THIS script repairs the rows already written —
-- for every shop registered via the API so far, in production, on every
-- deploy (idempotent no-op after the first run).
--
-- Safety: guarded by jsonb_typeof = 'string' AND the parsed content being
-- an array — after the repair the WHERE clause no longer matches. Never
-- touches rows that are already arrays; never drops anything.

UPDATE "PriceRule"
SET "slabs" = ("slabs" #>> '{}')::jsonb,
    "updatedAt" = now()
WHERE jsonb_typeof("slabs") = 'string'
  AND jsonb_typeof(("slabs" #>> '{}')::jsonb) = 'array';
