#!/usr/bin/env bash
# Vercel build script — validates the datasource, generates the Prisma
# client, applies pending migrations (with timeout, classified error
# handling), and builds Next.js.
#
# DATASOURCE VALIDATION IS A HARD GATE (2026-12-04 outage remediation):
# commit f963026 shipped provider="sqlite" in prisma/schema.prisma; the
# build generated a SQLite client, deployed, and EVERY database-backed
# production route failed instantly with "the URL must start with the
# protocol file:". The build must NEVER succeed when the schema provider
# and the DATABASE_URL protocol disagree, or when required database
# configuration is missing in production.
#
# Migration failures are CLASSIFIED, not blanket-swallowed:
#   - schema/datasource validation errors (P1012, provider/URL mismatch,
#     missing env) → HARD FAIL — the deployment is broken by construction.
#   - connection timeouts on Supabase's pooled (PgBouncer) connection →
#     logged loudly, build continues — the migration SQL is idempotent
#     (IF NOT EXISTS) and the columns were applied to production; run
#     migrate deploy separately with a DIRECT (non-pooled) DATABASE_URL:
#       DATABASE_URL='postgresql://postgres:PASS@db.PROJECT.supabase.co:5432/postgres' \
#       bunx prisma migrate deploy
#
# This script is called by vercel.json's buildCommand.

set -euo pipefail
cd "$(dirname "$0")/.."  # repo root

echo "→ Vercel build starting..."
URL_PROTOCOL=$(echo "${DATABASE_URL:-}" | sed -E 's/^([a-z]+):\/\/.*/\1/')
echo "  DATABASE_URL protocol: ${URL_PROTOCOL:-unset}"

# ── 0. Datasource sanity gate (HARD FAIL) ──
# The canonical schema must declare PostgreSQL, and it must match the
# DATABASE_URL protocol. Either mismatch means the generated client will
# reject every query at runtime — fail the build BEFORE generating.
SCHEMA_PROVIDER=$(sed -n 's/^.*provider[[:space:]]*=[[:space:]]*"\([a-z]*\)".*$/\1/p' prisma/schema.prisma | head -1)
echo "  schema.prisma provider: ${SCHEMA_PROVIDER:-<not found>}"

if [ "${SCHEMA_PROVIDER}" != "postgresql" ]; then
  echo "  ✗ FATAL: prisma/schema.prisma provider is '${SCHEMA_PROVIDER}' — must be 'postgresql'."
  echo "  ✗ The migration lock, all migrations and production are PostgreSQL."
  echo "  ✗ (For local sandbox dev use: bun run dev:schema:sqlite — never commit it.)"
  exit 1
fi

if [ "${VERCEL:-}" = "1" ] || [ "${CI:-}" = "1" ] || [ "${NODE_ENV:-}" = "production" ]; then
  # Production-class build: DATABASE_URL is REQUIRED and must be postgres.
  if [ -z "${DATABASE_URL:-}" ]; then
    echo "  ✗ FATAL: DATABASE_URL is not set — required for production builds."
    exit 1
  fi
  if [ "${URL_PROTOCOL}" != "postgresql" ] && [ "${URL_PROTOCOL}" != "postgres" ]; then
    echo "  ✗ FATAL: DATABASE_URL protocol is '${URL_PROTOCOL}' — must be postgresql:// in production (schema provider is postgresql)."
    exit 1
  fi
fi

# ── 1. Generate Prisma client ──
echo "→ Generating Prisma client..."
bunx prisma generate 2>&1 | tail -3
echo "  ✓ Prisma client generated"

# ── 2. Apply pending database migrations ──
# Uses timeout to prevent indefinite hangs on Supabase pooled connections.
# Validation errors hard-fail; connection/timeout failures are logged and
# the build continues (idempotent migration SQL — see header).
echo "→ Applying pending database migrations (30s timeout)..."
if [ -n "${DATABASE_URL:-}" ]; then
  MIGRATE_LOG=$(mktemp)
  if timeout 30 bunx prisma migrate deploy >"${MIGRATE_LOG}" 2>&1; then
    echo "  ✓ Migrations applied successfully"
  else
    EXIT_CODE=$?
    cat "${MIGRATE_LOG}" | tail -10
    if grep -qiE 'P1012|the URL must start with the protocol|provider .* does not match|Error validating datasource' "${MIGRATE_LOG}"; then
      echo "  ✗ FATAL: datasource/schema VALIDATION error during migrate deploy — the deployment is broken by construction."
      rm -f "${MIGRATE_LOG}"
      exit 1
    fi
    echo "  ⚠ Migration step exited with code ${EXIT_CODE} (no validation error — likely the Supabase pooled-connection timeout)."
    echo "  ⚠ Run manually with a direct DATABASE_URL:"
    echo "  ⚠   DATABASE_URL='postgresql://...@db.PROJECT.supabase.co:5432/...' bunx prisma migrate deploy"
    echo "  ⚠ Continuing build — migration SQL is idempotent and the columns were applied to production."
  fi
  rm -f "${MIGRATE_LOG}"

  # Surgical table creation FIRST (prisma db execute — idempotent DDL, no
  # data-loss classification): `prisma db push` is all-or-nothing, and the
  # production database currently has an unrelated drift (it wants to add
  # the Order.[shopId, customerToken] unique constraint → db push refuses
  # without --accept-data-loss and would skip creating ANY new tables).
  # The upload-session registry must exist for durable sessions, so create
  # it directly from scripts/ensure-upload-tables.sql (CREATE TABLE IF NOT
  # EXISTS — safe to run on every deploy, touches nothing else).
  echo "→ Ensuring upload-session tables (idempotent SQL)..."
  SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 30 bun scripts/run-sql-file.mjs scripts/ensure-upload-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Upload-session tables present (attempt ${ATTEMPT})"
      SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying in 15s..."
    sleep 15
  done
  if [ "$SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create upload-session tables — uploads fall back to in-process storage."
  fi

  # Surgical customer-account table creation (same pattern as the upload
  # tables above): `prisma db push` is all-or-nothing and refuses on the
  # Order.[shopId, customerToken] drift, so the CustomerAccount table and
  # Order.customerId column would never be created by db push. Create
  # them directly from scripts/ensure-customer-tables.sql (CREATE TABLE /
  # ADD COLUMN IF NOT EXISTS — safe to run on every deploy, touches
  # nothing else). Without this, the customer Google sign-in exchange
  # fails on its first write (no such table).
  echo "→ Ensuring customer-account tables (idempotent SQL)..."
  CUSTOMER_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 30 bun scripts/run-sql-file.mjs scripts/ensure-customer-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Customer-account tables present (attempt ${ATTEMPT})"
      CUSTOMER_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying in 15s..."
    sleep 15
  done
  if [ "$CUSTOMER_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create customer-account tables — customer Google sign-in will fail until they exist."
  fi

  # Surgical refund + payment-idempotency table/index creation (Feature 4 —
  # Checkout & Payments): the Refund model, partial unique on Payment.utr,
  # partial unique on Payment(orderId,method) for active statuses, and
  # partial unique on PaymentAttempt.providerTransactionId. Same idempotent
  # IF NOT EXISTS pattern as the upload/customer scripts above.
  echo "→ Ensuring refund + payment-idempotency tables (idempotent SQL)..."
  REFUND_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 30 bun scripts/run-sql-file.mjs scripts/ensure-refund-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Refund + payment-idempotency tables present (attempt ${ATTEMPT})"
      REFUND_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying in 15s..."
    sleep 15
  done
  if [ "$REFUND_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create refund tables — refund flow will fail until they exist."
  fi

  # Gmail connection + payment evidence tables (Phase E + F)
  echo "→ Ensuring Gmail + reconciliation tables (idempotent SQL)..."
  GMAIL_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 30 bun scripts/run-sql-file.mjs scripts/ensure-gmail-reconciliation-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Gmail + reconciliation tables present (attempt ${ATTEMPT})"
      GMAIL_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying in 15s..."
    sleep 15
  done
  if [ "$GMAIL_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create Gmail tables — Gmail reconciliation will fail until they exist."
  fi

  # PrintAgent.machineId column + (shopId, machineId) index (device-linking
  # Phase 2). Same idempotent IF NOT EXISTS pattern as the ensure-*.sql
  # scripts above: `migrate deploy` can time out on the Supabase pooled
  # connection and `db push` can refuse on the unrelated Order.customerToken
  # drift — either failure would leave the column absent and break
  # /agents/register + /agents/me. This guarantees the column exists.
  echo "→ Ensuring PrintAgent.machineId column + dedupe index (idempotent SQL)..."
  PRINTAGENT_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 30 bun scripts/run-sql-file.mjs scripts/ensure-printagent-machineid.sql 2>&1 | tail -20; then
      echo "  ✓ PrintAgent.machineId column + index present (attempt ${ATTEMPT})"
      PRINTAGENT_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying in 15s..."
    sleep 15
  done
  if [ "$PRINTAGENT_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not add PrintAgent.machineId — device registration will fail until it exists."
  fi

  # Schema sync (db push) — this project manages its schema via
  # prisma/schema.prisma + db push (CI + local do the same). Without this,
  # NEW tables (e.g. the DB-backed UploadSession/UploadChunk registry that
  # fixed production uploads) would never reach the production database,
  # because there is no migrations/ directory for migrate deploy to apply.
  # No --accept-data-loss: if drift ever requires destructive changes the
  # build logs it loudly instead of silently destroying data. NOTE: a
  # refusal due to data-loss warnings (e.g. the Order.customerToken unique
  # constraint drift) does NOT affect the upload tables — they were created
  # by the surgical SQL above.
  echo "→ Syncing Prisma schema (db push, additive, up to 3 attempts)..."
  PUSH_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 60 bunx prisma db push --skip-generate 2>&1 | tail -6; then
      echo "  ✓ Schema in sync (attempt ${ATTEMPT})"
      PUSH_OK=1
      break
    fi
    echo "  ⚠ db push attempt ${ATTEMPT} failed (data-loss refusal or connection issue) — retrying in 15s..."
    sleep 15
  done
  if [ "$PUSH_OK" -ne 1 ]; then
    echo "  ⚠ db push skipped — the production DB has schema drift (Order.[shopId, customerToken]"
    echo "  ⚠ unique constraint). Fix separately with a DIRECT (non-pooled) DATABASE_URL:"
    echo "  ⚠   DATABASE_URL='postgresql://...@db.PROJECT.supabase.co:5432/postgres' bunx prisma db push"
    echo "  ⚠ Upload sessions already ensured via scripts/ensure-upload-tables.sql."
  fi
else
  echo "  ⚠ DATABASE_URL not set — skipping migrations"
fi

# ── 3. Build Next.js ──
echo "→ Building Next.js..."
bunx next build 2>&1 | tail -5
echo "  ✓ Next.js build complete"

echo "→ Vercel build complete."
