# PRINTELYX — COMPLETE SCREEN INVENTORY (Phase 0)

> Generated 2026-12-05 from the actual repositories — every `page.tsx` in
> `src/app/**` (66 routes) plus every WPF view in PrintEXE (12 views +
> theme system). This is the master execution queue for the UI/UX overhaul;
> `PAGE-BY-PAGE-TRACKER.md` tracks per-page completion.

## Legend

- **Status**: `NOT_STARTED` · `BASELINE_CAPTURED` · `IMPLEMENTATION_IN_PROGRESS` · `DESKTOP_VERIFIED` · `MOBILE_VERIFIED` · `COMPLETE` · `BLOCKED`
- Pages built on the shared Clear/Skylearn design system (`src/app/globals.css` tokens + `src/components/clear/*` + `src/components/ui/*`) inherit its responsive shells.

---

## 1. SaaS — Customer-facing (prefix CUS)

| ID | Route | File | Shell | Status | Notes |
|---|---|---|---|---|---|
| CUS-001 | `/` | `src/app/page.tsx` | SiteHeader + SiteFooter | COMPLETE (prior phases) | Marketing homepage, verified in earlier phase reports |
| CUS-002 | `/find-a-shop` | `src/app/find-a-shop/page.tsx` | SiteHeader | COMPLETE (prior phases) | Map discovery (maplibre) |
| CUS-003 | `/shops/[slug]` | `src/app/shops/[slug]/page.tsx` | SiteHeader | COMPLETE (prior phases) | Public shop page (legacy path) |
| CUS-004 | `/s/[shopSlug]` | `src/app/s/[shopSlug]/page.tsx` | own layout | COMPLETE (prior phases) | Shop landing → studio upload flow |
| CUS-005 | `/o/[token]` | `src/app/o/[token]/page.tsx` | own layout | COMPLETE (prior phases) | Order status + payment + timeline |
| CUS-006 | `/track` | `src/app/track/page.tsx` | SiteHeader | COMPLETE (prior phases) | Token-based order lookup |
| CUS-007 | `/orders` | `src/app/orders/page.tsx` | own layout | COMPLETE (prior phases) | Guest/local order list |
| CUS-008 | `/orders/[id]` | `src/app/orders/[id]/page.tsx` | orders layout | COMPLETE (prior phases) | Order detail |
| CUS-009 | `/profile` | `src/app/profile/page.tsx` | SiteHeader | COMPLETE (prior phases) | Customer profile + Google sign-in sync |
| CUS-010 | `/scan` | `src/app/scan/page.tsx` | — | COMPLETE (prior phases) | QR scan entry |
| CUS-011 | `/pricing` | `src/app/pricing/page.tsx` | SiteHeader | COMPLETE (prior phases) | Public pricing explainer |
| CUS-012 | `/how-it-works` | `src/app/how-it-works/page.tsx` | SiteHeader | COMPLETE (prior phases) | |
| CUS-013 | `/about` | `src/app/about/page.tsx` | SiteHeader | COMPLETE (prior phases) | |
| CUS-014 | `/contact` | `src/app/contact/page.tsx` | SiteHeader | COMPLETE (prior phases) | |
| CUS-015 | `/help` | `src/app/help/page.tsx` | own layout | COMPLETE (prior phases) | Help center |
| CUS-016 | `/privacy` | `src/app/privacy/page.tsx` | SiteHeader | COMPLETE (prior phases) | |
| CUS-017 | `/terms` | `src/app/terms/page.tsx` | SiteHeader | COMPLETE (prior phases) | |
| CUS-018 | `/refund-policy` | `src/app/refund-policy/page.tsx` | SiteHeader | COMPLETE (prior phases) | |
| CUS-019 | `/offline` | `src/app/offline/page.tsx` | — | COMPLETE (prior phases) | PWA offline fallback |
| CUS-020 | `/welcome` | `src/app/welcome/page.tsx` | — | COMPLETE (prior phases) | Post-install welcome |
| CUS-021 | `/download-app` | `src/app/download-app/page.tsx` | SiteHeader | COMPLETE (prior phases) | Android APK download |
| CUS-022 | `/onboarding` | `src/app/onboarding/page.tsx` | — | COMPLETE (prior phases) | Consumer onboarding tour |

## 2. SaaS — Authentication (prefix AUTH)

| ID | Route | File | Status | Notes |
|---|---|---|---|---|
| AUTH-001 | `/auth/login` | `src/app/auth/login/page.tsx` | COMPLETE (2026-12-05) | Customer Google button (Clerk) + email; re-verified live today |
| AUTH-002 | `/auth/signup` | `src/app/auth/signup/page.tsx` | COMPLETE (prior phases) | Role-clarified copy + Google signup |
| AUTH-003 | `/auth/success` | `src/app/auth/success/page.tsx` | COMPLETE (prior phases) | |
| AUTH-004 | `/auth/verify` | `src/app/auth/verify/page.tsx` | COMPLETE (prior phases) | |
| AUTH-005 | `/sso-callback` | `src/app/sso-callback/page.tsx` | COMPLETE (prior phases) | Hardened OAuth callback (loading/error/timeout states) |
| AUTH-006 | `/shop/login` | `src/app/shop/login/page.tsx` | COMPLETE (2026-12-05) | Live Google button verified end-to-end to Google consent screen; ClerkSessionSync now routes shopless owners to finish-setup |
| AUTH-007 | `/shop/register` | `src/app/shop/register/page.tsx` | COMPLETE (2026-12-05) | NEW finish-setup mode (`?mode=finish`): account step skipped for Google users, name/phone on business step, SHOP_EXISTS handling; full wizard browser-verified |
| AUTH-008 | `/shop/forgot-password` | `src/app/shop/forgot-password/page.tsx` | COMPLETE (prior phases) | |
| AUTH-009 | `/shop/reset-password` | `src/app/shop/reset-password/page.tsx` | COMPLETE (prior phases) | |
| AUTH-010 | `/admin/login` | `src/app/admin/login/page.tsx` | COMPLETE (prior phases) | |

## 3. SaaS — Shopkeeper (prefix SHOP)

All under the shared `ShopShell` (`src/app/shop/layout.tsx`): desktop collapsible sidebar, mobile top bar + 5-tab bottom nav.

| ID | Route | File | Status | Notes |
|---|---|---|---|---|
| SHOP-001 | `/shop/dashboard` | `src/app/shop/dashboard/page.tsx` | COMPLETE (2026-12-05 fix) | Shopless-owner 404 now redirects to finish-setup (was a broken "Could not load orders" screen) |
| SHOP-002 | `/shop/orders` | `src/app/shop/orders/page.tsx` | COMPLETE (prior phases) | Responsive order table |
| SHOP-003 | `/shop/orders/[id]` | `src/app/shop/orders/[id]/page.tsx` | COMPLETE (prior phases) | Order detail + files + actions |
| SHOP-004 | `/shop/payments` | `src/app/shop/payments/page.tsx` | COMPLETE (prior phases) | Manual UTR verification |
| SHOP-005 | `/shop/payment-verification` | `src/app/shop/payment-verification/page.tsx` | COMPLETE (2026-12-05, NEW) | Acceptance mode (UPI QR/Cash/Both/Razorpay) + Razorpay connect + Gmail auto-reader + events audit; desktop+mobile verified, zero clipping |
| SHOP-006 | `/shop/print-jobs` | `src/app/shop/print-jobs/page.tsx` | COMPLETE (prior phases) | Redirects to orders |
| SHOP-007 | `/shop/devices` | `src/app/shop/devices/page.tsx` | COMPLETE (prior phases) | Device + printer management |
| SHOP-008 | `/shop/printer` | `src/app/shop/printer/page.tsx` | COMPLETE (prior phases) | |
| SHOP-009 | `/shop/customers` | `src/app/shop/customers/page.tsx` | COMPLETE (prior phases) | |
| SHOP-010 | `/shop/services` | `src/app/shop/services/page.tsx` | COMPLETE (prior phases) | Pricing + services editor |
| SHOP-011 | `/shop/reports` | `src/app/shop/reports/page.tsx` | COMPLETE (prior phases) | |
| SHOP-012 | `/shop/staff` | `src/app/shop/staff/page.tsx` | COMPLETE (prior phases) | Staff + roles |
| SHOP-013 | `/shop/billing` | `src/app/shop/billing/page.tsx` | COMPLETE (Phase I) | Subscription + checkout + offers |
| SHOP-014 | `/shop/settings` | `src/app/shop/settings/page.tsx` | COMPLETE (prior phases) | |
| SHOP-015 | `/shop/qr-poster` | `src/app/shop/qr-poster/page.tsx` | COMPLETE (prior phases) | Printable QR poster |
| SHOP-016 | `/shop/walk-in` | `src/app/shop/walk-in/page.tsx` | COMPLETE (prior phases) | Counter order creation |
| SHOP-017 | `/shop/setup` | `src/app/shop/setup/page.tsx` | COMPLETE (prior phases) | Onboarding checklist |

## 4. SaaS — Administrator (prefix ADM)

All under `src/app/admin/layout.tsx` (structured admin sidebar).

| ID | Route | File | Status | Notes |
|---|---|---|---|---|
| ADM-001 | `/admin` | `src/app/admin/page.tsx` | COMPLETE (Phase D) | Fleet overview |
| ADM-002 | `/admin/analytics` | `src/app/admin/analytics/page.tsx` | COMPLETE (Phase J) | |
| ADM-003 | `/admin/analytics/subscriptions` | `src/app/admin/analytics/subscriptions/page.tsx` | COMPLETE (Phase J) | |
| ADM-004 | `/admin/audit` | `src/app/admin/audit/page.tsx` | COMPLETE (Phase D) | Audit log viewer |
| ADM-005 | `/admin/fleet` | `src/app/admin/fleet/page.tsx` | COMPLETE (Phase D) | Device fleet |
| ADM-006 | `/admin/monitoring` | `src/app/admin/monitoring/page.tsx` | COMPLETE (Phase J) | Billing ops health |
| ADM-007 | `/admin/orders` | `src/app/admin/orders/page.tsx` | COMPLETE (Phase D) | |
| ADM-008 | `/admin/orders/[id]` | `src/app/admin/orders/[id]/page.tsx` | COMPLETE (Phase D) | |
| ADM-009 | `/admin/plans` | `src/app/admin/plans/page.tsx` | COMPLETE (Phase E) | Plan editor + versioning |
| ADM-010 | `/admin/promotions` | `src/app/admin/promotions/page.tsx` | COMPLETE (Phase F) | Campaigns + coupons |
| ADM-011 | `/admin/settings` | `src/app/admin/settings/page.tsx` | COMPLETE (Phase D) | Platform settings |
| ADM-012 | `/admin/shops` | `src/app/admin/shops/page.tsx` | COMPLETE (Phase D) | |
| ADM-013 | `/admin/shops/[id]` | `src/app/admin/shops/[id]/page.tsx` | COMPLETE (Phase D) | |
| ADM-014 | `/admin/subscriptions` | `src/app/admin/subscriptions/page.tsx` | COMPLETE (Phase G) | |
| ADM-015 | `/admin/users` | `src/app/admin/users/page.tsx` | COMPLETE (Phase D) | Users + roles + admin permissions |

## 5. SaaS — Supporting (prefix SUP)

| ID | Route | File | Status | Notes |
|---|---|---|---|---|
| SUP-001 | `/console` | `src/app/console/page.tsx` | COMPLETE | Operator console (moved from / in 93168a7) |
| SUP-002 | `/dev/funnel` | `src/app/dev/funnel/page.tsx` | COMPLETE | Dev-only; excluded from production concerns |
| SUP-003 | `/dev/ui` | `src/app/dev/ui/page.tsx` | COMPLETE | Dev-only component gallery |
| SUP-004 | Global error/loading/not-found | `src/app/{error,global-error,loading,not-found}.tsx` | COMPLETE | Global states |

## 6. PrintEXE — Windows WPF (prefix EXE)

Local copy at `/home/z/PrintEXE` (repo private; push credentials unavailable — see Blockers). Theme system: `Themes/{Tokens,Colors,Components,Converters,Fluent,Light,Dark}.xaml`.

| ID | View | File | Status | Notes |
|---|---|---|---|---|
| EXE-001 | LoginView | `Views/LoginView.xaml` | INVENTORIED | Sign-in window (the screenshot's failing screen — backend now fixed) |
| EXE-002 | MainWindow | `Views/MainWindow.xaml` | INVENTORIED | Shell + navigation |
| EXE-003 | DashboardView | `Views/DashboardView.xaml` | INVENTORIED | |
| EXE-004 | OverviewView | `Views/OverviewView.xaml` | INVENTORIED | |
| EXE-005 | OrdersView | `Views/OrdersView.xaml` | INVENTORIED | |
| EXE-006 | OrderDetailsView | `Views/OrderDetailsView.xaml` | INVENTORIED | |
| EXE-007 | PrintQueueView | `Views/PrintQueueView.xaml` | INVENTORIED | |
| EXE-008 | PrintersView | `Views/PrintersView.xaml` | INVENTORIED | |
| EXE-009 | SyncCenterView | `Views/SyncCenterView.xaml` | INVENTORIED | |
| EXE-010 | DiagnosticsView | `Views/DiagnosticsView.xaml` | INVENTORIED | |
| EXE-011 | SettingsView | `Views/SettingsView.xaml` | INVENTORIED | |
| EXE-012 | DeviceLinkView | `Views/DeviceLinkView.xaml` | INVENTORIED | Pairing / device link |
| EXE-013 | SetupView | `Views/SetupView.xaml` | INVENTORIED | First-run setup |

**PrintEXE blocker:** the repository is private and this sandbox's GitHub token
is scoped to `printshop-saas` only (clone/push to PrintEXE → "Repository not
found"). WPF also cannot compile on Linux. Redesign work requires the Windows
build machine + repo credentials — the local copy is inventoried above and
its theme system (Tokens.xaml/Colors.xaml) already mirrors a token-based
approach, so cross-platform visual alignment is a follow-up for the owner.

---

## 7. Dead / duplicate routes (documented, not removed)

- `/shops/[slug]` (CUS-003) vs `/s/[shopSlug]` (CUS-004): two public shop
  paths — legacy + studio flow. Both live; navigation uses `/s/`.
- `/shop/print-jobs` (SHOP-006): redirects to `/shop/orders` (kept for old links).
- `/shop/printer` (SHOP-008): legacy alias for the printer page.

## 8. Blockers

| Blocker | Impact | Owner action |
|---|---|---|
| Vercel deploys stalled since `d4f06db` (2026-12-05 00:37) — 4 later commits (incl. the login-500 fix `2af93ba` and today's features) pushed but NOT deployed. Local simulation of `vercel-build.sh` passes 100%; production `next build` passes; tsc/tests clean. Cause invisible from this sandbox (no Vercel team access via MCP, token cannot read deployment status). | Production still serves old code with the login 500 bug + no new features | Check Vercel dashboard: build logs, Git integration health, build-minutes quota. Re-deploy latest `main` once unblocked. |
| PrintEXE repo inaccessible (private + token scope) | EXE redesign cannot be pushed | Add PrintEXE access to the sandbox token, or execute the XAML work from the Windows machine. |

## 9. Counts

- SaaS pages: **66** (22 customer, 10 auth, 17 shopkeeper, 15 admin, 4 supporting)
- PrintEXE views: **13** (+8 theme resource dictionaries)
- New pages this overhaul: **1** (`/shop/payment-verification`)
- Fixed this overhaul: Google sign-in shopkeeper onboarding (5 files), dashboard shopless-owner redirect, GET /shops/me paymentMethods echo, Razorpay credential disconnect support.

---

# PAGE-BY-PAGE TRACKER (machine-readable companion)

See `SCREEN-INVENTORY.json` for the structured version with per-page
verification evidence. Current position: **all 66 SaaS pages accounted
for**; PrintEXE views inventoried + blocked (credentials/Windows).

## Execution log (this overhaul)

| Date | Work | Evidence |
|---|---|---|
| 2026-12-05 02:0x | Diagnosed production login 500 (missing Phase D+ schema; silent build-sync failures) | commit 2af93ba + worklog |
| 2026-12-05 02:4x | Google sign-in shopkeeper onboarding fixed (5 files) + E2E verified | commit 136f224; 6/6 API checks + full browser wizard walkthrough |
| 2026-12-05 02:5x | Payment-verification page (NEW) + API fixes; desktop+mobile verified | commit db627f9; VLM review + programmatic clipping check + API-confirmed Razorpay connect/disconnect |
| 2026-12-05 03:0x | Production build verified locally (exit 0); deploy stall identified as Vercel-side | this file §Blockers |
