# Deliverable 2 — Current-System Audit

**Evidence classification:** every finding below is **VERIFIED** (read directly in source at the stated commit) unless marked **PARTIALLY VERIFIED** or **HYPOTHESIS**. No behavior is claimed merely because a route/model/component exists; call sites were traced.

---

## 1. Repository states

### 1.1 printshop-saas (SaaS — Next.js)

- **Local clone:** `/home/z/my-project`, branch `main` @ `1eaddf7` ("docs(homepage): record push result in implementation report"), working tree clean (one untracked research artifact), in sync with `origin/main`.
- **Stack (VERIFIED, `package.json`):** Next.js 16 (App Router), React 19, TypeScript 5, Prisma 6.11 + `@prisma/adapter-pg`, PostgreSQL (Supabase prod — `schema.prisma` datasource `postgresql` with an explicit warning that committing `sqlite` took down production once, commit `f963026`), Tailwind 4 + shadcn/ui, Zustand, TanStack Query, socket.io 4.8, zod 4, Clerk 7, Upstash Redis, z-ai-web-dev-sdk (dev tooling). Monorepo: `packages/{core,adapters,utils}` — the "load-bearing wall" (`docs/ARCHITECTURE.md`): business logic imports only `@platform/core/interfaces`.
- **Branches:** ~80 remote branches (feature/phase history); tags `companion-v7…v12`.
- **App surface (VERIFIED):** 158 API route files under `src/app/api`; pages: `/` (marketing homepage), `/console` (operator workspace), `/shop/*` (shopkeeper portal, 15+ pages), `/admin/*` (platform admin), `/find-a-shop`, `/s/[slug]` (shop storefront), `/o/[token]` (order tracking), `/track`, `/onboarding`, `/auth`, `/sso-callback`, legal pages.
- **Android:** `android-app/` is a **Capacitor 6 consumer companion** (camera, UPI intent, secure storage, local notifications wrapping the web consumer app) — **not** a shopkeeper app. Built by `build-android.yml` on pushes touching `android-app/**`.

### 1.2 PrintEXE (Windows companion — audited remotely at `main` @ `54b4f30`)

- **Stack (VERIFIED):** .NET 10 (`net10.0` + `net10.0-windows`), WPF + CommunityToolkit.Mvvm 8.4, Microsoft.Extensions.Hosting 10, Serilog, SocketIOClient 3.1.2, Microsoft.Data.Sqlite + SQLCipher (`bundle_e_sqlcipher 2.1.11`), `System.Security.Cryptography.ProtectedData` (DPAPI), PDFtoImage, H.NotifyIcon (tray). 6 src projects (App / Backend / Core / Infrastructure / Shared / Worker) + 3 test projects (xUnit + FluentAssertions). WiX v5 installer. Version authority `Directory.Build.props` (BUILD_VERSION from git tag, fallback hardcode 1.0.2).
- **Latest GitHub release: v1.0.1** (2026-11-30); code is v1.0.2+ with CI green since `41a11b5` — **release skew** (updater compares against `releases/latest`).
- **CI (VERIFIED):** `build-windows.yml` (build + test both TFMs + self-contained publish + startup smoke + XAML audit gate + MSI build/install-test + release on `v*` tags, publishing the byte-identical `PrintShopCompanion-portable.zip` updater asset), `msi-validation.yml` (A–J install matrix).
- **Key docs in-repo:** `HONEST-STATUS.md`, `NOT-VERIFIED.md`, `docs/recovery/REMEDIATION.md` (X-001/X-002/X-001b FIXED_AND_VERIFIED; physical-printer validation and signed artifacts pending v1.0.3), `docs/recovery/AUTHENTICATION-STATE.md` (2026-12-04 crash).

## 2. Authentication architecture (SaaS) — VERIFIED

- **`POST /api/v1/auth/login`:** zod-validated, 20/min/IP rate limit; env-var admin path (constant-time compare, admin row auto-created with random unusable password) and normal path (PBKDF2-SHA256 600k iterations). Returns `{accessToken, refreshToken, expiresIn, user}` in the body — Bearer headers, no cookies.
- **JWT:** hand-rolled HS256 (Web Crypto) in `src/lib/auth/jwt-auth.adapter.ts`; access TTL 900 s, refresh TTL 30 days with `jti`; secrets boot-fatal if missing/dev-default.
- **Refresh rotation:** `RefreshToken` table + `DbRefreshTokenStore` (atomic winner-take-all consume: `rotated|replayed|expired|unknown`) — the serverless fix for the 2026-12-01 incident (RC1) where the per-instance memory cache rejected valid rotations. Logout revokes the jti; daily cron sweeps expired rows.
- **Device auth (separate space):** 256-bit CSPRNG token; server stores `v2:` + HMAC-SHA256(`DEVICE_TOKEN_PEPPER`, token) (legacy unsalted format still honored until all rows rotate); `withDeviceAuth` resolves agent by hash, honors `prevTokenHash` for a 10-minute **read-only** rotation grace (`TOKEN_OVERLAP_READ_ONLY` for mutating paths), rejects disabled devices (`DEVICE_DISABLED`), unknown tokens → indistinguishable 401 `DEVICE_TOKEN_INVALID` (no enumeration oracle), 150 req/min per-agent rate limit, presence refresh on every call.
- **Customer auth (third space):** `CustomerAccount` table separate from `User` (same Google identity can be shopkeeper AND customer); Clerk session exchange only reads/writes its own table.
- **Clerk:** feature-flagged, additive; role never taken from Clerk; unlink keeps local account.

## 3. Device registration & pairing — VERIFIED

- **Primary path (account-authorized):** `POST /api/v1/agents/register` — account JWT (owner), shop resolved server-side from the session; optional `machineId` dedupe → 409 `DEVICE_ALREADY_LINKED`; entitlement gate (first device free, `multi_device` = pro+) with post-insert TOCTOU backstop (over-limit row disabled + audited, never silently deleted); token returned once, only hash stored.
- **No auto-minting:** login never creates devices (rule R4). PrintEXE's historical silent auto-repair (`TryAutoRepairPairingAsync`) is `[Obsolete]`, zero call sites.
- **Recovery path:** `PairingTicket` (64-hex, SHA-256 stored, 5-min TTL, atomic first-wins consume, entitlement re-checked at consume) — demoted to labeled recovery; LoginViewModel still offers it.
- **Revoke:** `DELETE /api/v1/agents/[id]` — requeues queued jobs, deletes commands, deletes agent row (hash gone ⇒ token dead), audited, Socket.IO `device.revoked`. Unlink on the client is **server-first**.
- **Rotation:** `POST /companion/token/rotate` — optimistic-locked swap + 10-min overlap; also exposed from the dashboard per-device.

## 4. Sync architecture — VERIFIED (two generations, both live)

- **Gen-1 timestamp cursor:** `sync/pull` (ISO cursor over Order/PrintFile/PrintJob/Shop/PrintAgent/Customer by `updatedAt`), `sync/push` (Customer-only bidirectional; everything else server-authoritative; last-write-wins with baseRevision conflict returns), `sync/status`; `DeviceSyncState (shopId, deviceId, cursor, lastSyncAt, lastPushAt)`.
- **Gen-2 transactional outbox:** `SyncEvent (shopId, rev, kind, entityId, payload)` + `Shop.syncRev` monotonic counter; `appendSyncEvent` joins the ambient transaction (outbox invariant); optimistic rev allocation with per-shop in-process mutex + backlog-jump repair; retention 7 days (never deleting the newest event per shop). `GET /companion/shop-snapshot?cursor=R` serves delta or full snapshot with explicit delta-safety rules (future-cursor / pruned / gap → full). Heartbeat returns `syncHint {cursor, dirty}`.
- **Debt:** two cursor systems coexist; a device tracks both. Consolidation proposed in Deliverable 4.

## 5. Presence & heartbeat — VERIFIED

- Client heartbeats every 15 s (`appsettings.json`); server recommends 30 s (`HEARTBEAT_INTERVAL_SECONDS`); `withDeviceAuth` refreshes presence on every call; `reconcileStaleDevices` flips `isOnline=false` after 90 s (startup + daily cron — between sweeps the flag can be stale); read-side honest tiers: fresh <45 s / stale <5 min / offline (server clock). **Threshold drift documented** (15/30/45/90 s in different files) — normalize (Deliverable 4 §5).

## 6. Realtime (Socket.IO) — VERIFIED

- Standalone mini-service (`mini-services/realtime-service`): Socket.IO on :3003 (browser dashboards + agents; room auth `shop:<id>` via access JWT or 15-min agent JWT from `POST /agents/token`; order rooms via 128-bit order tokens; server-side revocation list kicks revoked agents) + HTTP emit relay on :3004 (`x-emit-secret`, 64 KB cap, `shop:*`/`order:*` channels only).
- **Deployment split-brain:** `vercel.json` sets `REALTIME_PROVIDER=memory` (per-instance; no cross-process fan-out on production Vercel — devices rely on REST polling: jobs every 2 s, commands every 3 s); `render.yaml` points the emit URL at `127.0.0.1:3004` across separate services (dead loopback). The reference agent (`mini-services/print-agent`) and PrintEXE are hybrid: Socket.IO push + REST poll fallback, exponential/quadratic-jitter backoff, Windows resume handling.

## 7. Agent job execution — VERIFIED

Lease-based claiming on `PrintJob` (status queued→dispatched→printing→completed|failed|needs_review|uncertain; `version` optimistic concurrency; `claimedByAgentId`, `claimLeaseExpiresAt` 60 s renewed at 15 s; `idempotencyKey` unique). Dispatcher gate requires an online enabled PC agent with a `WINDOWS_QUEUE` PrinterPath. Claim (`/claim`, atomic conditional update), release (status+version+agent guards), status reporting (attempt-key idempotency, crash-recovery by same device distinguished from lost race), durable delivery receipts (`/received`, checksum audit), mobile pullback via `pullback_job` DeviceCommand. Lease expiry → `uncertain`, **never auto-retried** (physical-print safety). `recoverStaleJobsOnStartup` flips `printing` >5 min to `needs_review`.

## 8. Payments (one-shot) — VERIFIED

- Five adapters behind `PaymentAdapter` (`createPaymentIntent`, `verifyPayment`, `handleWebhook`, `refund` — **no subscription methods**): PhonePe v1/v2, Paytm, Razorpay, UPI deep-link (zero-onboarding, manual verification), ToroPay (external UPI payment-link platform; platform-global env credentials — tenancy inconsistency; not activatable via the shopkeeper UI schema).
- **Hardened core:** raw-body-signature verification (timing-safe), `PaymentEvent @@unique(provider,eventId)` idempotency inside the transition transaction, amount+tenant checks, `WebhookInbox` for callbacks beating checkout persistence (404-retry strategy), stale-attempt reconciliation cron (*/10 via GitHub Actions), refunds with `Refund @@unique(provider,providerRefundId)`, Gmail evidence reconciliation (AEM-encrypted refresh tokens), payment state machine (`src/lib/payments/payment-state-machine.ts`).
- **Zero platform revenue model:** admin analytics hardcodes `platformRevenuePaise: 0`; money flows shopkeeper-direct.

## 9. Subscription reality — VERIFIED (the gap this initiative fills)

- `Subscription` Prisma model: **orphaned** (zero call sites repo-wide).
- Live state: `Shop.subscriptionTier` ('free'|'starter'|'pro'|'enterprise') + `subscriptionExpiresAt`; `entitlements.ts` maps tiers → features (`analytics`, `reports`, `multi_device`, `delivery_tracking`, `advanced_pricing`), fail-closed, with 7-day grace; enforced at exactly 4 chokepoints (shops/me/analytics, shops/me/reports/daily, companion/shop-snapshot analytics gate, device-count at register/pair).
- `/shop/billing`: read-only (tier, expiry, "Monthly fee — Not published", honest empty invoice list). `/admin/shops` shows tier read-only; **all 6 admin routes are GET-only**; no route accepts tier mutations; `PATCH /shops/me` and console settings whitelists exclude it.
- `register` plants `subscriptionExpiresAt = now+30d` with tier 'free' (inert marker — latent trap if free-tier semantics change).
- No recurring rails, no invoices, no coupons, no proration, no dunning, no checkout for plans.

## 10. Admin & console — VERIFIED

- Admin: 3-layer auth (route `withAuth(['admin'])` + login obscurity gate + env-credential bootstrap); read-only analytics (platform totals, shop breakdown, service health, operations counters), orders, shops, audit. Client-side gate in `src/app/admin/layout.tsx`.
- Console (`/console`): single-page workspace, 12 views, `withConsoleAuth` (JWT → user → shop scope required → role tier staff<operator<owner; per-user rate limits 240/60 per min; previously unauthenticated fixed-demo-shop — remediated Phase 2 P0). 14 route files: bootstrap, orders+actions (server-side state machine), queue, jobs (retry/hold/release/cancel — `outcome_unknown` retry refused), devices (rename/enable/disable + 4-command allowlist), commands history, printers, pricing (owner-gated transactional full-replace), reports (IST daily), audit, notifications, account, customers, settings.

## 11. Shopkeeper dashboard — VERIFIED

15+ pages under `/shop/*` (dashboard, orders, print-jobs, payments, devices [full companion lifecycle UI incl. pairing QR, commands, rotate, revoke], customers, services, staff, walk-in, qr-poster, setup, billing, reports, settings, auth). Mobile 5-tab bottom nav. Backed by `/api/v1/shops/me/*` (profile, analytics, reports, orders+actions, files, devices, payment-credentials, gmail, agents, jobs/resolve, deliveries).

## 12. CI/CD, tests, ops — VERIFIED

- printshop-saas CI: `ci.yml` (Postgres 16 service; route-conflict script; tsc; eslint; `prisma migrate deploy` on the real chain; 3 dedicated tier DBs; default vitest; real-Postgres tier required; payment-concurrency flake check ×3) — **healthy**. `cleanup-cron.yml` (*/5 + */10 external scheduler). **DEAD:** `site-audit.yml`, `migration-integrity.yml`, `build-android.yml` — `branches: ain]` / `branches: ain, fix/site-audit]` corruption (opening bracket lost) committed in HEAD; they never fire on main.
- Tests: 106 vitest files in src/ + 8 in packages/ (payments 12, pricing 12, api 12, queue 9, companion 8, security 6...); Playwright (mobile 360/390/412, workers:1, hermetic); load-test; Lighthouse budgets.
- Crons: reconcile-payments, cleanup (FileCleanupTask + queue reconcile + stale devices), cleanup-uploads; all Bearer `CRON_SECRET`, query-param fallback removed.
- Rate limiting: fixed-window over CacheAdapter (Upstash or memory; fail-open), trusted-proxy-aware IP; per-scope wrappers.
- PrintEXE CI: windows-build (build/test/publish/startup-smoke/XAML-audit/MSI/release), msi-validation matrix — green at HEAD.

## 13. Historical production defects — Phase 0 verification results

| Reported symptom | Status at audited HEAD | Evidence |
|---|---|---|
| Heartbeat 401 `DEVICE_TOKEN_INVALID: Unknown device token` | **Root-caused & fixed (server RC1 + client RC3).** RC1: per-instance refresh-rotation cache on Vercel → `RefreshToken` DB store (commit `56fdd95`). RC2 (token-hash mismatch — row deleted / pepper rotated / grace expired): client now handles cleanly (circuit breaker, DeviceRejected state) — inherently unfixable server-side beyond stable codes + audit logging (shipped). RC3: single-flight refresh + confirmed-401 revocation (PrintEXE `e4c3456`, `aa661181`) | `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`; both repos |
| Device registration 400 after account auth success | **PARTIALLY ADDRESSED.** The 2026-12-04 X-001 crash on the register path is FIXED_AND_VERIFIED; deviceName cap mismatch fixed (255→120). **Residual risk:** register body serializes literal `null`s (`printerName: null`) against zod optional-but-not-nullable semantics (the documented class that once broke job-status reporting); CI fake tolerates nulls so tests stay green. Fix: use the null-omitting `JsonWrite` serializer (exists, unused on this path). Needs live-SaaS verification. | PrintEXE `HttpShopBackend.cs` 361–475; `PHASE3_CONTRACT_MATRIX.md` |
| Sync status 401 / diagnostics auth=null | **Fixed.** 401s were RC1/RC2 fallout. Diagnostics: service was never DI-registered (dead surface) — registered in v1.0.2; snapshot now carries pairing state, heartbeat result, sync error category; `BackendAuthenticated` remains device-credential-scoped by design (account login is surfaced via `PairingState`) | PrintEXE `a01d395`, `e47b843` |
| Auto-registration attempts after unlink | **Fixed/retired.** `TryAutoRepairPairingAsync` `[Obsolete]`, zero call sites; explicit-only LinkingService; DeviceLinkState gating | PrintEXE `6fd6cc1e` |
| `DeviceTokenStore.SaveAsync` FileNotFoundException on `device-token.dat.tmp` | **Fixed.** Per-PID tmp staging + 5× retry + round-trip verify + `.bak` restore (v0.7.16/17). Residual: bundle-store writer still uses a shared `.tmp` name (single-process safe; would collide if App+Worker shared a profile) | PrintEXE `HttpPrintShopBackend.cs` 1026–1105 |
| JobProcessor/PrinterSyncService/SyncEngine started while unlinked | **Fixed.** Startup gates cloud connection on `DeviceLinkPhase.Linked`; PrinterSyncService checks `IsAuthenticated`; SyncEngine has device-token mode (`companion/shop-snapshot`) for paired-but-signed-out PCs | PrintEXE `App.xaml.cs` ~515–530 |
| `/api/v1/shops/me/analytics` 403 | **Explained — working as designed.** The route is entitlement-gated (`requireEntitlement('analytics')`); free tier → 403. Not a defect; the UX surfaced it as an error rather than a plan upsell — addressed in Deliverable 6 | SaaS `entitlements.ts`; route |
| `/api/v1/agents/register` 401 then 400 | 401 = RC1 session death (fixed); 400 = null-serialization risk (see above) | — |
| Installed 0.0.351.0 vs release endpoint 1.0.1 | **Defect class fixed; specific instance HYPOTHESIS.** Version authority is now git-tag-driven (`BUILD_VERSION`); the `0.0.351` literal exists nowhere — most plausibly a pre-fix untagged build. Current skew: code v1.0.2+ vs latest release v1.0.1 (v1.0.3 pending owner approval) — updater sees "up-to-date" on 1.0.2 installs | `Directory.Build.props`; `docs/UPDATE_SYSTEM.md` |

## 14. New defects found during this audit (not in the historical list)

1. **CI branch-filter corruption** (§12) — three workflows dead on main.
2. **PrintEXE credential-file dual-format collision risk (HIGH, needs runtime verify):** with production defaults, `DeviceTokenStore` (JSON bundle) and `HttpPrintShopBackend` (raw token string) both read/write `%AppData%\PrintEXE\device-token.dat`. Last-writer = JSON bundle; `RestoreAsync` would UTF8-decode DPAPI plaintext as a raw token → guaranteed 401 → DeviceRejected despite valid credentials. Tests use path overrides + fake store, so CI cannot see it. Likely post-dates v1.0.1 (split paths in shipped builds).
3. **Vercel/Render realtime misconfiguration** (§6) — realtime fan-out effectively absent on both non-self-hosted stacks.
4. **Password reset doesn't revoke refresh tokens** (documented TODO; 30-day residual).
5. **ToroPay gaps:** not activatable via UI schema; platform-global credentials (tenancy inconsistency); webhook envelope doc drift.
6. **`phonepe-v2-webhook` session lookup cache-only** (TODO: DB fallback) — delayed v2 webhooks may 404 where the generic pipeline recovers.
7. **Presence threshold drift** (15/30/45/90 s) across five files.
8. **Two sync cursor generations** both live.
9. **Orphaned `Subscription` model** + tier-column duplication (schema drift risk).
10. **`admin/access-check` uses non-constant-time `Buffer.equals`** contrary to its comment (defense-in-depth layer only).
11. **Register 30-day expiry marker** — inert trap under current free semantics.

## 15. Reusable components inventory (what implementation Stage 2 builds on)

- Entire device stack of §2–§7 (both repos) — including the client state machine, persistence hardening, backoff, breakers, and the honest-presence read model.
- Payment webhook discipline (PaymentEvent/WebhookInbox/applyPaymentTransition) — the subscription webhook handler should follow the same pattern.
- `entitlements.ts` fail-closed gate — extend, don't replace (call sites already stable).
- Adapter seam (`packages/adapters`) + registry — add a `SubscriptionPaymentProvider` interface next to `PaymentAdapter`.
- `withAuth`/`withDeviceAuth`/`withConsoleAuth` wrappers + rate-limit primitives — reuse for all new admin/subscription routes.
- AuditLog pattern (and its append-only discipline) — extend with subscription audit actions.
- SyncEvent outbox — reuse for subscription-state fan-out to devices (`shop.updated` kind already exists).
- Square-UI AppShell + admin/console table patterns — extend with commercial sections.
- CI templates: real-Postgres tier + flake checks — reuse for subscription billing race tests.

## 16. Missing components (what does not exist at all)

Subscription catalogue/price book/versioning; coupon & campaign engine; regional eligibility; shop-specific contracts; deterministic pricing resolver; recurring checkout + mandate flows; subscription webhooks; invoices; dunning/retry/grace/suspension lifecycle; entitlement quotas (numeric/time-limited) & enforcement breadth; admin commercial UI (plan editor, coupon builder, subscriber management, payments, analytics with MRR/ARR/churn); shopkeeper plan selection/checkout/cancel/resume UI; Windows subscription surface; config-revision acknowledgement (desired vs reported printer configuration); consolidated presence state machine on the server; Android shopkeeper app (current android-app is consumer-only).
