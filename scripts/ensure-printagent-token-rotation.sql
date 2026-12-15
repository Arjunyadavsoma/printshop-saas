-- Ensure the PrintAgent.tokenRotationSource column exists (CL-033 fix).
--
-- Why: production converges via these ensure scripts, not migrate deploy
-- (the Supabase pooled connection blocks session-level migration
-- operations; see vercel-build.sh). The column records who performed the
-- last token rotation — 'device' (self-rotation, previous token keeps a
-- bounded recovery path) vs 'owner' (shopkeeper compromise response,
-- previous token gets NO rotation power). Mirrors
-- prisma/migrations/20261215100000_printagent_token_rotation_source/
-- migration.sql and prisma/schema.prisma model PrintAgent.
-- Additive only: no column drops, no type changes, no data rewrite.

ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "tokenRotationSource" TEXT;
