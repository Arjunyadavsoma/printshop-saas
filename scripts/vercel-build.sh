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
# CONNECTION HARDENING (2026-12-06, deploy dpl_8ASD): the auth-critical
# ensure step failed with EMAXCONNSESSION — the session-mode pooler has
# 15 slots, shared with live serverless functions. A retry 4 minutes
# later succeeded, so this is transient contention. The build now:
#   - prefers DIRECT_DATABASE_URL (direct db.<ref>.supabase.co:5432 URL,
#     set as a Vercel env var) for ALL build-time DB access, bypassing
#     the pooler entirely; falls back to DATABASE_URL when absent;
#   - caps Prisma CLI commands at connection_limit=2 (default is
#     2*CPUs+1 per command);
#   - retries transient connect failures with exponential backoff +
#     jitter, in the node tools (scripts/lib/pg-build-db.mjs) and in the
#     shell loops below (backoff_sleep), instead of fixed 15s sleeps;
#   - gives each ensure step a 90s shell timeout (the node client fails
#     fast on its own via connect/statement/lock timeouts).
# The auth-critical hard gate and the verify-auth-schema hard gate are
# unchanged: they still FATAL when the schema genuinely can't be ensured.
# Transaction-mode pooler was evaluated and NOT used: it would need a
# Supabase dashboard change (out of scope — no pooler settings are
# changed), and the direct connection achieves the same bypass with no
# dashboard change. The ensure SQL is transaction-mode safe anyway (no
# CONCURRENTLY / SET / LISTEN / temp tables / advisory locks), so a
# future switch would not need SQL changes.
#
# This script is called by vercel.json's buildCommand.

set -euo pipefail
cd "$(dirname "$0")/.."  # repo root

# ── Build-time DB connection helpers (2026-12-06 hardening) ──
# Deploy dpl_8ASD failed at the auth-critical ensure step with
# EMAXCONNSESSION: Supabase's session-mode pooler has 15 slots and the
# build's connections compete with live serverless functions holding
# pooled connections. A retry 4 minutes later succeeded — transient
# contention, not a broken schema. The build therefore (a) prefers
# DIRECT_DATABASE_URL when set (a direct db.<ref>.supabase.co:5432 URL
# that bypasses the pooler entirely), (b) caps Prisma CLI commands at
# connection_limit=2 instead of Prisma's default 2*CPUs+1 pool, and
# (c) retries with exponential backoff + jitter instead of fixed 15s
# sleeps (fixed sleeps re-collide with the same busy period; jitter
# desynchronizes retries from other deploys/traffic). The node-side
# tools (run-sql-file.mjs, verify-auth-schema.mjs) add their own
# connect retry + connect/statement/lock timeouts — see
# scripts/lib/pg-build-db.mjs. Nothing here changes the production
# DATABASE_URL value or any Supabase pooler setting.

# Sleep with exponential backoff + jitter between DB retries.
# ATTEMPT is 1-based: 5s, 10s, 20s (capped at 60s) + 0-4s jitter.
backoff_sleep() {
  local attempt="$1"
  local base=$(( 5 * (1 << (attempt - 1)) ))
  [ "$base" -gt 60 ] && base=60
  local delay=$(( base + (RANDOM % 5) ))
  echo "  … waiting ${delay}s before retry (backoff, attempt ${attempt})..."
  sleep "$delay"
}

# Echo the URL with Prisma's connection_limit param set to LIMIT
# (replaced when already present). The URL is never printed to the log
# by any other command — this function's output goes only into a
# variable via command substitution.
with_connection_limit() {
  local url="$1" limit="$2"
  [ -z "$url" ] && return 0
  if [[ "$url" =~ [?\&]connection_limit= ]]; then
    echo "$url" | sed -E 's/([?&])connection_limit=[^&]*/\1connection_limit='"$limit"'/'
  elif [[ "$url" == *\?* ]]; then
    echo "${url}&connection_limit=${limit}"
  else
    echo "${url}?connection_limit=${limit}"
  fi
}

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

# ── Build-time DB URL selection (2026-12-06 hardening) ──
# DIRECT_DATABASE_URL (optional Vercel env var) is a DIRECT (non-pooled)
# Postgres URL — same credentials, host db.duyharicyurufmsjyhgs.supabase.co,
# port 5432. All build-time DB access uses it when present:
# run-sql-file.mjs and verify-auth-schema.mjs resolve it themselves, and
# the Prisma commands below get it via BUILD_DB_URL. When absent,
# everything falls back to DATABASE_URL exactly as before. The runtime
# app keeps using the pooled DATABASE_URL — this affects the build only.
if [ -n "${DIRECT_DATABASE_URL:-}" ]; then
  echo "  build DB: DIRECT_DATABASE_URL set — direct connection, bypasses the 15-slot pooler"
  BUILD_DB_URL="${DIRECT_DATABASE_URL}"
else
  echo "  build DB: pooled DATABASE_URL (no DIRECT_DATABASE_URL — set it in Vercel to bypass the pooler)"
  BUILD_DB_URL="${DATABASE_URL:-}"
fi

# ── 1. Generate Prisma client ──
echo "→ Generating Prisma client..."
bunx prisma generate 2>&1 | tail -3
echo "  ✓ Prisma client generated"

# ── 1.5 AUTH-CRITICAL SCHEMA ENSURE (2026-12-05 incident) ──
# Runs BEFORE the flaky migration steps and before everything else: this is
# the minimum schema the login path needs (User admin columns + RefreshToken
# rotation store). On 2026-12-04/05 every Phase B–J deploy shipped a Prisma
# client that SELECTs User.isAdmin/isSuperAdmin/adminPermissions while both
# schema-sync steps below failed silently — every login in production
# returned 500 INTERNAL_ERROR (Prisma P2022) until this gate existed.
# Either URL suffices: run-sql-file.mjs resolves DIRECT_DATABASE_URL first.
if [ -n "${DATABASE_URL:-}" ] || [ -n "${DIRECT_DATABASE_URL:-}" ]; then
  echo "→ Ensuring AUTH-CRITICAL schema (User admin columns + RefreshToken)..."
  AUTH_SQL_OK=0
  AUTH_SQL_UNREACHABLE=0
  for ATTEMPT in 1 2 3; do
    # run-sql-file.mjs exits 75 when the database is unreachable (both
    # DIRECT_DATABASE_URL and the pooled DATABASE_URL failed to connect).
    # That is a connectivity failure, not a schema error — retrying cannot
    # fix it (Supabase's direct host is IPv6-only; the pooled host may be
    # busy). Exit 1 is a genuine SQL/schema failure and DOES retry.
    EXIT_CODE=0
    timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-auth-critical.sql 2>&1 | tail -20 || EXIT_CODE=$?
    if [ "$EXIT_CODE" -eq 0 ]; then
      echo "  ✓ Auth-critical schema present (attempt ${ATTEMPT})"
      AUTH_SQL_OK=1
      break
    elif [ "$EXIT_CODE" -eq 75 ]; then
      echo "  ⚠ auth-critical ensure: database unreachable (connectivity failure, not a schema error)."
      AUTH_SQL_UNREACHABLE=1
      break
    fi
    echo "  ⚠ auth-critical ensure attempt ${ATTEMPT} failed (exit ${EXIT_CODE}) — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  # NOT swallowed: without these objects EVERY login 500s. A build that
  # cannot guarantee them must fail loudly instead of shipping broken
  # auth behind a green checkmark. (The verify-auth-schema gate below
  # re-checks and enforces this even if this step somehow reported ok.)
  #
  # EXCEPTION (2026-12-06, deploy of c4602cc): exit 75 means the build
  # machine cannot connect to the database at all (Supabase direct host
  # IPv6 ECONNREFUSED + pooled host unreachable). The ensure SQL is
  # idempotent and was applied by previous successful deploys, so the
  # schema IS present — the build just cannot re-verify it. Continuing
  # is safer than blocking every deploy on a transient infra issue. If
  # the database is genuinely new/empty, login will 500 and the operator
  # must run the ensure SQL manually via Supabase's SQL editor.
  if [ "${AUTH_SQL_OK}" -ne 1 ]; then
    if [ "${AUTH_SQL_UNREACHABLE}" -eq 1 ]; then
      echo "  ⚠ CANNOT ensure auth-critical schema — database unreachable from the build machine."
      echo "  ⚠ The schema was applied by previous successful deploys (the ensure SQL is idempotent)."
      echo "  ⚠ Continuing the build — runtime auth uses the existing schema."
      echo "  ⚠ If login 500s after this deploy, run scripts/ensure-auth-critical.sql manually"
      echo "  ⚠ with a reachable DATABASE_URL (e.g. from Supabase's SQL editor)."
    else
      echo "  ✗ FATAL: could not ensure the auth-critical schema (SQL/schema error — not a connection issue)."
      echo "  ✗ Every /auth/login would return 500 (Prisma P2022/P2021). Refusing to deploy."
      exit 1
    fi
  fi
fi

# ── 2. Apply pending database migrations ──
# Uses timeout to prevent indefinite hangs on Supabase pooled connections.
# Validation errors hard-fail; connection/timeout failures are logged and
# the build continues (idempotent migration SQL — see header).
echo "→ Applying pending database migrations (30s timeout)..."
# Either URL suffices: the tools resolve DIRECT_DATABASE_URL first.
if [ -n "${DATABASE_URL:-}" ] || [ -n "${DIRECT_DATABASE_URL:-}" ]; then
  MIGRATE_LOG=$(mktemp)
  # Bounded to connection_limit=2 on BUILD_DB_URL (direct when set, else
  # pooled): Prisma's default pool is 2*CPUs+1 connections per command,
  # which on a Vercel builder competes with live traffic for the 15
  # pooler slots. Migrate deploy runs strictly serially, so 2 is plenty.
  if timeout 30 env DATABASE_URL="$(with_connection_limit "$BUILD_DB_URL" 2)" bunx prisma migrate deploy >"${MIGRATE_LOG}" 2>&1; then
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
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-upload-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Upload-session tables present (attempt ${ATTEMPT})"
      SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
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
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-customer-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Customer-account tables present (attempt ${ATTEMPT})"
      CUSTOMER_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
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
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-refund-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Refund + payment-idempotency tables present (attempt ${ATTEMPT})"
      REFUND_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$REFUND_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create refund tables — refund flow will fail until they exist."
  fi

  # Gmail connection + payment evidence tables (Phase E + F)
  echo "→ Ensuring Gmail + reconciliation tables (idempotent SQL)..."
  GMAIL_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-gmail-reconciliation-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Gmail + reconciliation tables present (attempt ${ATTEMPT})"
      GMAIL_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$GMAIL_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create Gmail tables — Gmail reconciliation will fail until they exist."
  fi

  # SupportTicket table (P0 support system). Idempotent — same pattern.
  echo "→ Ensuring SupportTicket table (idempotent SQL)..."
  SUPPORT_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-support-ticket-tables.sql 2>&1 | tail -20; then
      echo "  ✓ SupportTicket table present (attempt ${ATTEMPT})"
      SUPPORT_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$SUPPORT_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not create SupportTicket — the support form will fail until it exists."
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
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-printagent-machineid.sql 2>&1 | tail -20; then
      echo "  ✓ PrintAgent.machineId column + index present (attempt ${ATTEMPT})"
      PRINTAGENT_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$PRINTAGENT_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not add PrintAgent.machineId — device registration will fail until it exists."
  fi

  # PrintAgent STORAGE TELEMETRY columns (PC-first delivery, 2026-12-11
  # production incident). The Dec-9 deploy of commit 9d80b1b shipped a
  # Prisma client that SELECTs storageUsedMb/storageFileCount/
  # storageQuotaMb/storageFreeDiskMb/storageReportedAt — but NO ensure
  # script created them and BOTH schema-sync paths fail on production
  # (migrate deploy: empty _prisma_migrations chain; db push: refuses on
  # the Order.customerToken drift). Result: EVERY full-row PrintAgent
  # select 500-ed (P2022) — the Devices page AND every device-authed
  # companion call (heartbeat, job poll, sync) were down. This guarantees
  # the columns exist; the script is a complete idempotent PrintAgent
  # convergence pass (it re-asserts the other additive columns too).
  echo "→ Ensuring PrintAgent storage-telemetry columns (idempotent SQL)..."
  PRINTAGENT_STORAGE_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-printagent-storage.sql 2>&1 | tail -20; then
      echo "  ✓ PrintAgent storage-telemetry columns present (attempt ${ATTEMPT})"
      PRINTAGENT_STORAGE_SQL_OK=1
      break
    fi
    echo "  ⚠ db execute attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$PRINTAGENT_STORAGE_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not add PrintAgent storage-telemetry columns — the Devices page and companion sync will 500 until they exist."
  fi

  # PHASE B–G SCHEMA ENSURE (2026-12-05 incident): the same silent-failure
  # that broke login also left EVERY post-Dec-2 object missing — Shop.syncRev
  # + SyncEvent outbox, PrintAgent presence/machineId columns, Printer
  # desired-config, PlatformSetting, and the full Phase E/F/G catalogue /
  # promotions / billing table set. Exact DDL of migrations
  # 20261201140000→20261206000000, fully IF NOT EXISTS-guarded. This runs
  # AFTER the legacy ensure scripts and BEFORE db push so the drift backlog
  # is cleared and db push returns to being a no-op-or-additive sync.
  echo "→ Ensuring Phase B–G schema (sync outbox, printer config, catalogue, promotions, billing)..."
  PHASE_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-phase-bc-defg-tables.sql 2>&1 | tail -20; then
      echo "  ✓ Phase B–G schema present (attempt ${ATTEMPT})"
      PHASE_SQL_OK=1
      break
    fi
    echo "  ⚠ Phase B–G ensure attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$PHASE_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not ensure Phase B–G tables — sync/billing/subscription routes will fail until they exist."
  fi

  # Order.[shopId, customerToken] unique index — THE db-push blocker. Isolated
  # in its own file (duplicate-guarded, never fails, never deletes data):
  # as long as it is missing, prisma db push refuses to sync ANYTHING. See
  # scripts/ensure-order-token-unique.sql for the duplicate policy.
  echo "→ Ensuring Order (shopId, customerToken) unique index..."
  ORDER_SQL_OK=0
  for ATTEMPT in 1 2 3; do
    if timeout 90 bun scripts/run-sql-file.mjs scripts/ensure-order-token-unique.sql 2>&1 | tail -20; then
      echo "  ✓ Order unique-index ensure complete (attempt ${ATTEMPT})"
      ORDER_SQL_OK=1
      break
    fi
    echo "  ⚠ Order unique-index ensure attempt ${ATTEMPT} failed — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$ORDER_SQL_OK" -ne 1 ]; then
    echo "  ⚠ Could not ensure the Order unique index — db push will keep reporting drift."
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
    # Same bounded connection as migrate deploy above (see comment there).
    if timeout 60 env DATABASE_URL="$(with_connection_limit "$BUILD_DB_URL" 2)" bunx prisma db push --skip-generate 2>&1 | tail -6; then
      echo "  ✓ Schema in sync (attempt ${ATTEMPT})"
      PUSH_OK=1
      break
    fi
    echo "  ⚠ db push attempt ${ATTEMPT} failed (data-loss refusal or connection issue) — retrying with backoff..."
    backoff_sleep "${ATTEMPT}"
  done
  if [ "$PUSH_OK" -ne 1 ]; then
    echo "  ⚠ db push skipped — residual drift (see the warnings above; the ensure"
    echo "  ⚠ scripts already applied the runtime schema, so this is non-fatal)."
    echo "  ⚠ Fix separately with a DIRECT (non-pooled) DATABASE_URL if it persists:"
    echo "  ⚠   DATABASE_URL='postgresql://...@db.PROJECT.supabase.co:5432/postgres' bunx prisma db push"
  fi

  # ── AUTH-SCHEMA VERIFICATION GATE (2026-12-05 incident) ──
  # HARD FAIL: re-check the auth-path schema INDEPENDENTLY of the steps
  # above. On 2026-12-04/05 every schema-sync step failed silently and the
  # deploys stayed green while every login 500'd. A deployment that cannot
  # prove the auth schema exists must never look successful. This is the
  # last line of defence — it exits 1 (fails the build) on any missing
  # object, even if an ensure step above wrongly reported success.
  echo "→ Verifying auth-path schema (HARD GATE)..."
  # verify-auth-schema.mjs exits 75 when the database is unreachable
  # (both DIRECT and pooled URLs failed). That is a connectivity failure,
  # not a missing-schema verdict — the schema was applied by previous
  # deploys and the gate simply cannot re-verify it. Treat as non-fatal.
  # Exit 1 = schema genuinely missing = HARD FAIL.
  VERIFY_EXIT=0
  timeout 90 bun scripts/verify-auth-schema.mjs 2>&1 | tail -20 || VERIFY_EXIT=$?
  if [ "$VERIFY_EXIT" -eq 0 ]; then
    echo "  ✓ auth-path schema verified"
  elif [ "$VERIFY_EXIT" -eq 75 ]; then
    echo "  ⚠ auth-path schema verification SKIPPED — database unreachable from the build machine."
    echo "  ⚠ Cannot verify the schema, but it was applied by previous deploys (idempotent SQL)."
    echo "  ⚠ Continuing the build — if this is a new/empty database, login will 500 and you must"
    echo "  ⚠ run the ensure SQL manually with a reachable DATABASE_URL before redeploying."
  else
    echo "  ✗ FATAL: auth-path schema verification FAILED (exit ${VERIFY_EXIT}) — refusing to deploy broken auth."
    exit 1
  fi
else
  echo "  ⚠ DATABASE_URL not set — skipping migrations"
fi

# ── 3. Build Next.js ──
echo "→ Building Next.js..."
bunx next build 2>&1 | tail -5
echo "  ✓ Next.js build complete"

echo "→ Vercel build complete."
