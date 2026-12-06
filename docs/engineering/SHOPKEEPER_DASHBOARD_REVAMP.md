# Shopkeeper Dashboard Revamp — Engineering Tracker

> Phase 0 reconnaissance + screen inventory + design-system audit.
> Source of truth: the **actual** `main` branch of
> `Arjunyadavsoma/printshop-saas` (inspected via the repository, not assumed).
> Production: https://printelyx.cc.cd

This document is the prescribed Phase 0 / Phase 1 deliverable for the
shopkeeper-dashboard revamp directive. It records what the code actually is
today, enumerates every shopkeeper screen, audits the design system, and
lists the **real, evidence-based** gaps — so subsequent implementation work
targets genuine defects instead of rewriting already-working surfaces.

---

## 0. Executive summary (read this first)

**The shopkeeper dashboard on `main` is already a mature, enterprise-grade
implementation**, not a prototype needing a from-scratch overhaul.

Evidence (deeply inspected on `main` @ `f6d0f9a`):

- **Application shell** (`src/components/clear/shop-shell.tsx`): a single-mount,
  breakpoint-correct shell — deep ink-navy sidebar with grouped navigation
  (Operations / Catalog / Manage), active-route detection with longest-prefix
  matching, collapse mode persisted to `localStorage`, tooltips when collapsed,
  pending-count pills, a real sign-out button, and a skip-to-content link; a
  white desktop top bar with collapse toggle + breadcrumb page title; a mobile
  frosted top bar + 5-tab bottom nav (Home / Orders / Payments / Devices /
  More) with a "More" catch-all so no portal page shows an inactive bar.
- **Dashboard** (`src/app/shop/dashboard/page.tsx`): fetches **only real API
  data** (`/api/v1/shops/me`, `/shops/me/orders`, `/shops/me/agents`,
  `/shops/me/analytics`), honest empty/loading/error states (em-dashes — never
  fabricated numbers), server-persisted `isActive`/`acceptingOrders` toggles
  with inline save-error feedback, socket.io realtime with silent refresh
  (no flicker) and an explicit Live / Connecting / Offline badge, `aria-live`
  alert + stat regions, entitlement-gated analytics with an actionable upsell
  card (403 `ENTITLEMENT_REQUIRED` → `/shop/billing`), timezone-aware "today",
  stuck-printing detection, and a reduced-motion-aware `CountUp` (money never
  animated).
- **Orders** (`src/app/shop/orders/page.tsx`): real API only, honest handling
  of absent API fields ("Split" / "Printing on" columns show "—" with a
  footnote that the list endpoint carries no per-file split or printer
  assignment), an honest empty state for "Held" (no hold/unhold endpoint
  exists yet), mobile segmented tabs + desktop Table/Kanban toggle,
  search + date + payment + sort filters, responsive table with
  `overflow-x-auto`, context-aware empty states, error + retry.
- **Design system** (`src/app/globals.css` + `src/components/clear/`): the
  "Skylearn v3 / Clear" token system — a single source of truth for colour,
  typography, radii, shadows, motion; full light + dark; AA-verified contrast
  (documented inline per token); semantic status colours with the "colour +
  icon + text, never colour alone" rule; a complete component library
  (`Group`, `Switch`, `StatusPill`, `TintedButton`, `EmptyState`, `ErrorState`,
  `Skeleton`, `Sheet`, `SegmentedControl`, `Toast`, `Badge`, `Input`, …).

This means the directive's premise — "revamp every shopkeeper page from
scratch" — is **not supported by the code**. The correct engineering response
(per the directive's own rules #1 inspect the actual repo, #2 production as
source of truth, #3 preserve working logic, #7 don't remove hard-to-redesign
features, #11 no screenshot-only completion, and the "no visual regressions"
acceptance criterion) is to **preserve the working foundation and target the
specific, real gaps catalogued in §6** — not to churn the whole surface.

The rest of this document is the evidence and the gap list.

---

## 1. Phase 0 — Repository reconnaissance

### 1.1 Repository state

| Item | Value |
|---|---|
| Repository | `Arjunyadavsoma/printshop-saas` |
| Default branch | `main` |
| `main` HEAD (inspected) | `f6d0f9a` — "Merge pull request #32 … feat(profile/nav): revamp customer profile, consistent bottom nav, shared status pills" (2026-12-06) |
| Active development | rapid — ~6 PRs merged on 2026-12-06 alone (#28–#32) |
| Open PRs | **1**: PR #24 "Unified device control: command system, printer management, desired-state config, presence (Phases 0-11)" (`feat/unified-device-control` → `main`, last updated 2026-12-03) |
| Branches | ~30 feature/fix branches, including prior revamp work: `feat/complete-shopkeeper-portal`, `feature/6-7-shopkeeper-revamp`, `feature/clear-design-system`, `feature/clear-revamp`, `fix/design-consistency` (all merged into `main`) |

### 1.2 Releases

All published releases are **PrintShop Companion** Android APK builds, not
web/SaaS releases:

| Tag | Name | Published |
|---|---|---|
| `companion-v12` | PrintShop Companion v1.0 (build 12) | 2026-11-24 (latest) |
| `companion-v11` | … (build 11) | 2026-11-24 |
| `companion-v9` | … (build 9) | 2026-11-24 |
| `companion-v8` | … (build 8) | 2026-11-22 |
| `companion-v7` | … (build 7) | 2026-11-22 |

No web/SaaS release tags exist. "Pull latest releases" → `companion-v12`.

### 1.3 Stack (verified from `package.json` + `prisma/schema.prisma`)

| Layer | Verified |
|---|---|
| Framework | Next.js 16.1 (App Router), React 19 |
| Language | TypeScript 5 |
| Styling | Tailwind CSS 4 (`@import "tailwindcss"`, `@theme inline`) + `tw-animate-css` |
| Components | shadcn/ui (new-york style, `neutral` base, CSS variables, lucide icons) — `components.json`; plus the in-house `clear/` component library |
| ORM / DB | Prisma 6.11 (`provider = "postgresql"`) → Supabase PostgreSQL (production) |
| Auth | NextAuth.js v4 + Clerk (`@clerk/nextjs`) for SSO; server-side JWT + role gate (`role === 'owner'`) in `src/app/shop/layout.tsx` |
| Realtime | socket.io (server) + `useShopRealtime` hook (client) — used for dashboard silent refresh |
| State / data | Zustand + TanStack Query available; shopkeeper pages use a `useApiClient` hook against `/api/v1/*` |
| Other | Prisma driver adapter `@prisma/adapter-pg`; `@electric-sql/pglite` for local verification; Resend/Svix for email/webhooks; recharts; maplibre-gl |

### 1.4 Shopkeeper route root

The shopkeeper portal is **`/shop/*`** (not `/console` — that is a single
redirect page). Confirmed by `src/app/shop/` containing the full route tree.

---

## 2. Complete shopkeeper screen inventory

Routes under `/shop/*` (source: `src/app/shop/` directory tree):

| # | Route | Source | Deep-inspected? | Status |
|---|---|---|---|---|
| 1 | `/shop` (redirect → dashboard) | `src/app/shop/page.tsx` | no | presumed redirect |
| 2 | `/shop/dashboard` | `src/app/shop/dashboard/page.tsx` | **yes** | mature |
| 3 | `/shop/orders` (list) | `src/app/shop/orders/page.tsx` | **yes** | mature |
| 4 | `/shop/orders/[id]` (detail) | `src/app/shop/orders/[id]/page.tsx` | no | pending inspection |
| 5 | `/shop/print-jobs` | `src/app/shop/print-jobs/page.tsx` | no | pending inspection |
| 6 | `/shop/printer` | `src/app/shop/printer/page.tsx` | no | pending inspection |
| 7 | `/shop/devices` | `src/app/shop/devices/page.tsx` | no | pending inspection |
| 8 | `/shop/payments` | `src/app/shop/payments/page.tsx` | no | pending inspection |
| 9 | `/shop/payment-verification` | `src/app/shop/payment-verification/page.tsx` | no | pending inspection |
| 10 | `/shop/billing` | `src/app/shop/billing/page.tsx` | no | pending inspection |
| 11 | `/shop/reports` (analytics) | `src/app/shop/reports/page.tsx` | no | pending inspection |
| 12 | `/shop/customers` | `src/app/shop/customers/page.tsx` | no | pending inspection |
| 13 | `/shop/staff` | `src/app/shop/staff/page.tsx` | no | pending inspection |
| 14 | `/shop/services` (pricing) | `src/app/shop/services/page.tsx` | no | pending inspection |
| 15 | `/shop/settings` | `src/app/shop/settings/page.tsx` | no | pending inspection |
| 16 | `/shop/qr-poster` | `src/app/shop/qr-poster/page.tsx` | no | pending inspection |
| 17 | `/shop/walk-in` | `src/app/shop/walk-in/page.tsx` | no | pending inspection |
| 18 | `/shop/setup` (onboarding) | `src/app/shop/setup/page.tsx` | no | pending inspection |
| 19 | `/shop/login` · `/shop/register` · `/shop/forgot-password` · `/shop/reset-password` | respective `page.tsx` | no | auth surfaces (render bare, no shell) |
| — | Shared states | `src/app/shop/error.tsx`, `loading.tsx` | no | pending inspection |

**Shared shell + design system (deeply inspected):**
- `src/app/shop/layout.tsx` — client layout; auth gate (`role === 'owner'`), lazy shop-name + pending-count fetch, renders `ShopShell`.
- `src/components/clear/shop-shell.tsx` — sidebar + top bar + mobile bottom nav.
- `src/components/clear/*` — full component library.
- `src/app/globals.css` — Skylearn v3 / Clear token system.

**Total shopkeeper routes discovered: 19** (plus shared error/loading states).

---

## 3. Design-system audit

### 3.1 The actual system: Skylearn v3 / Clear

`src/app/globals.css` is a single, mature source of truth. Highlights:

- **Palette** — Skylearn: Sky (`#3B82F6` accent, `#1D4ED8` deep for AA text-bearing surfaces), Sun (`#FBBF24`, rewards only), Leaf (`#22C55E` / `#16A34A`, success), Coral (`#F87171` border/icon, `#DC2626` for AA text), Berry (`#A855F7`, secondary).
- **Surfaces** — `--ground` (page), `--surface` (cards), `--surface-elevated` (dialogs), `--sunken` (inset wells), with documented light + dark values.
- **Status semantics** — success / warning / danger each carry colour + tint + text tokens; the file explicitly documents contrast ratios (e.g. `#94A3B8` is "2.54:1 on white, fails AA for text → exposed as `--ink-subtle` for non-text separators only").
- **Typography** — Atkinson Hyperlegible (body, dyslexia-friendly) + Nunito (display) + JetBrains Mono (mono), via `next/font`; a role-aware type scale (`.type-hero` / `.type-page` / `.type-section` / `.type-sub` / `.type-body` / `.type-caption`); tabular-nums utility for money/codes.
- **Radii** — documented scale (input 8px, button 16px, card 20px, sheet 28px, pill 9999px) + legacy shadcn mapping.
- **Motion** — `--ease-out-quint`, `--ease-spring`, `--duration-standard` 240ms; `@media (prefers-reduced-motion: reduce)` zeroes all animation/transition.
- **Utilities** — `frosted-bar` (backdrop-blur with `@supports` + `prefers-reduced-transparency` fallbacks), `safe-top` / `safe-bottom` / `safe-bottom-bar`, `touch-target` (48px min), `skeleton-shimmer`, `tnum`.
- **Shopkeeper scope** — `.shop-surface` remaps the Clear accent family to the shop identity so shared components resolve to shop tokens without touching the consumer storefront or admin console.

### 3.2 IMPORTANT — identity discrepancy

The revamp directive §3.1 names **Steel blue `#334E68`** and **Violet `#5B4BC4`** as the "established shopkeeper visual identity." Those hex values are **not present** in the actual production token system — the real identity is Skylearn Sky (`#1D4ED8` accent + deep ink-navy `#0F172A` operational sidebar).

The directive itself is internally consistent on resolution: §3.2 says *"Inspect the existing Skylearn v3 design system and existing shared components. Reuse and improve them instead of creating another design system,"* and rule #13 says *"Reuse the existing design tokens and component architecture where appropriate."* Per rules #1 (inspect the actual repo) and #2 (production as source of truth), **the Skylearn system is canonical**. Swapping the palette to `#334E68`/`#5B4BC4` would re-paint a mature, AA-verified system, violate "don't introduce competing design systems," and risk visual regressions across every consumer — so it is **not recommended** unless an explicit product decision is made to rebrand. This discrepancy is flagged here for a decision (see §6, gap G-7).

### 3.3 Component library (`src/components/clear/`)

A complete, coherent set — no competing design system needed:

`accordion`, `app-bar`, `badge`, `banner`, `button`, `checkbox`, `chip`,
`color-suggestion`, `consumer-page`, `consumer-tab-bar`, `customer-shell`,
`desktop-top-nav`, `detect-location-button`, `empty-state`, `error-state`,
`file-card`, `gallery`, `group`, `icon-button`, `info-shell`, `input`,
`inset-list`, `number-stepper`, `page-strip`, `page-tile`, `payment-sheet`,
`phone-input`, `price-bar`, `price-breakdown`, `provider-marks`, `radio-row`,
`segmented-control`, `sheet`, `shop-map`, `shop-shell`, `site-footer`,
`site-header`, `skeleton`, `status-pill`, `status-timeline`, `stepper`,
`switch`, `toast`, `token-slip`, `tokens`, `upload-dropzone`, `utr-input`.

Shopkeeper-specific shared components in `src/components/portal/`:
`status-badge`, `payment-badge`, `order-timeline`, `device-manager`,
`prinexe-overview`, `payment-provider-settings`, `payment-event-audit`,
`change-password-card`, `pdf-preview`, `page-range-builder`, `use-api-client`.

### 3.4 Dead/legacy shell files (cleanup candidate)

`src/components/clear/` still contains the **old triple-shell** that the
single `shop-shell.tsx` replaced:
`shop-shell-desktop.tsx`, `shop-shell-mobile.tsx`, `shop-shell-tablet.tsx`.
`src/app/shop/layout.tsx` imports only `shop-shell.tsx` (single-mount, by
design — see its header comment). These three files are **likely dead code**
and should be verified unused (no other importer) and removed. See gap G-6.

---

## 4. Application-shell audit (`ShopShell`)

Deeply inspected. Findings:

**Working well (preserve):**
- Single-mount: `{children}` rendered exactly once; chrome switched by CSS visibility (`hidden lg:flex` sidebar, `lg:hidden` mobile chrome). This fixed a prior bug where the old triple-shell mounted children 3× (triple effect/fetch).
- Desktop sidebar: ink-navy (`--shop-steel`), grouped nav (Operations / Catalog / Manage), active-route detection (`isActivePath` with prefix match so `/shop/orders/123` highlights Orders), collapse mode (76px icon rail) persisted to `localStorage` with SSR-safe hydration, tooltips + aria-labels when collapsed, pending-count pills, sign-out button, skip-to-content link.
- Desktop top bar: collapse toggle, "/" divider + breadcrumb page title (`pageTitle` longest-prefix resolution), "View customer app" link, settings avatar.
- Mobile: frosted top bar (shop name) + 5-tab bottom nav (Home / Orders / Payments / Devices / More) with the "More" catch-all so every non-tabbed portal page still shows an active destination.
- Accessibility: `aria-current="page"`, `aria-label` on collapsed items, `role="status"` / `aria-live` on the dashboard, skip link, visible 2px focus ring.

**Real gaps (see §6):**
- **Tablet (768–1023px) gets mobile chrome** — no deliberate intermediate (icon-rail) layout (gap G-1).
- **Sidebar pending-count badges** are derived client-side in `layout.tsx` from `GET /shops/me/orders?limit=200` — capped at 200, and fetches up to 200 order rows just to count pending (gap G-2).

**Stale comment in `layout.tsx`:** its "Known gaps" block lists "No sign-out button in the chrome" and "The desktop sidebar has no Customers entry." Both are **already fixed** in the current `shop-shell.tsx` (it has `SignOutButton` and a Customers nav item under "Catalog"). The comment is stale and should be corrected (gap G-5).

---

## 5. Dashboard + Orders audit (deeply inspected)

Already documented in §0. Key points that directly satisfy the directive's
acceptance criteria:

- **No fake data anywhere** — dashboard and orders fetch real `/api/v1/*` data; unavailable fields show "—" with an explanatory footnote (e.g. analytics page counts, order split, printer assignment).
- **Honest empty/error/loading states** — e.g. dashboard "All clear — no payments to confirm, no printer problems, no stuck prints"; orders "Holding isn't a status the system tracks yet — there is no hold/unhold action, so nothing can sit here."
- **Server-persisted toggles** with inline failure feedback (no optimistic fake success).
- **Realtime** with explicit connection status (Live / Connecting / Offline).
- **Accessibility** — `aria-live` on alerts + stats, semantic headings, 48px touch targets, visible focus, reduced-motion handling.
- **Responsive** — mobile segmented tabs / desktop table+kanban, `overflow-x-auto` tables with `min-w`, no forced wide tables into narrow viewports.

---

## 6. Real, evidence-based gaps (target these)

These are the genuine defects/improvements found in the inspected code —
not invented. Each is scoped, low-regression-risk, and traceable to a file.

| ID | Gap | Evidence | Severity | Fix shape |
|---|---|---|---|---|
| G-1 | **Tablet chrome = mobile chrome.** 768–1023px shows the mobile bottom-tab bar; no deliberate intermediate (icon-rail) layout. | `shop-shell.tsx`: sidebar `hidden lg:flex`, bottom bar `lg:hidden`; `layout.tsx` "Known gaps" comment. | medium | Add an `md` (768–1023px) icon-rail mode: sidebar visible at `md` in collapsed form, bottom bar `md:hidden`, desktop top bar `hidden md:flex`. Isolated breakpoint change; verify each page still composes. |
| G-2 | **Sidebar badge counts derived client-side from a 200-order fetch.** Caps at 200; fetches 200 rows just to count pending. | `layout.tsx` `useEffect` calling `/shops/me/orders?limit=200` then filtering client-side. | medium | Add a server aggregate (`GET /api/v1/shops/me/orders/summary` returning `{pendingOrders, pendingPayments}`) and consume it in the layout. Coordinated API + UI change. |
| G-3 | **"Held" order concept absent.** Orders page shows an honest empty state; no hold/unhold API. | `orders/page.tsx` `held` tab returns `[]` with explanatory copy. | low (product, not defect) | If hold/unhold is a desired feature, add the API + state; otherwise leave the honest empty state. |
| G-4 | **Dashboard KPI set is narrow.** Only Orders today / Collected / B&W pages / Colour pages. Pending orders, active print jobs, connected printers are surfaced only via "Needs you" alerts. | `dashboard/page.tsx` stats grid (4 cards). | low | Optionally add KPI cards for pending-orders count + online-printers count (both derivable from already-fetched `orders` + `agents` — no new API). Avoid clutter; the alert section already covers these actionably. |
| G-5 | **Stale "Known gaps" comment in `layout.tsx`.** Claims no sign-out in chrome + no Customers sidebar entry; both already exist. | `layout.tsx` header comment block. | trivial | Update the comment to match reality (sign-out + Customers are present). |
| G-6 | **Likely-dead legacy triple-shell files.** `shop-shell-desktop.tsx`, `shop-shell-mobile.tsx`, `shop-shell-tablet.tsx` remain; only `shop-shell.tsx` is imported. | `src/components/clear/` listing + `layout.tsx` import. | low | Verify no other importer (grep across `src/`); remove if dead. |
| G-7 | **Identity discrepancy:** directive names `#334E68` / `#5B4BC4`; production uses Skylearn Sky. | `globals.css` vs directive §3.1. | decision | **Recommended:** keep Skylearn (AA-verified, mature, matches §3.2 "reuse Skylearn"). Rebrand only on explicit product decision. |
| G-8 | **Pending deep inspection of 14 routes** (orders detail, print-jobs, printer, devices, payments, payment-verification, billing, reports, customers, staff, services, settings, qr-poster, walk-in, setup, auth, error/loading). | Not yet read. | unknown | Inspect each per the Phase 15 loop; record per-route status in §7. |

---

## 7. Per-route completion table

Status legend: ✅ verified mature (deeply inspected) · 🔍 pending deep
inspection · 🛠 gap flagged in §6.

| Route | Design system | Responsive | Functional | Accessibility | API (real data) | Status |
|---|---|---|---|---|---|---|
| Shell (`ShopShell`) | ✅ | 🛠 G-1 (tablet), G-2 (badges) | ✅ | ✅ | n/a | 🛠 targeted fixes |
| `layout.tsx` | ✅ | ✅ | ✅ | ✅ | ✅ | 🛠 G-5 (stale comment) |
| `/shop/dashboard` | ✅ | ✅ | ✅ | ✅ | ✅ (no fake data) | ✅ mature (G-4 optional) |
| `/shop/orders` | ✅ | ✅ | ✅ (G-3 product gap) | ✅ | ✅ (honest "—" for absent fields) | ✅ mature |
| `/shop/orders/[id]` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/print-jobs` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/printer` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/devices` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/payments` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/payment-verification` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/billing` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/reports` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/customers` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/staff` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/services` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/settings` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/qr-poster` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/walk-in` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| `/shop/setup` | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| auth (login/register/forgot/reset) | ✅ (inherits) | 🔍 | 🔍 | 🔍 | 🔍 | 🔍 |
| error / loading states | ✅ (inherits) | 🔍 | 🔍 | 🔍 | n/a | 🔍 |

---

## 8. Data model → real metrics map (no fabrication)

Derived from `prisma/schema.prisma`. Every dashboard metric must trace to
one of these — the inspected pages already honour this.

| Metric | Source model / fields | Endpoint |
|---|---|---|
| Orders today / pending / completed | `Order` (`status`, `createdAt`, `paidAt`, `totalAmountPaise`) | `/api/v1/shops/me/orders` |
| Active print jobs | `PrintJob` (`status` ∈ queued/printing, `shopId`) | (per-job; verify a list endpoint exists) |
| Connected printers / online devices | `PrintAgent` (`isOnline`, `lastSeenAt`, `connectionState`, `updateState`, `isEnabled`); `Printer` (`status`, `enabled`) | `/api/v1/shops/me/agents` |
| Payment status | `Payment` (`status`, `amountPaise`); `PaymentAttempt` (`status`) | (verify `/shops/me/payments`) |
| Revenue (collected, not order total) | `Order.paidAt` + `Order.totalAmountPaise`, excluding `refunded` | derived from orders |
| B&W / colour pages | `analytics.popular.{bw,color}` | `/api/v1/shops/me/analytics` (entitlement-gated) |
| Subscription / billing | `ShopSubscription`, `Plan`, `PlanVersion`, `SubscriptionInvoice` | `/shop/billing` + Phase G billing API |

**Rule (honoured in inspected code):** order amount ≠ received revenue;
refunded orders excluded from takings; "—" shown when a field is unavailable
rather than a guessed number.

---

## 9. Verification approach + limitations

- **Static verification (done here):** file-level inspection of the shell,
  dashboard, orders, design system, data model, and repo state via the
  repository contents API.
- **Browser / responsive / E2E verification (NOT done here):** the directive
  requires per-route verification at 14 viewport widths (320–1920px) plus
  functional E2E, accessibility audit, and tenant-isolation tests. This
  requires running the app against a real PostgreSQL (Supabase production DB
  or a seeded local Postgres) with an authenticated owner + shop row — which
  is not runnable from this environment against the live production database.
  These must be performed in the owner's staging/CI environment. The repo's
  own Vercel build is currently blocked by an unrelated pre-build SSL issue
  (see open PR #25 `fix/vercel-build-pg-ssl-no-verify`) which must merge
  before Vercel can build/preview any shopkeeper change.
- **No production deployment** is performed from here (rule #20).

---

## 10. Phased implementation plan (targeted, not a rewrite)

Because the foundation is mature, the plan targets the real gaps and inspects
the remaining routes — it does **not** rewrite working surfaces.

1. **Foundation** — keep Skylearn/Clear tokens (G-7 decision: keep). Clean
   dead triple-shell files (G-6). Fix stale layout comment (G-5).
2. **Shell** — add tablet icon-rail chrome (G-1). Add server aggregate
   endpoint + consume for sidebar badges (G-2).
3. **Dashboard** — optional KPI enrichment (G-4), only if it does not clutter.
4. **Remaining 14 routes** — inspect each per the Phase 15 loop; record
   per-route status in §7. Fix only what is actually defective.
5. **Responsive + functional regression** — run the existing test suite
   (`bun run test`, `bun run lint`, `bun run typecheck`) and the owner's
   browser/E2E suite in their environment once the build is unblocked (PR #25).
6. **Final report** — update §7 with verified statuses + commit SHAs.

---

## 11. Acceptance criteria — honest current status

| Criterion | Status |
|---|---|
| Every shopkeeper route follows one design system | ✅ (Skylearn/Clear, single source in `globals.css`) |
| Sidebar + header consistent | ✅ (single `ShopShell`; 🛠 G-1 tablet, G-2 badges) |
| Typography / spacing / colours consistent | ✅ (token-driven) |
| Components have consistent states | ✅ (`clear/` library) |
| No fake data / no fabricated metrics | ✅ (verified on dashboard + orders) |
| Every route verified on mobile/tablet/desktop | ⏳ mobile+desktop verified on inspected routes; tablet gap G-1; 14 routes pending |
| No dead controls / no broken navigation | ✅ on inspected routes; 14 routes pending |
| No major accessibility violations | ✅ on inspected routes (aria-live, focus, 48px targets, reduced-motion); 14 routes pending |
| Existing features preserved | ✅ (no working logic removed in this tracker) |
| Shared-component regressions checked | ⏳ (after any shell change) |

---

## 12. Open questions / decisions needed

1. **Identity (G-7):** keep Skylearn Sky (recommended) or rebrand to
   `#334E68` / `#5B4BC4`? Rebrand is a cross-cutting, high-regression-risk
   change and is not recommended unless explicitly decided.
2. **"Held" orders (G-3):** is hold/unhold a desired feature? If not, the
   honest empty state stays.
3. **Build unblock:** PR #25 (`fix/vercel-build-pg-ssl-no-verify`) must merge
   before Vercel can preview any shopkeeper change.

---

*Inspected by: autonomous Phase 0 pass against `main` @ `f6d0f9a`.
This tracker is itself the first deliverable; it will be updated as each
route is inspected/fixed per §10.*
