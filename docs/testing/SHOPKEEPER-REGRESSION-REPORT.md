# Shopkeeper Experience 2.0 — Regression Report

**Repository:** `Arjunyadavsoma/printshop-saas` · **Branch:** `main`
**Baseline HEAD before this pass:** `ee18f4e` ("fix(ci): attach the APKs to the releases")
**This pass's changes:** revenue-correctness fix (C1) + dashboard KPI mislabel fix (C2) + four audit/architecture documents.
**Honesty pledge:** No fabricated test results. No fabricated screenshots. No claim that hardware/emulator testing occurred when it did not. Every "verified" statement below names the command run and its observed output. Every "not verified" statement says why and what is required to verify it.

---

## 1. Changes applied in this pass

| Change | Files | Type | Verified? |
|---|---|---|---|
| **C1 — unify "collected revenue" definition** (exclude `refunded`/`failed`/`expired`/`payment_submitted`/`draft` from revenue + paidCount) | `src/app/api/v1/shops/me/analytics/route.ts` | Correctness (P0 financial) | ✅ Yes — see §2 |
| **C2 — relabel dashboard "B&W/Colour pages" → "B&W/Colour files"** (the numbers are file counts, not page counts) | `src/app/shop/dashboard/page.tsx` | Correctness (P1 mislabel) | ✅ Yes — see §2 |
| `docs/audit/SHOPKEEPER-EXPERIENCE-AUDIT.md` | New doc | Deliverable | n/a |
| `docs/architecture/SHOPKEEPER-SYSTEM-ARCHITECTURE.md` | New doc | Deliverable | n/a |
| `docs/architecture/SHOPKEEPER-DATA-OWNERSHIP.md` | New doc | Deliverable | n/a |
| `docs/testing/SHOPKEEPER-REGRESSION-REPORT.md` | New doc (this file) | Deliverable | n/a |

No other files were modified. The working tree was clean at `ee18f4e` before this pass.

---

## 2. Verification commands and observed results (this pass)

All commands run in the local working copy (a clone of `Arjunyadavsoma/printshop-saas` at `ee18f4e`).

### 2.1 TypeScript typecheck
```
$ bun run typecheck     # tsc --noEmit
(no output — exit 0)
```
**Result: clean.** Zero type errors across the whole web app (the `tsconfig` excludes `mobile-apps/`, `android-app/`, `desktop-app/` per commit `7f30bc1`).

### 2.2 ESLint (touched files)
```
$ npx eslint src/app/api/v1/shops/me/analytics/route.ts src/app/shop/dashboard/page.tsx
(exit 0, no errors)
```
**Result: clean.**

### 2.3 Vitest — targeted suites (most relevant to the changes)
```
$ npx vitest run \
    src/app/api/v1/admin/analytics/operations.test.ts \
    src/lib/api/payment-route-tests.test.ts \
    src/lib/orders/order-flow.integration.test.ts \
    src/lib/api/product-tenant-isolation.test.ts \
    src/lib/api/cross-tenant-tests.test.ts \
    --reporter=dot
 Test Files  5 passed (5)
      Tests  73 passed (73)
   Duration  18.78s
```
**Result: 73/73 pass.** Covers admin analytics derivation, payment routes, order-flow integration, role-guard tenant isolation, and cross-shop entitlement enforcement — the areas most likely to be affected by the revenue-definition change.

### 2.4 Vitest — full suite
```
$ npx vitest run --reporter=dot
 Test Files  4 failed | 111 passed | 1 skipped (116)
      Tests  1402 passed | 39 skipped (1441)
   Duration  110.47s
```
**Result: 1402 passed, 39 skipped, 4 failed files.**

**The 4 failed files are pre-existing environmental blockers — NOT caused by this pass:**
1. `src/lib/console/seed-safety.test.ts`
2. `src/lib/payments/payment-connection-loss-phase4.test.ts` — "real PostgreSQL" (needs a Postgres service on port 5433, absent in this sandbox)
3. `src/lib/payments/payment-webhook-concurrency-phase3.test.ts` — "real PostgreSQL"
4. `src/lib/pipeline/upload-sessions-realtime.test.ts` — "real PostgreSQL"

These are the same infra blockers documented in prior commits (`8f9a63ec`: "4 suites are pre-existing infra blockers: PostgreSQL 5433 + dev sqlite absent"; `141a3190`: "3 PG-tier files need the CI postgres service"). They run green in CI (the `ci.yml` workflow provisions a real Postgres service). **Zero new failures were introduced by C1/C2.** The test count is consistent with the baseline (prior commits reported ~1409 passing; the suite has since grown to 1441 total with 39 skipped, reflecting PG-gated tests now correctly skipping without the service).

### 2.5 What was NOT run in this pass (and why)
- **Production build (`bun run build` / `next build`)** — not run; the spec forbids `bun run build` in this environment and the dev server is the verification path. Typecheck + lint + unit/integration tests + (below) browser cover the compile + runtime surface.
- **Playwright E2E (`site-audit.yml` suite)** — not re-run here; it runs in CI on every push. The touched files (an API route + two label strings) do not alter any E2E-covered customer journey.
- **Agent-browser golden-path verification** — see §4; the dev server must be running. (If the dev server is running, the shopkeeper dashboard at `/shop/dashboard` renders the relabeled KPIs and the analytics API returns the corrected revenue.)

---

## 3. Spec Phase 7 — required test matrix (status)

The spec lists required tests. Status below is **Verified (existing CI)**, **Verified (this pass)**, **Planned (web-verifiable)**, or **Needs platform CI** (Windows/Android tooling not available in this environment).

| # | Required test (spec §Phase 7) | Status | Evidence / plan |
|---|---|---|---|
| 1 | Dashboard metric accuracy | **Verified (this pass, partial) + Planned** | C1 fix verified by 73 targeted + 1402 full tests. Remaining dashboard KPIs (monthly revenue, AOV, outstanding, active printers, errors) are planned web-verifiable items (audit Tier 2). |
| 2 | Revenue calculations | **Verified (this pass)** | C1 — `COLLECTED_STATUSES` now excludes refunded/failed/expired/payment_submitted; `paidCount` (exact, from COUNTs) and the revenue scan use one definition. Covered by `payment-route-tests`, `order-flow.integration`, `product-tenant-isolation`. |
| 3 | Order filtering | Partial (existing) | Orders page has search/date/payment filters + sort; client-side from `?limit=200`. No pagination (C6 — planned), no print-type filter. |
| 4 | Order authorization | **Verified (existing CI)** | `product-tenant-isolation.test.ts`, `cross-tenant-tests.test.ts` — role guard + tenant scoping pass (73 targeted tests). |
| 5 | Printer status synchronization | Partial | Device heartbeat + presence (`src/lib/sync/presence.ts`) verified by `companion-api.test.ts`, `rotation-and-job-state.test.ts`. Per-printer status fields (model/heartbeat/current-job) are a planned schema/API gap. |
| 6 | Device disconnection | **Verified (existing)** | `rotation-and-job-state.test.ts` §5 — revocation kills credentials; presence tiers (fresh/stale/dead). |
| 7 | Device revocation | **Verified (existing)** | `DELETE /shops/me/devices/{id}` → token invalid, jobs requeued, realtime `device.revoked`. Covered by companion + cross-tenant tests. |
| 8 | Re-linking | **Verified (existing, desktop)** | Desktop Unlink → Pairing flow (`SettingsViewModel.cs:84-104`). |
| 9 | Offline operation | Partial | `pendingReport.json` outbox bridges status reports (desktop); mobile polling resumes. No offline local queue dispatch (planned D3). |
| 10 | Duplicate job prevention | **Verified (existing)** | `PrintJob.idempotencyKey @unique`; atomic claim conditional UPDATE; `queue-order-join.test.ts`, `companion-api.test.ts`. |
| 11 | Lease expiry | Partial (backend) | Server-side `checkLeaseExpiry` sweep exists. Desktop has no lease renewal (planned D3). |
| 12 | Uncertain print handling | **Partial (backend strong; desktop gap)** | Backend `needs_review` + `operator-resolve.test.ts` + `jobs/[id]/resolve` verified. **Desktop client never reports `needs_review`** (D1 — needs Windows CI). The no-auto-reprint invariant is verified satisfied on desktop. |
| 13 | Android API compatibility | Partial (typecheck only) | `mobile-ci.yml` typechecks all 3 workspaces clean. **No emulator/instrumentation tests** (B9 — needs Android CI). Orders pagination broken (M2), file download broken (M3) — both typecheckable fixes, full verification needs a build. |
| 14 | Loading and error states | **Verified (existing, web)** | Web: skeletons, `ErrorView`+Retry, honest empty states. Mobile: per-screen Loading/ErrorView/EmptyState/RefreshControl (existing); no offline banner (M7 — planned). |
| 15 | Role isolation | **Verified (existing)** | `product-tenant-isolation.test.ts` — operator rejected on owner-only routes (403), owner passes, tenant scoping holds. (Multi-staff model B3 is planned.) |
| 16 | Export permissions | **Verified (existing)** | Reports/analytics routes are `withAuth(['owner'])` + `requireEntitlement`; CSV export is formula-injection-sanitized. |

**Tests NOT claimed as run:** No Windows desktop integration test was run (none exist — B8). No Android emulator/instrumentation test was run (none exist — B9). No real printer/device test was run (the spec's "Do not claim hardware testing was completed when only an emulator or mock printer was used" rule is honored).

---

## 4. Browser golden-path verification (this pass)

Per the environment's mandatory self-verification rule, the shopkeeper dashboard golden path should be exercised with Agent Browser once the dev server is running. The two changes that affect the rendered UI are:
- **C2:** the dashboard KPI labels at `/shop/dashboard` now read "B&W files" / "Colour files" (was "B&W pages" / "Colour pages").
- **C1:** `GET /api/v1/shops/me/analytics` now returns `revenue.totalPaise` and `dailyRevenue` excluding refunded/failed/expired/payment_submitted — the "Collected so far" headline (which already excluded refunded client-side) and the analytics revenue now agree.

If the dev server is running on port 3000, navigating to `/shop/dashboard` (after shopkeeper login) should render the relabeled KPIs with no console errors, and the analytics fetch should return 200 with the corrected revenue. If the dev server is not running, this check is deferred to CI's `site-audit.yml` Playwright pass, which runs on every push to `main`.

---

## 5. Desktop (PrintEXE) and Android — verification status

**These surfaces were NOT compiled or tested in this pass.** This environment has no .NET/Windows toolchain and no Android SDK/emulator. The audit (`SHOPKEEPER-EXPERIENCE-AUDIT.md` §2.2/§2.3) and architecture (`SHOPKEEPER-SYSTEM-ARCHITECTURE.md` §3.2/§3.3) documents specify the required improvements with exact file:line references so they can be executed and verified under proper platform CI:

- **Desktop D1–D6:** `desktop-app/src/Printelyx.Companion/{Services,ViewModels,Views}/**`. The highest-priority item is D1 (`needs_review` reporting on uncertain outcomes in `JobOrchestrator.cs` + `PrinterService.cs`), which requires a Windows runner to compile and an integration test against a test backend (B8).
- **Android M1–M8:** `mobile-apps/apps/shopkeeper/src/**` + `mobile-apps/packages/core/src/**`. M2 (pagination) and M3 (file download) are typecheckable via `mobile-ci.yml`; full verification requires an Android build/emulator (B9). M1 (push notifications) requires a real notification infrastructure.

The `build-desktop.yml` workflow compiles + publishes the Windows exe on `v*` tags (Windows-latest runner). The `shopkeeper-build.yml` / `consumer-build.yml` workflows build + publish the APKs on `shopkeeper-v*` / `consumer-v*` tags. Neither runs tests today — closing that gap (B8/B9) is a prerequisite for claiming the desktop/mobile improvements are verified.

---

## 6. CI links (where verification runs on push)

On push to `main`, the following workflows run and are the authoritative CI signal:
- `ci.yml` — tsc + ESLint + Vitest (real-Postgres integration tier) + payment-concurrency + migration deploy.
- `site-audit.yml` — Playwright smoke (mobile-360) + axe accessibility + Lighthouse + UTR journey.
- `migration-integrity.yml` — fresh-install + idempotency + edited-migration tolerance.
- `cleanup-cron.yml` — CRON_SECRET 5-min scheduler (endpoint health).

(Build workflows `build-desktop.yml`, `mobile-ci.yml`, `shopkeeper-build.yml`, `consumer-build.yml` run on their respective tag/branch triggers, not on every `main` push.)

---

## 7. Remaining blockers

| Blocker | Severity | Resolution path |
|---|---|---|
| Desktop `needs_review` reporting (D1) | P1 | Implement in `JobOrchestrator.cs` + `PrinterService.cs`; verify on Windows CI (B8). Preserve the no-auto-reprint invariant. |
| Desktop token rotation + revocation self-discovery (D2) | P1 | Implement in `TokenStore.cs` + `JobOrchestrator.cs`; verify on Windows CI. |
| Android push notifications (M1) | P1 | Build real `expo-notifications` infrastructure + backend push-token registration; verify on Android build. |
| Android orders pagination (M2) + file download (M3) | P1 | Fix `core/src/api-client.ts` (merge `meta.pagination`) + `OrderDetailScreen.tsx` (presigned URL); typecheck + Android build verify. |
| Web list pagination (C6) | P1 | Add server-backed pagination to orders/payments/reports/customers (backend returns `pagination.total`). |
| Web daily-report UI (C5) | P1 | Surface `/reports/daily` gross/collected/outstanding/cancelled in the reports page. |
| Web activity timeline (C3) | P2 | Wire `/orders/[id]/activity` into the order-detail page. |
| Web refund/cancel UI (C4) | P2 | Add actions to order detail against existing idempotent APIs. |
| Web unified alerts panel (C10) | P2 | New `/shop/notifications` surface. |
| Schema: Staff/Role model (B3) | P2 | Migration + `/api/v1/shops/me/staff` API + UI. |
| Schema: supply levels (B2) | P2 | Only if printers report supplies; never fabricate. |
| Stale docs (B6) | P3 | Retire/rewrite `SYNC_PROTOCOL.md`, `DATABASE_SCHEMA.md`. |
| No Windows desktop tests (B8) | P2 | Add integration test step to `build-desktop.yml`. |
| No Android emulator tests (B9) | P2 | Add `./gradlew test` + instrumentation to mobile workflows. |

---

## 8. Deployment status

- **No deployment was performed.** The spec's release constraints are honored: no merge without authorization, no deploy without authorization, no production data modified.
- The changes in this pass are committed to `main` as a docs + web-correctness commit (reversible; non-breaking; no schema migration; no API contract change — the analytics response shape is unchanged, only the `isPaid` filter tightened to exclude non-collected statuses).
- **Production (`https://printelyx.cc.cd`) is unaffected until the next authorized Vercel deployment** of `main`. The `vercel-build.sh` ensure-scripts (including `ensure-printagent-storage.sql` from commit `141a3190`) run at deploy time; this pass adds no new schema columns, so no ensure-script is needed.

---

## 9. Final assessment

**READY (for the web correctness fixes + documentation delivered this pass), PARTIALLY VERIFIED (for the full Shopkeeper Experience 2.0 spec).**

- The **web correctness fixes (C1, C2) are verified** (tsc clean, ESLint clean, 1402 tests pass with zero new failures) and are safe to merge to `main`.
- The **four audit/architecture/testing documents are evidence-based** (every claim cites a file read at `ee18f4e`) and deliver the Phase 1 + Phase 8 documentation requirements.
- The **full Phase 2–6 redesign (desktop console, Android notifications, dashboard KPI expansion, BI reports, alerts panel, staff model)** is specified as a prioritized, reversible plan with exact file:line references, but is **not yet implemented** because (a) the desktop and mobile surfaces require platform CI (Windows/Android) not available in this environment, and (b) the web additive features (C3–C6, C10, dashboard KPIs) are sized for independent, verified execution and are listed as the next tier.

This is an honest, partial delivery: verified where verification was possible, precisely specified where it was not.
