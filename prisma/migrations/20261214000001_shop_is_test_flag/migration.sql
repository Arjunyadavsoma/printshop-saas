-- P0-1 (Premium UI plan): test-tenant flag on Shop.
--
-- Test/diagnostic tenants (deployment checks, staging seeds, diagnostic
-- shops) previously rendered in live customer results ("Deploy
-- Verification", "Diag Check", "Recovery Test" visible on the production
-- find-a-shop page). This column lets the repository layer exclude them
-- from every public discovery surface while keeping the shop + owner data
-- intact for admin visibility.
--
-- Idempotent-ish: standard `prisma migrate deploy` guards this with the
-- _prisma_migrations ledger; the ensure-shop-test-flag.sql convergence
-- script covers environments where the ledger is unusable (P1001 drift).

ALTER TABLE "Shop" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;
