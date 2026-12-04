# PRINTELYX Recovery — Baseline (Phase 0)

> Generated 2026-12-04 during the two-repository recovery mission.
> Companion documents: `docs/recovery/REMEDIATION.md` (live issue register),
> PrintEXE: `docs/recovery/BASELINE.md`.

## Repository state (SaaS — printshop-saas)

| Item | Value (verified 2026-12-04) |
|---|---|
| Default branch | `main` |
| main HEAD at mission start | `f963026` (console UI + API commit; UUID message) |
| main HEAD after emergency fix | `89629b1` — `fix(prisma): restore PostgreSQL datasource` |
| Working tree | clean |
| Open PRs | #24 (draft) "Unified device control: command system, printer management, desired-state config, presence (Phases 0-11)" — base `94e9192`, head `0b36f78`, CI green (but see hidden-failure note below) |
| Deployed production | https://printelyx.cc.cd (Vercel, bom1 region) |

### Production state at mission start (verified live)

- `GET /api/v1/ready` → **503**, `database: { healthy: false, latencyMs: 1 }` — instant failure, not a timeout.
- `GET /api/console/bootstrap` → **500** with body: `Error validating datasource db: the URL must start with the protocol file:` — the deployed build had `provider = "sqlite"` baked into the generated Prisma client while production `DATABASE_URL` is `postgresql://…` (Supabase).
- Root cause: commit `f963026` (pushed 2026-12-04 13:51 UTC) accidentally committed a sandbox-local `provider = "sqlite"` flip in `prisma/schema.prisma`. Vercel deployed it → **every database-backed route on the production site failed instantly.** This was an active production outage.
- Remediation: `89629b1` restores `provider = "postgresql"` and adds a local-dev override mechanism (`scripts/dev-sqlite.mjs`, gitignored `prisma/dev-local-sqlite.prisma`) so the canonical provider never changes for sandbox convenience again.
- `GET /api/v1/health` → 200 (static liveness, does not check DB).

### Prisma / database architecture

- `prisma/migrations/migration_lock.toml`: `provider = "postgresql"`.
- 32 migrations (2025-11-07 → 2026-12-01), PostgreSQL dialect.
- The partial unique index `PaymentAttempt_active_order_unique ON ("orderId") WHERE "status" = 'created'` exists **only in migrations** (migration `20251110000000_add_active_attempt_unique_index`). Prisma's schema DSL cannot express partial indexes, so `prisma db push` **never creates it** — this is the root of the PR #24 hidden concurrency failure (see Phase 4).
- Migration `20251124000001_mobile_executor_queue_v2` is misdated (2025-11-24 vs its dependency `20261121000000_product_phase1_models` creating the `Printer` table). It was repaired 2026-11-30 with `to_regclass` guards; whether the full chain now replays on a fresh DB must be re-proven (CI comment predates the repair).

### CI / workflows (printshop-saas)

| Workflow | Purpose | Notes |
|---|---|---|
| `ci.yml` | validate (TS, ESLint, unit + PG tier) | Provisions postgres:16 at 127.0.0.1:5433; applies schema via **`db push`** (comment: chain not replayable, "P1-14 owner decision pending"); real-Postgres tier has **`continue-on-error: true`** — failures invisible to merge gate |
| `migration-integrity.yml` | migrate-deploy-execution | Green on PR #24 |
| `site-audit.yml` | audit job | Green on PR #24 |
| `build-android.yml` | Android shopkeeper app | Not run on PR #24 |
| `cleanup-cron.yml` | cron | — |

Real-Postgres suites (vitest.postgres.config.ts): checkout-real-postgres, app-webhook-integration, app-checkout-concurrency, migration-integrity, webhook-postgres-fk. They assert migration-produced schema (partial index, FKs, `_prisma_migrations` baseline) — they **fail by design** under `db push` provisioning and are hidden by `continue-on-error`.

### Build / deployment

- `vercel.json` → `buildCommand: bash scripts/vercel-build.sh`.
- `scripts/vercel-build.sh`: `prisma generate` → `migrate deploy` with 30s timeout **whose failure is logged but the build CONTINUES**; then five `ensure-*.sql` surgical scripts (idempotent CREATE IF NOT EXISTS); then `prisma db push` (3 attempts, failures logged, build continues); then `next build`. A schema-validation failure must FAIL the build (mission Phase 1 requirement) — currently it does not for migration steps (generate/next-build failures do fail).

### Console API security (Phase 2 target — confirmed)

- 18 route files under `src/app/api/console/*`: account, audit, bootstrap, commands, customers, devices (+[id]), jobs/[id]/action, notifications, orders (+[id], [id]/action), pricing, printers (+[id]), queue, reports, settings.
- All resolve the **fixed demo shop slug `printelyx-studio`** via `getConsoleShop()` with **no authentication of the caller** (`src/lib/console/service.ts` documents "preview mode"). Reads and mutations (order actions, pricing writes, settings writes, device actions, job actions) operate on whatever shop that slug resolves to, if seeded.
- The real application auth stack exists and is solid: `src/lib/api/with-auth.ts` (`withAuth` JWT + role + shop-scope + stale-token rejection, `withDeviceAuth`, `withCustomerAuth`), JWT adapter with PBKDF2/HS256 + refresh rotation in `src/lib/auth/`.
- Mitigating factor at mission start: the demo shop is not seeded in production (bootstrap 500s on "not seeded" once DB is restored), but the routes are live and unauthenticated — unacceptable exposure.

### Seed safety (Phase 3 target — confirmed)

- `prisma/console-seed.ts` line 50: `customerAccount.deleteMany({})` — **unscoped deletion of every customer account in the database** if run against the wrong (production) database. All other deletes are scoped to the demo shop slug, but this one is global. No production guard exists.
- `prisma/seed.ts` also contains deleteMany cleanup scoped per shop (verify scoping).

### Dev routes in production

- `src/app/api/v1/dev/seed/route.ts`, `src/app/api/v1/dev/orders/[id]/mark-paid/route.ts`, `src/app/api/v1/payments/dev/*/simulate/*` — existence noted; must verify they are env-gated (checked in Phase 2 audit).

## PrintEXE (Windows companion) — summary

Cross-linked detail: PrintEXE `docs/recovery/BASELINE.md`. Key confirmed findings:

- main HEAD `4503e1c`; open draft PR #5 (base `4503e1c`, head `24c0501`) — CI green (windows build+test, XAML audit).
- **Phase 5 defect live on HEAD**: `HttpShopBackend` (typed transient client) stores the account session in an instance field with no lazy restore; `LinkingService` resolves `IShopBackend` through a factory (`sp.GetService<IShopBackend>() as HttpShopBackend`) which returns a **fresh transient instance** → `EnsureAuthenticated()` throws `InvalidOperationException: Not signed in` (the 2026-12-04 crash stack: `DeviceLinkViewModel.LinkAsync` → `LinkingService.LinkAsync` → `RegisterDeviceForLinkAsync` → `SendAuthedAsync` → `EnsureAuthenticated`).
- `HttpPrintShopBackend` has the same transient-instance issue but carries a band-aid (`TryRestoreTokenFromDiskSync` — lazy per-instance DPAPI restore).
- Version: `Directory.Build.props` hardcodes `1.0.2` fallback; CI overrides via `BUILD_VERSION` from tag. Historical version-mismatch incident documented in the file itself.

## Priority issue register (extracted — full register in REMEDIATION.md)

| ID | Severity | Status at baseline |
|---|---|---|
| R-001 | P0 | Production DB outage from sqlite provider (FIXED by 89629b1 — deploy verification pending) |
| R-002 | P0 | Console APIs unauthenticated + fixed demo shop (Phase 2) |
| R-003 | P1 | `console-seed.ts` unscoped `customerAccount.deleteMany({})` (Phase 3) |
| R-004 | P0 | CI hides real-Postgres failures (`continue-on-error`) + `db push` never creates partial unique index (Phase 4) |
| R-005 | P0 | PrintEXE transient `HttpShopBackend` session state → Dec 4 crash (Phase 5) |
| R-006 | P1 | `vercel-build.sh` continues after migration failure (Phase 1) |
| R-007 | P1 | Migration chain replay-ability unproven after 2025-11-30 repair (Phase 4) |
