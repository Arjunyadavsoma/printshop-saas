-- Ensure the PrintAgent.machineId column + (shopId, machineId) index exist.
--
-- Why: `prisma migrate deploy` and `prisma db push` can BOTH fail to create
-- this column in production, independently:
--   * `migrate deploy` times out on Supabase's pooled (PgBouncer) connection
--     on session-level migration operations (see vercel-build.sh).
--   * `db push` is all-or-nothing and currently REFUSES on the unrelated
--     Order.[shopId, customerToken] drift (it classifies that as possible
--     data loss) — so it skips creating this column too.
-- Without the column, POST /api/v1/agents/register (which writes
-- `machineId`) and GET /api/v1/agents/me (which reads it) would 500.
--
-- This script creates exactly the column + index, idempotently
-- (IF NOT EXISTS), touching nothing else. Run by scripts/vercel-build.sh
-- before the db push attempt, via scripts/run-sql-file.mjs.
--
-- The SQL mirrors prisma/migrations/20261201160000_printagent_machine_id/
-- migration.sql and prisma/schema.prisma model PrintAgent.machineId.
-- Additive only: no column drops, no type changes, no data rewrite.

ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "machineId" TEXT;

-- Dedupe lookups are always (shopId, machineId) scoped — an index-only
-- answer for the register route's pre-insert check.
CREATE INDEX IF NOT EXISTS "PrintAgent_shopId_machineId_idx" ON "PrintAgent"("shopId", "machineId");
