# Shopkeeper System Architecture

**Repository:** `Arjunyadavsoma/printshop-saas` · **HEAD at authoring:** `ee18f4e`
**Status:** AS-IS (verified by repository inspection) → TO-BE (target state per the Shopkeeper Experience 2.0 spec). Every AS-IS claim cites a file.

---

## 1. System topology (AS-IS)

```
                       ┌─────────────────────────────────────────────┐
                       │            Cloud (SaaS) — Next.js            │
                       │   src/app/**  ·  Prisma + Postgres           │
                       │   Server-authoritative single source of truth│
                       └───────────────┬─────────────────────────────┘
                                       │ HTTPS + JWT (shopkeeper) / device-token (companion)
            ┌──────────────────────────┼──────────────────────────┐
            │                          │                          │
   ┌────────┴────────┐      ┌──────────┴──────────┐    ┌──────────┴──────────┐
   │ Shopkeeper web  │      │ PrintEXE / Companion│    │ Shopkeeper Android  │
   │  dashboard      │      │  Windows .NET WPF   │    │  React Native (Expo)│
   │ src/app/shop/** │      │  desktop-app/**     │    │ mobile-apps/apps/   │
   │                 │      │                     │    │   shopkeeper/**     │
   │ - Dashboard     │      │ - Dashboard/Jobs/   │    │ - Home/Orders/Queue│
   │ - Orders/Jobs   │      │   History/Stats/    │    │ - Devices/Analytics│
   │ - Devices/Reports│     │   Settings (5 nav)  │    │ - Subscription/More│
   │ - Payments/...  │      │ - Physical printing │    │ - Monitor only     │
   └─────────────────┘      │   via SumatraPDF    │    │   (no direct print) │
                            └─────────────────────┘    └─────────────────────┘
                                     │  posts status
                                     │  heartbeat + storage telemetry
                                     │  pulls jobs/commands
                                     ▼
                          (Gen-2 transactional outbox sync —
                           per-shop monotonic rev, delta-safe)
```

**Three surfaces, one backend, strict ownership boundaries** (see `SHOPKEEPER-DATA-OWNERSHIP.md`).

### 1.1 Cloud (SaaS) — `src/app/**`
- **Framework:** Next.js (App Router) + TypeScript. Routes under `src/app/api/v1/**` (REST) and `src/app/shop/**` (shopkeeper pages), `src/app/o/[token]/**` (customer tracking).
- **Database:** Prisma ORM over Postgres. Schema `prisma/schema.prisma` (~40+ models). Adapter contract (`src/lib/repositories` / `DatabaseAdapter`) is **CRUD + count only** — no `SUM`/`GROUP BY`, so analytics aggregate in JS over paginated scans.
- **Auth:** JWT (shopkeeper + admin); device tokens (v2 HMAC-SHA256 with `DEVICE_TOKEN_PEPPER`, 10-min rotation overlap). `withAuth([...roles])` + `withDeviceAuth` guards. Entitlements gate analytics/reports (`requireEntitlement`).
- **Realtime:** socket.io relay (shop-channel, JWT-authed, tenant-scoped room join) + polling fallback.
- **Sync:** Gen-2 transactional outbox (`src/lib/sync/outbox.ts`) — `appendSyncEvent` joins the caller's tx; per-shop monotonic `Shop.syncRev` via conditional UPDATE + bounded retry; `getEventsSince` returns `deltaSafe:false` when the cursor predates the retained window. Gen-1 timestamp-cursor sync (`/api/v1/sync/pull`) is **deprecated** (emits `Deprecation`+`Sunset` headers) but still live.
- **Payments:** direct UPI + counter-cash + gateway (Razorpay AES-256-GCM, PhonePe/Paytm). 4-layer webhook idempotency (DB unique + cache dedup + race-safe transition + unique-constraint catch). `Refund` model + idempotent refund service.

### 1.2 Shopkeeper web dashboard — `src/app/shop/**`
- Shell: `src/components/clear/shop-shell.tsx` (desktop sidebar 248/76 px + mobile 5-tab bottom nav). Steel-blue `#334E68` + violet `#5B4BC4` tokens.
- Realtime hook: `src/lib/hooks/use-shop-realtime.ts`.
- Pages: dashboard, orders (+[id]), print-jobs, payments, reports, devices, billing, settings, shop-profile, staff (informational), services, payment-verification, walk-in, qr-poster, customers.
- **Legacy parallel portal:** `src/app/console/**` duplicates shopkeeper functionality (C12 — consolidate to `/shop`).

### 1.3 PrintEXE / Printelyx.Companion — `desktop-app/**`
- **Stack:** .NET WPF, MVVM (CommunityToolkit.Mvvm), SumatraPDF for physical printing, DPAPI token storage, `HttpListener` mini-server (:8751).
- **Reliability posture:** atomic claim → SHA-256 verify → local-store → print → report; crash-safe `pendingReport.json` outbox (replays status report only, **never reprints**); serial `_jobGate`; fault-tolerated (every call returns a failure value, never throws).
- **Gap vs console spec:** 5 of 9 nav items; no `needs_review` reporting; no diagnostics view; no token rotation; JSON-file local state (no SQLite).
- **PC-first delivery:** job PDFs kept locally under `%APPDATA%\Printelyx\storage`, printed from the local copy, oldest-printed-first eviction, unprinted never evicted.

### 1.4 Shopkeeper Android app — `mobile-apps/apps/shopkeeper/**`
- **Stack:** React Native 0.76.9 / Expo SDK 52 / TypeScript. Shared `@printelyx/core` (`mobile-apps/packages/core`): API client (envelope + 401 single-flight refresh), `expo-secure-store` auth, types mirroring backend, design tokens, INR formatting, data hooks.
- **Realtime:** polling only (30/15/10/15/8 s). `SOCKET_URL` defined but unused. Push notifications **not implemented** (M1).
- **Discipline:** correctly does NOT promise direct physical printing — delegates to the Windows companion.

---

## 2. Data flow — a single order's lifecycle (AS-IS)

```
Customer places order (web /o or walk-in)
  → Order created: awaiting_payment
  → Customer pays (UPI QR / counter-cash / gateway)
    → payment_submitted → paid (shopkeeper verifies UTR / webhook verifies gateway)
  → PrintJob created: queued (idempotencyKey, version, priority, position)
  → SyncEvent(order.updated, job.updated) appended in-tx → Shop.syncRev++
  → Companion polls GET /agents/jobs/pending → receives queued job + presigned URL
  → Companion atomic-claims: POST /jobs/{id}/status status=printing (conditional UPDATE, skipped→back-off)
    → download → SHA-256 verify → store locally → SumatraPDF print
    → POST /jobs/{id}/status status=completed|failed   (NEEDS: needs_review on uncertain — D1 gap)
  → Order advances: queued → printing → partially_printed → ready → collected (→ paid_on_pickup)
  → Shopkeeper resolves needs_review via POST /shops/me/jobs/{id}/resolve (never auto-retry)
  → If refunded: refund route (idempotent, un-refunded-balance check) → status=refunded
```

**Uncertain-outcome contract (backend, strong):** `PrintJob.status` includes `needs_review`; the job-status route accepts it from `printing` (claimed-but-uncertain) or `queued`; file status is deliberately NOT changed; operator resolves with `{outcome:'completed'|'failed', note?}`; actor+timestamp audit-logged; **never silently retried**. The desktop client must learn to report this state (D1).

---

## 3. Target architecture (TO-BE, per spec)

### 3.1 Web dashboard — high-information console
- **Dashboard:** 12 KPI cards (today's orders, pending, in-progress, completed, cancelled, today's revenue, monthly revenue, AOV, outstanding payments, pages printed, active printers, printer errors), each with period-over-period comparison + click-through. All derived from authoritative backend records (extend the analytics API response — all values are derivable from existing data).
- **Operational overview:** consolidated live-ops section (incoming / awaiting-acceptance / awaiting-printing / currently-printing / awaiting-pickup / completed / failed / needs-attention) with quick actions that respect authorization.
- **Analytics:** date filters (today/yesterday/7d/30d/this-month/prev-month/custom); gross vs collected vs outstanding vs refunds vs net distinction (consume the existing `/reports/daily` API — C5); B&W-vs-colour revenue; printing volume; busy hours; repeat customers; payment-method distribution. Consistent shop-timezone boundaries everywhere (C8).
- **Orders:** server-backed pagination (C6); activity timeline (C3); refund/cancel actions (C4); print-type filter; document privacy for staff (depends on B3).
- **Printers:** per-printer detail (model/connection/assigned-device/heartbeat/current-job/jobs-completed/errors/last-error); operational states (online/offline/printing/idle/error/needs-attention/unknown). **Paper/ink levels only if printers report them** (B2 — never fabricate).
- **Alerts:** unified `/shop/notifications` panel (C10) with structured what/when/impact/action/resolved metadata; de-duplicated, non-noisy.
- **Reports:** daily/monthly sales, order, printing volume, customer activity, payment, printer utilization, failed-job, subscription usage; CSV export permission-checked and generated from authoritative backend data (move CSV server-side for large shops).
- **Consolidation:** retire `/console` (C12) — one shopkeeper portal.

### 3.2 PrintEXE — operations console (needs Windows CI)
- **Navigation:** Overview / Live Queue / All Jobs / Printers / Customers / History / Analytics / Diagnostics / Settings (no empty stubs).
- **Live Queue:** per-job board with order#/customer/file/pages/copies/type/color/printer/status/received/progress; actions preview/start/pause/cancel/details/diagnostics; status distinctions waiting/claimed/printing/spooler-accepted/completed/failed/**outcome-uncertain**/**needs-review**.
- **Printers:** per-printer control center (model/driver/port/connection/default-state/current-job/last-success/recent-errors) + test-page/diagnostics/queue-inspection/refresh/config; **never change the OS default printer** (preserve).
- **Diagnostics:** cloud connectivity, device auth, token validity, last heartbeat, queue health, printer connectivity, disk storage, local cache, last sync, app version, OS info, recent errors; **diagnostic report export with redaction** (extend `Log.Sanitize`).
- **Reliability (strengthen, preserve invariants):**
  - Report `needs_review` on timeout-killed & crash-leftover claims (D1) — **keep the no-auto-reprint invariant**.
  - Token rotation (use the existing `/companion/token/rotate`) + revocation self-discovery (poll `agents/me` `isEnabled`; stop cloud activity on disable) (D2).
  - Local SQLite durable queue with `ON CONFLICT DO NOTHING` dedup (D3).
  - 3-attempt bounded **status-report** retry, distinct from any print retry (D4 — print retry stays manual-only).
  - Lease renewal (D3).

### 3.3 Android — mobile operations companion (needs Android CI)
- **Home:** today's orders/revenue, pending, active jobs, printer status, critical alerts, recent activity.
- **Notifications:** real push infrastructure (M1) — `expo-notifications` + backend push-token registration + a functioning delivery path (socket.io → push, or server-side push fan-out). Secure, not stubbed.
- **Operations:** connected desktop device, online/offline state, printer health, current queue, recent job errors. **No direct physical printing** (preserve).
- **State handling:** proactive offline banner (`NetInfo`) + stale-cache display + skeleton loaders (M7); upsell-on-403 instead of dead-end `ErrorView` (M4).
- **Fixes:** orders pagination (M2), secure file download (M3), reports date picker (M5), shop-profile toggles (M6).

### 3.4 Backend — close the gaps
- Port the fixed analytics computation into `companion/shop-snapshot` (B1) so devices stop seeing capped revenue.
- DB-level aggregation (B4) — materialized view or adapter `SUM`/`GROUP BY` extension for scale.
- Staff/Role/Permission model + `/api/v1/shops/me/staff` API (B3).
- Supply-level model **only if printers report supplies** (B2) — otherwise the UI must say "not reported."
- Retire Gen-1 sync after PrintEXE ships snapshot-only (B7).
- Build Windows desktop integration tests (B8) and Android emulator/instrumentation tests (B9).

---

## 4. Cross-cutting invariants (non-negotiable)

1. **Server-authoritative.** The cloud owns authoritative order/payment/job lifecycle state; desktop local data is provisional until synced.
2. **Never auto-reprint an uncertain physical outcome.** Network requests can be retried when idempotent; physical printing requires separate outcome reconciliation (`needs_review` → operator resolution, never auto-retry).
3. **Never fabricate metrics.** Every displayed number derives from persisted records; unavailable signals show "—" or "not reported," never a guess.
4. **Money is integer paise, end-to-end.** Never float math. Gross ≠ collected ≠ outstanding ≠ refunds ≠ net — keep them distinct.
5. **Tenant isolation.** Every shop-scoped query is shopId-filtered; device tokens are tenant-scoped; realtime rooms are server-derived.
6. **Idempotency everywhere it matters.** Job creation (`idempotencyKey`), webhook dedup (`PaymentEvent @@unique`), job-status cache dedup, atomic claim (conditional UPDATE), refund (un-refunded-balance check).
7. **Backward-compatible contract changes.** If API contracts change, update all clients together; the companion contract is Zod-schema-backed with drift tests in both repos.
8. **Preserve working functionality.** The §3 preserve lists in `SHOPKEEPER-EXPERIENCE-AUDIT.md` are off-limits to regression.

---

## 5. CI topology (AS-IS → TO-BE)

| Workflow | AS-IS | TO-BE |
|---|---|---|
| `ci.yml` (web) | tsc + ESLint + Vitest (real-Postgres tier, REQUIRED) + payment-concurrency + migration deploy | + Playwright in-band (currently in `site-audit.yml`) |
| `site-audit.yml` | Playwright + axe + Lighthouse + UTR journey | keep; raise Lighthouse budget above 0.53 |
| `build-desktop.yml` | Ubuntu compile + Windows exe + Release (no tests) | + Windows integration test: pair → heartbeat → claim → print(mock) → status, against a test backend (B8) |
| `mobile-ci.yml` | typecheck only | + unit tests for `@printelyx/core` + Android emulator smoke (B9) |
| `shopkeeper-build.yml` / `consumer-build.yml` | build + APK + Release (no tests) | + `./gradlew test` + instrumentation smoke (B9) |
| `cleanup-cron.yml` | CRON_SECRET 5-min scheduler | keep |
| `migration-integrity.yml` | fresh-install + idempotency + edited-migration tolerance | keep |

---

## 6. References
- `SHOPKEEPER-EXPERIENCE-AUDIT.md` — full feature inventory + defect table + preserve list.
- `SHOPKEEPER-DATA-OWNERSHIP.md` — cloud/desktop/mobile ownership boundaries.
- `docs/integration/COMPANION_V1_CONTRACT.md` (v1.3) — companion API SSOT.
- `docs/architecture/audit/SYSTEM_ARCHITECTURE_AS_IS.md`, `…/FINANCIAL_REPORTING_AUDIT.md`, `…/PRINTEXE_CONTRACT_AUDIT.md`, `…/TEST_COVERAGE_AUDIT.md` — prior evidence-based audits.
- `prisma/schema.prisma` — data model.
