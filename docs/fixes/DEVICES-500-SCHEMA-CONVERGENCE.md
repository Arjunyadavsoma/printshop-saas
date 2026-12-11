# Fix — /shop/devices 500 "Internal server error" + broken device sync (2026-12-11)

## Symptom (production, printelyx.cc.cd)

- Shop dashboard **Devices & Printers** page (`/shop/devices`) shows
  `Couldn't load devices — Internal server error` (HTTP 500 from
  `GET /api/v1/shops/me/devices`).
- Every **device-authenticated companion call** (heartbeat
  `/api/v1/agents/heartbeat`, job poll, `/api/v1/sync/*`) fails the same
  way — the PrintEXE companion cannot sync at all.
- Other pages keep working (Orders / Payments badges load) — the failure is
  PrintAgent-specific, not a database outage.

Screenshot evidence: `Screenshot 2026-12-11 065406.png` (uploaded by the
shopkeeper).

## Root cause

Commit `9d80b1b` (PC-first delivery, 2026-12-09) added five columns to
`PrintAgent` in `prisma/schema.prisma` and started SELECTing/writing them:

- `storageUsedMb`, `storageFileCount`, `storageQuotaMb`,
  `storageFreeDiskMb`, `storageReportedAt`
- consumed by `GET /api/v1/shops/me/devices`, the heartbeat payload, and
  every full-row Prisma select of PrintAgent (`withDeviceAuth`'s
  `findByTokenHash` included).

The **production database never received those columns**:

1. `prisma migrate deploy` fails instantly on production (empty
   `_prisma_migrations` chain — documented in `scripts/vercel-build.sh`).
2. `prisma db push` refuses on the unrelated `Order.[shopId, customerToken]`
   drift, so it creates nothing.
3. Every previous additive PrintAgent change shipped with an idempotent
   ensure script (`ensure-printagent-machineid.sql`, the Phase B.1 section
   of `ensure-phase-bc-defg-tables.sql`) — **the storage telemetry columns
   had none**. This was the convergence gap.

Result: the deployed Prisma client requests columns that don't exist →
Prisma **P2022 "Column does not exist"** → the API's error envelope returns
`500 INTERNAL_ERROR` for every PrintAgent read/write. Local dev (SQLite,
schema-pushed) never sees it; CI (fresh migrate-deploy databases) never
sees it — only production, whose schema converges via ensure scripts.

## Fix

| Change | File |
|---|---|
| New idempotent ensure script — storage telemetry + precision + a defensive re-assert of every other additive PrintAgent column | `scripts/ensure-printagent-storage.sql` |
| Wired into the deploy build (after the machineId ensure step, with the same 3-attempt backoff pattern) | `scripts/vercel-build.sh` |
| Migration made idempotent (`ADD COLUMN IF NOT EXISTS`, TIMESTAMP(3) directly) per the edited-migration tolerance contract already used by `20261207000000` | `prisma/migrations/20261209000000_printagent_storage_telemetry/migration.sql` |

The next production deploy runs the ensure script and converges the
schema; `GET /api/v1/shops/me/devices`, heartbeats and the whole device
sync path recover.

## Verification

- Local (SQLite dev db): `GET /api/v1/shops/me/devices` → 200 with device
  list (schema-complete database — confirms the route logic itself is sound
  and the failure is schema-driven).
- `tsc --noEmit` ✓, `eslint` ✓ (0 errors), `vitest run` 1409 passed / 32
  skipped; the only failures are the three real-PostgreSQL-tier suites that
  need a live PG service (provided in CI, absent in this sandbox) —
  unmodified by this change.
- CI gates on push: `ci.yml` (fresh `migrate deploy` chain + suites),
  `migration-integrity.yml` (fresh-install replay + zero-drift diff —
  validates the edited migration produces the identical end state).

## Regression-class note

Any future additive PrintAgent (or other model) change MUST ship with its
ensure-script coverage in the same commit, or production will diverge
again. The defence-in-depth re-assert block in
`ensure-printagent-storage.sql` makes PrintAgent a complete convergence
pass; new models need their own.
