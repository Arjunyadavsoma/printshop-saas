# Printelyx — Complete Page & System Inventory (Phase 0 Baseline)

**Repository:** `Arjunyadavsoma/printshop-saas` · **Audited HEAD:** `c6076cc` (clean tree, pushed to `origin/main`)
**Date:** 2026-12-12 · **Method:** read-only inspection (five parallel exploration agents + direct verification); **no source code was modified** — this document is the only artifact.
**Scope:** every application, route, component area, API endpoint, database model, background job, authentication flow, integration, and deployment workflow; baseline check run; prioritized P0–P3 backlog.

---

## 1. Executive summary

| Dimension | Count | Status |
|---|---|---|
| Web pages (Next.js App Router) | **74** (`src/app/**/page.tsx`) | 68 COMPLETE, 4 PARTIAL, 2 dev-only; 0 broken routes; 0 dead links found |
| API route files / HTTP handlers | **205 / 230** (98 GET · 107 POST · 6 PUT · 14 PATCH · 4 DELETE · 1 HEAD) | All sensitive routes guarded; 12 red-flag items logged (§9.3) |
| Prisma models / migrations | **55 / 42** (+12 `ensure-*.sql` convergence scripts) | Dual convergence paths (structural drift risk) |
| Mini-services | 3 (print-agent, realtime-service :3003/:3004, native-printer :32192) | Outbound/localhost-only by design |
| Client apps | Windows WPF (.NET 10), 2 React Native/Expo apps, 1 Capacitor legacy wrapper | 3 overlapping print agents; 2 overlapping consumer Android apps |
| CI workflows | 9 (web CI, site-audit, migration-integrity, mobile-ci, 2× mobile build, android build, desktop build, cron scheduler) | Migration Integrity SUCCESS on `e418942`; `c6076cc` CI run UNVERIFIED from this session |
| Test files | 137 (115 in `src/`, 8 `packages/`, 3+1 `scripts/`, 10 `tests/`) | 1413 passed / 39 skipped / 4 env-dependent file failures (§8) |

**Headline conclusions:**

1. **The platform is substantially built and coherent** — no broken routes, no dead buttons, no mock production data, prices never trusted from clients, tenant isolation enforced server-side on every scoped route. The honesty rules ("no fake metrics", "coming soon" badges) are consistently applied in code.
2. **One P0 remains open and is owner-blocked:** production database migration reconciliation. The `CustomerResetToken` table was verified **missing in production** at 2026-12-12 09:19 UTC (docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md §3–§4), making customer forgot-password silently broken (API answers `sent:true`, no email can ever be sent). The fix shipped in code (`6e67b16`, `e418942`, `129c7f8`, all pushed), but **this session cannot confirm the fixes deployed** — the Vercel plugin has no team access, and production now sits behind Vercel Attack Challenge (403 `x-vercel-mitigated: challenge` on every scripted probe, verified this session).
3. **Security posture is strong overall** with a short, specific hardening list (§9.3): admin orders payload exposes `customerToken`; two shopkeeper job endpoints bypass the standard `withAuth` stale-token defense; rate limiters fail open; console APIs use manual validation.
4. **Strategic duplication needs an owner decision:** two consumer Android apps (`android-app/` Capacitor wrapper — live, marketed on `/download-app` — vs `mobile-apps/apps/consumer` RN — the strategic successor) and three parallel print agents.

---

## 2. Repository topology

```
Arjunyadavsoma/printshop-saas @ c6076cc
├─ src/                      Next.js 16 SaaS (consumer + shopkeeper + admin web, all APIs)
│  ├─ app/                   74 pages + 205 API route files
│  ├─ components/            shadcn/ui + Clear design system + page components
│  ├─ lib/                   30+ domains (api, auth, admin-auth, payments, pricing, queue, companion,
│  │                         sync, subscriptions, console, security, pipeline, printing, realtime…)
│  └─ middleware.ts          /admin/* HMAC cookie gate + /dev/* dev-only 404 + security headers
├─ packages/                 @platform/core (domain+pricing engine), @platform/adapters
│                            (storage/payment/email/cache/realtime/db), @platform/utils — path-alias wired
├─ prisma/                   schema.prisma (55 models), 42 migrations, pg-constraints.sql, seeds
├─ desktop-app/              Printelyx Companion — .NET 10 WPF shopkeeper print agent (PrintEXE)
├─ mobile-apps/              yarn monorepo: Expo 52 RN consumer + shopkeeper apps + @printelyx/core
├─ android-app/              Capacitor 6 WebView wrapper of the consumer web app (legacy-leaning)
├─ mini-services/            print-agent (Bun CLI daemon), realtime-service (socket.io :3003, /emit :3004),
│                            native-printer (Windows local service :32192)
├─ scripts/                  vercel-build.sh (build+migration pipeline), 12 ensure-*.sql, pg helpers,
│                            admin provisioning, concurrency harnesses
├─ tests/                    Playwright journeys (smoke, a11y, consumer-journey, payment-utr, map)
├─ .github/workflows/        9 workflows (§7)
└─ docs/                     300+ historical docs (audits, runbooks, evidence matrices)
```

**Adapter architecture invariant** (ARCHITECTURE.md): business logic imports only `@platform/core` interfaces; concrete adapters live in `@platform/adapters`; composition at boot. Verified consistent across `src/lib/container.ts`.

---

## 3. Web route inventory — 74 pages

Middleware (`src/middleware.ts`): `/admin/*` requires signed HTTP-only cookie `printelyx_admin_session` (Edge HMAC verify; 6 exempt auth screens listed in `src/lib/admin-auth/constants.ts:16-23`); `/dev/*` hard-404s outside development (fail-closed, double-gated by layouts); `/shop/*`, `/orders`, `/profile`, `/console` are **client-gated only** at the page layer (data is safe behind `withAuth`/`withConsoleAuth` APIs). Security headers on all responses (CSP, COOP/COEP, X-Frame-Options DENY, HSTS, Permissions-Policy).

State legend: COMPLETE = wired to real APIs; PARTIAL = honest gaps; PLACEHOLDER = informational only.

### 3.1 Consumer public (17)

| Route | File | Purpose | State | Key APIs / DB |
|---|---|---|---|---|
| `/` | `src/app/page.tsx` | Marketing homepage (hero, steps, benefits, shopkeeper CTA) | COMPLETE | none (static SSR; all CTAs verified) |
| `/about` | `src/app/about/page.tsx` | Company/product explanation | COMPLETE | none |
| `/contact` | `src/app/contact/page.tsx` (+`ticket-form.tsx`) | Contact channels + support ticket form | COMPLETE | POST/GET `/api/v1/support/tickets` |
| `/help` | `src/app/help/page.tsx` | FAQ accordion + support card | COMPLETE | none (P3-7: not searchable) |
| `/how-it-works` | `src/app/how-it-works/page.tsx` | 5-step explainer | COMPLETE | none |
| `/pricing` | `src/app/pricing/page.tsx` | Plan tiers + print-rate table | COMPLETE | rate table hardcoded-but-documented as engine defaults (P3-7) |
| `/privacy` · `/terms` · `/refund-policy` | `src/app/{privacy,terms,refund-policy}/page.tsx` | Legal pages | COMPLETE | none |
| `/find-a-shop` | `src/app/find-a-shop/page.tsx` | Shop discovery: list + MapLibre map, geolocation, filters (1,241 lines) | COMPLETE | GET `/api/shops/nearby`, GET `/api/v1/shops` |
| `/shops/[slug]` | `src/app/shops/[slug]/page.tsx` | Legacy redirect → `/s/[slug]` | COMPLETE | none |
| `/s/[shopSlug]` | `src/app/s/[shopSlug]/page.tsx` (+`ShopOrderPage`, `SmartPrintStudioLazy`, `get-shop`) | QR landing: shop profile, pricing board, upload→configure→pay flow | COMPLETE | `/api/v1/s/{slug}/uploads/*`, `files/{id}`, `quote`, `specs`, `orders`; direct repo reads (Shop, Printer, PrintJob, PriceRule, Addon); ISR 60s |
| `/track` | `src/app/track/page.tsx` (+`track-client`) | Order lookup (token / order-number+phone) | COMPLETE | POST `/api/v1/o/lookup` |
| `/scan` | `src/app/scan/page.tsx` | QR camera scanner + manual entry | COMPLETE | none (navigates to `/s/{slug}` or `/o/{token}`) |
| `/download-app` | `src/app/download-app/page.tsx` (+client) | Android APK + Windows agent downloads | COMPLETE | GitHub releases/latest, GET `/api/v1/downloads/native-printer` |
| `/offline` | `src/app/offline/page.tsx` | PWA offline fallback | COMPLETE | none |

### 3.2 Consumer token-credential & auth screens (8)

| Route | File | Purpose | State | Key APIs |
|---|---|---|---|---|
| `/o/[token]` | `src/app/o/[token]/page.tsx` | Live order tracking (status, pickup code, timeline, UPI/UTR pay, cancel, reorder) — the 128-bit token IS the credential | COMPLETE | GET `/api/v1/o/{token}`, timeline, cancel, payment, reorder; segment has layout+error+not-found+loading; noindex |
| `/auth/login` | `src/app/auth/login/page.tsx` | Customer login (email/password + Clerk Google) | COMPLETE | POST `/api/v1/auth/customer/login` |
| `/auth/signup` | `src/app/auth/signup/page.tsx` | Customer signup (Google-first) + shopkeeper handoff | COMPLETE | Clerk; sessionStorage prefill → `/shop/register` |
| `/auth/verify` | `src/app/auth/verify/page.tsx` | Phone OTP verification | COMPLETE | POST `/api/v1/auth/otp/{send,verify}` |
| `/auth/forgot-password` · `/auth/reset-password` | `src/app/auth/{forgot,reset}-password/page.tsx` | Customer password reset | COMPLETE | POST `/api/v1/auth/customer/{forgot,reset}-password` (**production table missing — P0-1**) |
| `/auth/success` | `src/app/auth/success/page.tsx` | Post-login interstitial + role redirect | COMPLETE | none |
| `/sso-callback` | `src/app/sso-callback/page.tsx` | Clerk custom-OAuth handshake callback; honest "not configured" fallback | COMPLETE | Clerk |

### 3.3 Consumer authenticated (3)

| Route | File | Purpose | State | Key APIs |
|---|---|---|---|---|
| `/profile` | `src/app/profile/page.tsx` | Identity, edit name/phone, recent orders, sign in/out | COMPLETE | GET/PATCH `/api/v1/customer/me`, GET `/api/v1/customer/orders?limit=5`, `/api/v1/auth/clerk-session` |
| `/orders` | `src/app/orders/page.tsx` (+layout) | Merged device(localStorage)+account order list, reorder | COMPLETE | GET `/api/v1/customer/orders`, POST `/api/v1/o/{token}/reorder`; noindex |
| `/orders/[id]` | `src/app/orders/[id]/page.tsx` | Legacy redirect → `/shop/orders/{id}` — **consumer-hostile for stale links (P2-10)** | COMPLETE | redirect only |

### 3.4 Shopkeeper portal `/shop/*` (22) — client gate in `src/app/shop/layout.tsx:75-135` (owner JWT); all APIs `withAuth`

| Route | File | Purpose | State | Key APIs |
|---|---|---|---|---|
| `/shop/dashboard` | `src/app/shop/dashboard/page.tsx` | Today home: KPI stats, isOpen/acceptingOrders toggles, revenue sparkline | COMPLETE | GET/PATCH `/api/v1/shops/me`, orders?limit=200, agents, analytics, jobs; realtime via `useShopRealtime` |
| `/shop/orders` | `src/app/orders` → `src/app/shop/orders/page.tsx` | Orders list/kanban/table with filters | COMPLETE | GET `/api/v1/shops/me/orders?limit=200` |
| `/shop/orders/[id]` | `src/app/shop/orders/[id]/page.tsx` | Order detail + lifecycle actions (confirm, cancel, refund, start, ready, complete) | COMPLETE | orders/{id}, activity, confirm-payment, cancel, refund, start, ready, complete |
| `/shop/print-jobs` | `src/app/shop/print-jobs/page.tsx` | Live print-queue board (WebSocket + 20s poll fallback) | COMPLETE | GET `/api/v1/shops/me/jobs`, devices, `/api/v1/shop/queue`; POST jobs/{id}/resolve, queue/{id}/action |
| `/shop/printer` | `src/app/shop/printer/page.tsx` | Legacy redirect → `/shop/devices` | COMPLETE | none |
| `/shop/devices` | `src/app/shop/devices/page.tsx` | Device management: pairing, rename, enable/disable, commands, revoke (1,715 lines) | COMPLETE | `/api/v1/shops/me/devices*`, `/api/v1/companion/pairing/begin` |
| `/shop/customers` | `src/app/shop/customers/page.tsx` | Customer list from orders + CSV export | COMPLETE | GET orders?limit=200 (client-side derivation) |
| `/shop/staff` | `src/app/shop/staff/page.tsx` | Staff & permissions **info page — no backend staff API (P2-6)** | PLACEHOLDER | GET `/api/v1/shops/me` (display only) |
| `/shop/services` | `src/app/shop/services/page.tsx` | Pricing & services editor (pricingConfig; paise↔rupee) | COMPLETE | GET/PATCH `/api/v1/shops/me` |
| `/shop/payments` | `src/app/shop/payments/page.tsx` | Payment verification queue + event audit | COMPLETE | orders, POST `/api/v1/o/{token}/payment` (counter_cash), confirm-payment; amount-differs detection missing (P2-11) |
| `/shop/payment-verification` | `src/app/shop/payment-verification/page.tsx` | Payment setup: acceptance mode, UPI, Razorpay, Gmail reader | COMPLETE | PATCH `/api/v1/shops/me`, payment-credentials CRUD, gmail/* |
| `/shop/billing` | `src/app/shop/billing/page.tsx` | Subscription: plans, quote, checkout, cancel/resume, invoices, offers | COMPLETE | `/api/v1/shops/me/subscription/*` (server-computed money only) |
| `/shop/reports` | `src/app/shop/reports/page.tsx` | Reports & analytics (charts, CSV) | COMPLETE | orders?limit=200 (client-side metrics, free-tier safe) |
| `/shop/settings` | `src/app/shop/settings/page.tsx` | Account/website settings, change password, mobile More menu | PARTIAL | GET `/api/v1/shops/me`, POST `/api/v1/me/password`; audit-log row "Coming soon" (P2-7); ordering toggles localStorage-only |
| `/shop/shop-profile` | `src/app/shop/shop-profile/page.tsx` | Consolidated shop management (identity, hours, location, UPI QR, shop QR) | COMPLETE | GET/PATCH `/api/v1/shops/me` ×6, `/qr`, `/upi-qr`, `/shop/location/geocode` |
| `/shop/setup` | `src/app/shop/setup/page.tsx` | Onboarding checklist — **orphan: no production inbound link (P3-4)** | COMPLETE | `/api/v1/shops/me`, agents, devices |
| `/shop/qr-poster` | `src/app/shop/qr-poster/page.tsx` | Printable QR poster | COMPLETE | GET `/api/v1/shops/me/qr?format=png` |
| `/shop/walk-in` | `src/app/shop/walk-in/page.tsx` | Walk-in order flow (same public pipeline + counter payment) | COMPLETE | `/api/v1/s/{slug}/uploads/*`, specs, quote, orders; `/api/v1/o/{token}/payment`; confirm-payment |
| `/shop/register` | `src/app/shop/register/page.tsx` | 4-step shop registration wizard | COMPLETE | GET `/api/v1/auth/register/check-slug`, POST `/api/v1/auth/register`; pamphlet section "Coming soon" |
| `/shop/login` | `src/app/shop/login/page.tsx` | Shopkeeper login (password + Clerk Google) | COMPLETE | POST `/api/v1/auth/login`, `/api/v1/auth/clerk-session`; DEMO_ACCOUNTS empty in production |
| `/shop/forgot-password` · `/shop/reset-password` | `src/app/shop/{forgot,reset}-password/page.tsx` | Shopkeeper password reset | COMPLETE | POST `/api/v1/auth/{forgot,reset}-password` |

### 3.5 Operator console (1)

| Route | File | Purpose | State | Key APIs |
|---|---|---|---|---|
| `/console` | `src/app/console/page.tsx` | Single-page operator workspace (12 views); linked from homepage shopkeeper section | COMPLETE | 20 `/api/console/*` endpoints (all `withConsoleAuth`) + `/api/v1/auth/{login,refresh,logout}` |

Duplication note: `/console` (legacy SPA) vs `/shop/*` (newer portal) — two parallel shopkeeper surfaces, both live (§9.1).

### 3.6 Admin `/admin/*` (22) — Edge middleware gate + layout session ping

| Route | File | Purpose | State | Key APIs |
|---|---|---|---|---|
| `/admin` | `src/app/admin/page.tsx` | Platform overview dashboard | COMPLETE | GET `/api/v1/admin/analytics?date`, orders?limit=10 |
| `/admin/login` (+`/verify`, `/enroll`, `/enroll/backup-codes`, `/locked`, `/failed`) | `src/app/admin/login/**` | 2FA password→TOTP flow (no public signup; provisioned via `scripts/admin-provision.ts`) | COMPLETE | POST `/api/v1/admin-auth/*` |
| `/admin/users` | `src/app/admin/users/page.tsx` | Users & Roles list — **read-only (P2-8)** | PARTIAL | GET `/api/v1/admin/users` |
| `/admin/shops` (+`/[id]`) | `src/app/admin/shops/**` | Shops list + detail | COMPLETE | GET `/api/v1/admin/shops*` |
| `/admin/orders` (+`/[id]`) | `src/app/admin/orders/**` | Cross-shop orders with filters | COMPLETE | GET `/api/v1/admin/orders*` |
| `/admin/fleet` | `src/app/admin/fleet/page.tsx` | Devices & printers fleet, presence tiers | COMPLETE | GET `/api/v1/admin/fleet` |
| `/admin/monitoring` | `src/app/admin/monitoring/page.tsx` | Ops monitoring (readiness, audit, cancelled orders) | COMPLETE | GET `/api/v1/ready`, admin analytics/audit/orders |
| `/admin/analytics` (+`/subscriptions`) | `src/app/admin/analytics/**` | Platform + subscription analytics | COMPLETE | GET `/api/v1/admin/analytics*` |
| `/admin/subscriptions` | `src/app/admin/subscriptions/page.tsx` | Subscribers + prepaid payment confirm (step-up) | COMPLETE | GET `/api/v1/admin/subscriptions`, POST reauth + confirm-payment |
| `/admin/plans` | `src/app/admin/plans/page.tsx` | Plan catalogue editor | COMPLETE | GET/POST/PATCH `/api/v1/admin/plans*` |
| `/admin/promotions` | `src/app/admin/promotions/page.tsx` | Coupons / campaigns / shop contracts | COMPLETE | GET/POST/PATCH `/api/v1/admin/{coupons,campaigns,contracts}` |
| `/admin/audit` | `src/app/admin/audit/page.tsx` | Audit log browser | COMPLETE | GET `/api/v1/admin/audit` |
| `/admin/support` | `src/app/admin/support/page.tsx` | Support-ticket inbox + lifecycle | COMPLETE | GET/PATCH `/api/v1/admin/support/tickets` |
| `/admin/settings` | `src/app/admin/settings/page.tsx` | Platform settings KV console (feature flags) | COMPLETE | GET/PUT `/api/v1/admin/settings` |

**Missing admin surface:** no page for consumer `CustomerAccount` management (status, order history, account actions) — P2-9.

### 3.7 Dev / internal & system routes (2 pages + system files)

- `/dev/ui`, `/dev/funnel` (`src/app/dev/**`) — component gallery + analytics funnel viewer; 404 in production (middleware + layout double gate; verified 200 in dev only).
- System: root `layout.tsx` (fonts, ClerkProvider-when-enabled, AuthProvider, PWA), `error.tsx`, `global-error.tsx`, `not-found.tsx`, `loading.tsx`, `sitemap.ts` (11 public routes), `manifest.ts` (PWA shortcuts). Segment special files exist for `/s/[shopSlug]`, `/o/[token]`, `/orders`, `/shop`, `/admin`, `/help`, `/dev`.

---

## 4. API surface inventory — 205 route files / 230 handlers

Full per-endpoint table maintained in `docs/architecture/audit/API_ROUTE_INVENTORY.md` lineage; summary by domain (all file paths under `src/app/api/`):

| Domain | Endpoints | Auth pattern | Notes |
|---|---|---|---|
| Auth & sessions | 22 | public + inline RL; Clerk webhook svix-signed | Anti-enumeration everywhere; admin identities rejected on `/auth/login`; refresh single-use rotation; customer+shopkeeper identity tables disjoint |
| Customer profile | 4 | withCust / withAuth | Email immutable; password change revokes sessions |
| Consumer storefront & public orders | 21 | orderToken capability / withOrderAccess | **Server-side pricing always** (`quote`, `orders` recompute + PRICES_CHANGED 409; `checkout` ignores body, re-prices every file); uploads chunked with SHA-256 checksums |
| Payments/refunds/webhooks | 17 | HMAC signatures (ToroPay/Razorpay/PhonePe/Paytm/subscriptions), cron Bearer | Fail-closed verification; idempotency (merchantOrderId, eventId walls); refunds `@@unique([provider, providerRefundId])` |
| Shops public+owner | 19 | public / withAuth owner-scoped (`getByOwner`) | Payment credentials AES-256-GCM encrypted, GET masked |
| Shop orders & print jobs | 23 | withAuth[owner,staff], principal.shopId | State-machine guarded; confirm-payment role-unrestricted (by design, §9.3-6); **2 inline-JWT endpoints (P1-2)** |
| Devices/print agents/sync | 34 | withDevice (device-token HMAC) | Atomic claims, token rotation w/ 10-min grace, pairing tickets single-use, sync outbox per-shop rev |
| Operator console | 20 | withConsoleAuth (JWT + stale-token defense + tier + per-user RL) | Manual validation (P2-3) |
| Subscriptions | 9 | withAuth owner | PENDING semantics; activation only via provider confirm; `dev/simulate` double-gated (verified: 404 in production + simulator-provider-only) |
| Platform admin | 31 | withAdminPermission (bearer/2FA-cookie + stale-token + step-up) | `admin/orders` exposes `customerToken` (P1-1); `db-health` admin-keyed |
| Support / uploads / infra / dev | 15 | token / capability / cron / requireDev | `setup-database` secret-in-URL (P2-2); `/api/v1/qr` encodes arbitrary strings (accepted) |

**Mini-services:** `realtime-service` (socket.io :3003 + HTTP `/emit` :3004; JWT-auth rooms `shop:<id>`/`order:<token>`; revocation kicks), `print-agent` (outbound-only Bun daemon; REST + socket.io push), `native-printer` (localhost :32192 Windows print service; pairing-code bearer).

**Verified security invariants (negative findings):** prices never client-supplied; roles never client-supplied; shop ownership always server-derived (`principal.shopId` / `getByOwner` / `agent.shopId`); `sync/push` forcibly overwrites `shopId` with the device's shop.

---

## 5. Database inventory — 55 models / 42 migrations

- **Datasource:** postgresql (Supabase prod; comment warns never to commit `sqlite` — incident `f963026`); `DATABASE_URL` + `DIRECT_DATABASE_URL` (build). Generator `prisma-client-js`. **Zero enums by convention** (zod-enforced strings).
- **Ownership chains (FK-verified):** `Shop → User (FK ✓)` · `Order → Shop ✓, CustomerAccount ✓` · `PrintFile → Order ✓` · `PrintJob → PrintFile/Shop/Printer ✓` (agentId string, no FK) · `Payment → Order ✓` (no direct shopId) · `Refund → Order ✓` (paymentId string) · `PrintAgent → Shop ✓` · `Plan→PlanVersion→PlanPrice ✓` · `ShopSubscription → Shop` (**string only**) · `SupportTicket` standalone (ticketRef+accessToken credentials) · Admin identity = `User` rows with `isAdmin`/`adminPermissions` (no AdminUser/Employee tables exist).
- **No-FK ownership columns** (app-enforced only, orphan risk on parent delete): `PrintJob.agentId/claimedByAgentId`, `Printer.agentId`, `Refund.paymentId/paymentAttemptId`, `DeviceSyncState/SyncEvent/Customer/PrintDeliveryAttempt/FileCleanupTask.shopId`, all Phase E/F/G string refs, `AdminMfa/AdminSession/RefreshToken.userId`, `Shop.ownerUserId`.
- **Migrations:** 42 dirs; recent: `20261212000000_customer_reset_tokens` (FK fixed to RESTRICT in `e418942`), PrintAgent storage telemetry ×2, admin-auth + support tables, customer password auth, Phase G billing, Phase F promotions. `20261015172034_init` is a deliberate no-op (kept for checksums).
- **Dual convergence:** 12 `scripts/ensure-*.sql` files (idempotent, IF NOT EXISTS) run by `vercel-build.sh` as a "hardening tier" behind the now-mandatory `migrate deploy`; `prisma/pg-constraints.sql` carries 3 partial unique indexes not expressible in Prisma (active-file-print guard, per-shop token allocation, checkout idempotency).
- **Drift watch:** production `_prisma_migrations` never described the real database (assembled by ensure scripts) — reconciliation runbook is the P0-1 gate; `verify-auth-schema.mjs` hard-gates builds; `migration-integrity.yml` proves fresh-chain zero-drift in CI (SUCCESS on `e418942`).

---

## 6. Client applications

### 6.1 Printelyx Companion (Windows, `desktop-app/`) — the PrintEXE operations app
- .NET 10 WPF, single NuGet dep (CommunityToolkit.Mvvm 8.4.0), self-contained single-file exe. Views: Pairing, Main (Dashboard/Jobs/History/Stats/Settings).
- **Auth:** 64-char pairing ticket → `POST /api/v1/companion/pair` → device token (DPAPI-encrypted `%APPDATA%\Printelyx\token.bin`).
- **Sync:** pure REST polling (jobs 3s, commands 10s, heartbeat 15s) — Socket.IO is roadmap (the Bun agent already has it).
- **Print:** SumatraPDF portable shell-out with watchdog; uncertain prints persisted to `pendingReport.json` and replayed on restart — **never auto-reprinted** (claim atomicity + first-claim-wins).
- **Storage:** "PC-first delivery" with retention/quota eviction; unprinted files never evicted. `MiniServer.cs` LAN HTTP (opt-in, no auth on endpoints — gated by LAN binding).
- **CI:** `build-desktop.yml` (Ubuntu compile-check + Windows publish + release on `v*`). No tests, no auto-update, no code signing (documented roadmap).

### 6.2 Mobile apps (`mobile-apps/`, RN 0.76.9 / Expo 52)
- **Consumer** (`cc.printelyx.consumer`): 10 screens (Home, Discover, ShopDetail, PrintStudio, TrackOrder, Orders, Profile×2, auth×2); UPI via `Linking.openURL`; polling 5–30s.
- **Shopkeeper** (`cc.printelyx.shopkeeper`): 14 screens (Dashboard, Orders+Detail, Queue 8s poll, Devices+Detail 15s/10s poll, Analytics, Reports, Profile, Subscription, Settings, More, auth×2).
- **Shared** `@printelyx/core`: api-client (envelope, Bearer, 401→single-flight refresh+replay), auth, theme, hooks. Sessions in `expo-secure-store` (Keystore).
- **Gaps:** Google sign-in opens web Clerk with **no deep-link return handler anywhere** (P1-3); no socket.io-client (polling only); no test suites; EAS `projectId` placeholders (CI builds self-contained).

### 6.3 Legacy Android (`android-app/`, Capacitor 6)
WebView wrapper of `https://printelyx.cc.cd` with native bridges (camera, UPI intent, secure storage, notifications, location). Built on **every push to main** (`build-android.yml`) and marketed on `/download-app`. Consumer-only. **Overlaps with `mobile-apps/apps/consumer`** (P1-5). `APP_VERSION` drift 1.2.0 vs 1.3.0 (P3-8).

### 6.4 Print agents (three implementations of one contract)
`desktop-app` (WPF), `mini-services/print-agent` (Bun CLI, has socket.io push, no CI), `mini-services/native-printer` (Node Windows service). All speak the same cloud queue contract (`/api/v1/agents/*`, `/api/v1/companion/*`). Consolidation decision pending (P2-16).

---

## 7. CI/CD, background jobs, deployment

### Workflows (`.github/workflows/`, 9 — no `concurrency:` groups anywhere; migration safety via `migrate-guard.mjs` advisory lock 827301)

| Workflow | Triggers | What it does |
|---|---|---|
| `ci.yml` | push/PR → main | PG:16 service, route-conflict check, tsc, ESLint, fresh `migrate deploy`, default + **required** real-PG vitest tiers, payment race ×3 |
| `site-audit.yml` | push main + PRs | Seeded build + standalone server; Playwright smoke/utr/map @mobile-360 (hermetic); Lighthouse (non-blocking) |
| `migration-integrity.yml` | prisma/** changes | 5-gate migration test + fresh install + `migrate diff` zero-drift |
| `mobile-ci.yml` | mobile-apps/** | Workspace typecheck (no lint step — P3-9) |
| `consumer-build.yml` / `shopkeeper-build.yml` | tags `consumer-v*`/`shopkeeper-v*` | Expo prebuild + Gradle assembleRelease + release APK + sha256 |
| `build-android.yml` | main pushes touching android-app/** | Capacitor APK + release on main |
| `build-desktop.yml` | desktop-app/** + v* tags | .NET 10 compile check + Windows self-contained publish |
| `cleanup-cron.yml` | */5 and */10 min | curl prod cron endpoints with CRON_SECRET (bypasses Vercel Hobby once-daily limit) |

### Deployment & jobs
- **vercel.json:** region bom1; buildCommand `scripts/vercel-build.sh`; crons reconcile-payments 02:00 / cleanup 03:00 / cleanup-uploads 04:00 UTC (safety net; GitHub scheduler is primary); security headers.
- **`scripts/vercel-build.sh`** (post-`6e67b16`): provider sanity gate → DIRECT-then-pooled `db-ready.mjs` precheck (**mandatory**) → guarded `prisma migrate deploy` (advisory lock; all failures FATAL — never silently skipped) → idempotent ensure tier → `verify-auth-schema.mjs` hard gate → `next build`. `db push` removed from production.
- **In-app job machinery:** durable queue = PrintJob table (`recoverStaleJobs` moves stuck jobs to `needs_review`, never auto-requeues); transactional outbox (`SyncEvent`, per-shop monotonic rev); cron endpoints: payment reconciliation (stale attempts >10min), file cleanup + queue lease expiry→uncertain + presence staleness + sync-event pruning + quote-snapshot sweep, upload-session janitor.
- **Other deploy targets:** `render.yaml` (3 free-tier services incl. realtime), `docker-compose.yml` (local PG/redis/minio/mailpit).

---

## 8. Baseline verification results (this session, HEAD `c6076cc`)

| Check | Command | Result |
|---|---|---|
| TypeScript | `bun run typecheck` | **PASS** (exit 0) |
| ESLint | `bun run lint` | **PASS** (exit 0; 20 warnings — all unused eslint-disable directives; P3-2) |
| Unit tests | `npx vitest run` | **1413 passed / 39 skipped / 4 failed FILES** of 118 (119.85s). The 4 failures are environment-dependent, not regressions: `payment-connection-loss-phase4`, `payment-webhook-concurrency-phase3`, `upload-sessions-realtime` (all `ECONNREFUSED 127.0.0.1:5433` — CI provides PG) and `console/seed-safety` (missing local `db/custom.db`). CI runs these on the required PG tier. |
| Dev server | `bun run dev` | Boots clean ("Ready in 1174ms"); only warning = Next 16 middleware→proxy deprecation (P2-15) |
| Route probes (20 public routes) | curl | All HTTP 200 (`/`, `/find-a-shop`, `/track`, `/shop/login`, `/shop/register`, `/admin/login`, `/console`, `/pricing`, `/how-it-works`, `/help`, `/about`, `/contact`, legal ×3, `/download-app`, `/scan`, `/offline`, `/auth/login`, `/auth/signup`, `/auth/forgot-password`) |
| Browser (agent-browser) | `/` | Full render, semantic a11y tree (nav/regions/headings/skip-link), **0 console errors** |
| Mobile viewport | `/find-a-shop` @390×844 | **No horizontal overflow** (scrollWidth 390 = innerWidth), 0 errors |
| Auth gates | curl + browser | `/admin`, `/admin/orders` → **307 → /admin/login** (middleware); `/shop/dashboard` → client redirect to `/shop/login`; `/api/v1/shops/me`, `/api/console/bootstrap`, `/api/v1/admin/orders` → **401** unauthenticated; `/dev/ui` → 200 in dev only (fail-closed in prod by middleware+layout) |
| `/api/v1/ready` (local) | curl | `{"ready":true,"checks":[database(memory,1ms),realtime(socketio-relay,16ms)]}` |
| **Production probe** | curl + browser on `https://printelyx.cc.cd` | **BLOCKED** — Vercel Attack Challenge (403, `x-vercel-mitigated: challenge`) on every route, including real-browser automation (checkpoint did not auto-pass). Vercel plugin: no team access. Production deployment state of `c6076cc` **UNVERIFIED from this session → REQUIRES OWNER ACTION** |

---

## 9. Findings register

### 9.1 Duplicated code / surfaces
1. **Two consumer Android apps:** `android-app/` (Capacitor wrapper — live on `/download-app`, built every main push) vs `mobile-apps/apps/consumer` (RN, tag-released). Open decision documented in `docs/ecosystem/10-OPEN-DECISIONS.md`.
2. **Two shopkeeper web surfaces:** `/console` (SPA) and `/shop/*` (portal) — both live and linked; a migration in progress, never completed.
3. **Three print agents** implementing the same device contract (§6.4).
4. **Two consumer app cores:** `packages/core` (`@platform/core`, web) vs `mobile-apps/packages/core` (`@printelyx/core`) — pricing/types duplicated across stacks (bounded by design: native vs web).

### 9.2 Broken / placeholder / missing features (honest gaps, none dead)
- `/shop/staff` — placeholder, no staff API (P2-6). `/shop/settings` audit-log — "Coming soon" (P2-7). `/admin/users` — read-only roles (P2-8). No admin CustomerAccount page (P2-9). `/shop/register` pamphlet — "Coming soon". `/shop/payments` amount-differs detection — not implemented (P2-11). `/shop/orders` Split/Printing-on columns show honest "—". Mobile Google sign-in return path — missing (P1-3). `/shop/setup` — orphan route (P3-4). `/orders/[id]` — consumer link lands in shopkeeper portal (P2-10).

### 9.3 Security weaknesses (verified this session unless noted)
| # | Finding | Evidence | Severity |
|---|---|---|---|
| 1 | Admin orders list returns each order's `customerToken` (customer bearer credential → order/file access) | `src/app/api/v1/admin/orders/route.ts:40` | P1-1 |
| 2 | `shops/me/jobs` + `jobs/[jobId]/resolve` verify JWT inline, skipping `withAuth` stale-token defense (reassigned/demoted users keep access until JWT expiry) | `src/app/api/v1/shops/me/jobs/route.ts:23-28` | P1-2 |
| 3 | Rate limiters fail OPEN on cache backend errors (deliberate "never block on our own limiter") — brute-force brake lost during cache outages; mitigated by DB-level lockouts on admin-auth and anti-enumeration | `src/lib/api/rate-limit.ts`, `src/lib/console/guard.ts:141-146`, `src/lib/admin/permissions.ts:487-490` | P2-1 |
| 4 | `setup-database` takes its secret via `?key=` URL query (logged by proxies); 403 in production; cron routes removed `?secret=` in Phase 6.7 — pattern inconsistency | `src/app/api/v1/setup-database/route.ts` | P2-2 |
| 5 | Gmail OAuth callback: shopId from OAuth `state` (nonce-cookie-mitigated) + internal error text reflected into redirect `?msg=` | `src/app/api/v1/shops/me/gmail/callback/route.ts` | P2-4 |
| 6 | Upload chunk/status addressed by `uploadId` alone (122-bit capability; orderToken not re-verified post-init) | `src/app/api/v1/s/[slug]/uploads/{chunk,status}/route.ts` | P2-5 |
| 7 | `confirm-payment` allows any authenticated role (operators by design; contrast owner-only `verify-payment`); accepts `method` from body | `src/app/api/v1/shops/me/orders/[id]/confirm-payment/route.ts` | accepted-by-design; document |
| 8 | Console API family: manual validation, no zod, incl. financial `PUT /api/console/pricing` | `src/app/api/console/**`, `src/lib/console/http.ts` (parseSlabs) | P2-3 |
| 9 | `native-printer` ZIP reflects client-controlled `x-forwarded-host` into generated `pair.bat` origin | `src/app/api/v1/downloads/native-printer/route.ts:49-56` | P3-12 |
| 10 | **Verified non-issues** (do not re-litigate): `subscription/dev/simulate` double-gated (404 in production + simulator-only — verified this session); prices/roles/shop-ownership never client-trusted; `webhooks` fail-closed; `/dev/*` fail-closed; demo accounts empty in production; no dead links; no mock production data. | — | — |

### 9.4 Untested / orphaned functionality
- `tests/security/security.test.ts` (vitest) matches no vitest include pattern → security suite silently not running (P1-4).
- `src/lib/pricing/checkout-postgres-concurrency.test.ts` sits in the default tier with unclear DB fallback (P3-11).
- `package.json` `test:e2e` uses `--project=chromium`; `playwright.config.ts` defines only mobile-360/390/412 (P2-13).
- Desktop app and mobile apps have no test suites; print-agent mini-service has no CI (P2-16/P3).

---

## 10. Prioritized engineering backlog

### P0 — Production integrity (owner action required; blocks "deployment recovery complete")

| ID | Item | Evidence / owner action |
|---|---|---|
| **P0-1** | **Production migration reconciliation + confirm recovery deployment.** `CustomerResetToken` table verified missing in production at 2026-12-12 09:19 UTC → customer forgot-password silently broken (`sent:true`, no email). Fixes shipped (`6e67b16` pipeline, `e418942` FK, `129c7f8` slabs repair) but deployment unconfirmed: Vercel plugin has no team access (verified again this session) and production is behind Attack Challenge. | Owner: execute `docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md` §11.A runbook (backup → read-only `_prisma_migrations` inspection → baselined `migrate deploy` → verify `CustomerResetToken` + `PriceRule.slabs` repair → confirm next deployment's build log shows the db-ready/migrate-deploy shape). Then re-run the customer forgot-password behavioral probe. |

### P1 — Security & broken shipped flows (fix before next release)

| ID | Item | Files |
|---|---|---|
| **P1-1** | Stop returning `customerToken` in `GET /api/v1/admin/orders` list payload (or restrict to explicitly-entered detail views) | `src/app/api/v1/admin/orders/route.ts:40` |
| **P1-2** | Route `shops/me/jobs` + `jobs/[jobId]/resolve` through `withAuth` (stale-token defense + user reload) like every other shopkeeper endpoint | `src/app/api/v1/shops/me/jobs/route.ts`, `src/app/api/v1/shops/me/jobs/[jobId]/resolve/route.ts` |
| **P1-3** | Mobile Google sign-in return path: add deep-link handling (`Linking.getInitialURL`/`addEventListener`) or a documented fallback; today the RN apps open Clerk in the browser and never receive the session | `mobile-apps/apps/{consumer,shopkeeper}/src/screens/auth/LoginScreen.tsx`, `mobile-apps/packages/core/src/api-client.ts` |
| **P1-4** | Wire `tests/security/security.test.ts` into a vitest tier (it currently runs nowhere) or move it under `src/` | `tests/security/security.test.ts`, `vitest.config.ts` |
| **P1-5** | Consumer-Android duplication decision (Capacitor `android-app/` vs RN `mobile-apps/apps/consumer`): owner decision + cutover/retirement plan; until then `/download-app` markets the legacy wrapper while the strategic app is tag-only. Real EAS projectIds if cloud builds are ever needed | `docs/ecosystem/10-OPEN-DECISIONS.md`, `android-app/`, `mobile-apps/apps/consumer/`, `src/app/download-app/download-app-client.tsx` |

### P2 — Hardening, consistency, feature gaps

| ID | Item | Files |
|---|---|---|
| P2-1 | Rate-limit fail-open posture: fail-closed for auth-sensitive public routes, or document accepted risk formally | `src/lib/api/rate-limit.ts` |
| P2-2 | `setup-database`: move secret from `?key=` to Authorization header (align with cron routes) | `src/app/api/v1/setup-database/route.ts` |
| P2-3 | Console API validation: zod schemas for all 20 routes (financial config first) | `src/app/api/console/**`, `src/lib/console/http.ts` |
| P2-4 | Gmail callback hardening: session-bound state, sanitized redirect errors | `src/app/api/v1/shops/me/gmail/callback/route.ts` |
| P2-5 | Upload capability: bind orderToken to chunk/status/complete or document the uploadId-capability model | `src/app/api/v1/s/[slug]/uploads/**` |
| P2-6 | Employee/staff management: build the staff API (roles, invite, activate/deactivate, audit) behind `/shop/staff` | `src/app/shop/staff/page.tsx` |
| P2-7 | Shopkeeper audit-log API + wire the "Coming soon" row; persist ordering toggles server-side | `src/app/shop/settings/page.tsx:313-318` |
| P2-8 | Admin users & roles write surface (least-privilege editor) | `src/app/admin/users/page.tsx:101-108` |
| P2-9 | Admin CustomerAccount management page (status, order history, controlled actions) | new under `src/app/admin/` |
| P2-10 | `/orders/[id]`: redirect consumers to `/track` (or token-aware) instead of the owner-gated `/shop/orders/[id]` | `src/app/orders/[id]/page.tsx:6` |
| P2-11 | Payment verification: add paid-amount capture + "amount differs" detection in `/shop/payments` | `src/app/shop/payments/page.tsx`, `prisma/schema.prisma` (Payment) |
| P2-12 | Schema-drift governance: periodic prod-vs-schema `migrate diff` in the ops runbook; keep ensure-tier textual parity with migrations (the CASCADE/RESTRICT incident pattern) | `scripts/ensure-*.sql`, `docs/production/SCHEMA_DRIFT_REPORT.md` |
| P2-13 | Fix `test:e2e` project name (chromium → mobile-360) or add a chromium project | `package.json`, `playwright.config.ts` |
| P2-14 | Add GitHub Actions `concurrency:` groups (per-workflow) to stop overlapping runs | `.github/workflows/*` |
| P2-15 | Migrate `src/middleware.ts` to the Next.js `proxy` convention before Next 17 (deprecation warning today) | `src/middleware.ts` |
| P2-16 | Print-agent consolidation decision (WPF vs Bun agent vs native-printer) + add CI for `mini-services/print-agent` | `desktop-app/README.md`, `mini-services/print-agent/` |

### P3 — Polish, docs, minor

| ID | Item | Files |
|---|---|---|
| P3-1 | Stale schema header comment (says 32 migrations; actual 42) | `prisma/schema.prisma:7` |
| P3-2 | Clean 20 unused eslint-disable warnings | lint output (e.g. `src/app/shop/devices/page.tsx`) |
| P3-3 | `seed-safety.test.ts`: skip gracefully when `db/custom.db` absent instead of failing the default tier | `src/lib/console/seed-safety.test.ts:61` |
| P3-4 | Link or retire the orphan `/shop/setup` route | `src/app/shop/setup/page.tsx`, `src/components/clear/bottom-nav.test.tsx:62` |
| P3-5 | Decide Lighthouse budget enforcement (currently `|| true`) | `.github/workflows/site-audit.yml` |
| P3-6 | Real EAS projectIds or remove the cloud-build implication | `mobile-apps/apps/*/app.config.ts` |
| P3-7 | Searchable help center; dynamic pricing table on `/pricing` | `src/app/help/page.tsx`, `src/app/pricing/page.tsx:63-68` |
| P3-8 | `APP_VERSION` drift 1.2.0 vs 1.3.0 in injector | `android-app/src/injector.ts` |
| P3-9 | `mobile-ci.yml` named "Typecheck & Lint" but has no lint step | `.github/workflows/mobile-ci.yml` |
| P3-10 | Document partial-unique vs schema-unique divergences in DATA-OWNERSHIP (Refund, ShopContract, ShopSubscription) | `prisma/schema.prisma`, `prisma/pg-constraints.sql` |
| P3-11 | Verify/clarify `checkout-postgres-concurrency.test.ts` tier placement | `src/lib/pricing/checkout-postgres-concurrency.test.ts` |
| P3-12 | `native-printer` download: origin allowlist instead of header reflection | `src/app/api/v1/downloads/native-printer/route.ts:49-56` |
| P3-13 | Review Vercel Attack Challenge scope with the owner (currently challenges all scripted traffic incl. browsers; can break monitoring/uptime probes) | this session's §8 production probe |

---

## 11. Next steps (task sequencing)

Per the master prompt's working method, subsequent tasks execute independently against this baseline:
1. **System architecture & data-ownership audit** (→ `docs/architecture/SYSTEM-ARCHITECTURE.md`, `docs/architecture/DATA-OWNERSHIP.md`) — source-of-truth map per entity (§5), FK debt register (P3-10).
2. **Design system consolidation** (→ existing `docs/PRINTELYX_DESIGN_SYSTEM.md` lineage) — consumer blue/white, shopkeeper #334E68/#5B4BC4 (verified applied in `src/app/shop/**`), admin enterprise.
3. **Page-by-page implementation prompts** — one per page above, prioritized: P0-1 owner gate → P1 fixes → placeholder pages (P2-6/7/8/9) → polish (P3).
4. **Client app work** — desktop Socket.IO/auto-update, mobile deep-link return (P1-3), CI for print-agent.
5. **Final quality audit + release readiness** (→ `docs/testing/REGRESSION-REPORT.md`, `docs/releases/RELEASE-READINESS.md`).

**Honesty markers:** production deployment state UNVERIFIED (owner action P0-1); `c6076cc` CI run UNVERIFIED from this session (last verified CI: all workflows SUCCESS on `e418942`); Android/Windows release builds not executed in this session (CI evidence cited from workflow definitions and the recovery report only).
