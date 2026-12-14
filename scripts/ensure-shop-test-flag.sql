-- ENSURE: Shop."isTest" column (P0-1, Premium UI Improvement Plan, Sprint 0)
--
-- Adds the test-tenant flag idempotently to environments where the
-- migration ledger has drift (the production recovery-documented case:
-- `prisma migrate deploy` exits 1 on the empty chain and `db push`
-- refuses on index drift). Safe to re-run — the DO block checks
-- information_schema first.
--
-- After the column exists, run scripts/flag-test-shops.sql to flag the
-- known diagnostic tenants. Once flagged they disappear from every
-- public surface (directory, nearby, /s/ landing, search, ISR params).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name   = 'Shop'
      AND column_name  = 'isTest'
  ) THEN
    ALTER TABLE "Shop" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;
    RAISE NOTICE 'ensure-shop-test-flag: added Shop."isTest"';
  ELSE
    RAISE NOTICE 'ensure-shop-test-flag: Shop."isTest" already present';
  END IF;
END $$;
