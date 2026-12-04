# BASELINE AUDIT — PRINTELYX Shopkeeper Experience

Audit date: 2026-12-04 · Auditor: Z.ai Code (design revamp session)
Scope: shopkeeper (owner/operator) surfaces across the codebase available in this
environment. Windows (PrintEXE) and Android repositories were inspected remotely
via the GitHub API for structure only — no Windows CI or device runtime exists in
this sandbox, so WPF/Android claims below are marked accordingly.

## 1. Audited sources

| Surface | Location | Access |
|---|---|---|
| Web shopkeeper portal (pre-revamp) | `src/app/shop/*` (16 routes), `src/components/portal/*`, `src/components/phase5/*`, `src/components/clear/shop-shell*` | Full source, live |
| Web consumer flow | `src/app/s/[shopSlug]/*`, `src/components/studio/*`, `src/components/clear/*` | Full source, live |
| Admin area | `src/app/admin/*` | Full source, live |
| Design system (pre-revamp) | `src/app/globals.css` ("Clear / Skylearn" tokens), `clear.css` | Full source |
| Data layer | `prisma/schema.prisma` (Shop, Order, PrintJob, PrintAgent, Printer, PrinterPath, DeviceCommand, Notification, AuditLog, Customer, PriceRule, Addon…) | Full source |
| Windows PrintEXE | github.com/Arjunyadavsoma/PrintEXE (WPF solution `PrintShopCompanion.sln`, installer/, docs/, HONEST-STATUS.md) | Remote listing only |
| Android app | `android-app/` present in SaaS repo | Listing only |

**Environment limitation (explicit):** this sandbox exposes a single user-visible
route (`/`) and cannot run WPF or Android builds. The revamp therefore delivers
the **web operator console** as the reference implementation of the new design
system, with Windows/Android alignment documented as design contracts.

## 2. Pre-revamp state (shopkeeper web portal)

What existed and worked (verified in source, reused — not replaced):

- Auth-gated `/shop/*` routes: dashboard, orders (+ detail), devices, printers,
  print-jobs, customers, services/pricing, reports, payments, staff, settings,
  walk-in, billing, QR poster.
- Clear `ShopShell`: single-mount shell, mobile top bar + 5-tab bottom nav,
  `lg+` sidebar. Honest notes in `shop/layout.tsx` admit gaps (no tablet rail,
  no sidebar Customers entry, no sign-out in chrome).
- Device pairing + companion API (`/api/v1/companion/*`, `/api/v1/agents/*`,
  `/api/v1/shops/me/devices/*`), printer sync, print queue with lease/retry/
  hold/release/reroute, UPI payment flow, extensive test suites.

Problems found (baseline):

| # | Finding | Evidence |
|---|---|---|
| B1 | Two competing visual languages: consumer "Clear/Skylearn" (sky blue, sun yellow, Atkinson+Nunito, playful radii) reused for the operator portal; professional density was not first-class | `globals.css` header comment, `shop/layout.tsx` uses `ShopShell` |
| B2 | Navigation gaps documented in code: no desktop sidebar Customers, no sign-out in chrome, tablet gets mobile chrome | `shop/layout.tsx` comment block |
| B3 | Badges derived client-side by fetching 200 orders and counting (`shop/layout.tsx`) — fragile, not server aggregates | `shop/layout.tsx` effect |
| B4 | No unified status component: order/payment/job/printer/device states rendered ad hoc per screen | `portal/status-badge.tsx` vs `clear/status-pill.tsx` |
| B5 | Database unusable in this environment (`provider = "postgresql"` vs SQLite `DATABASE_URL`) — no screen could render against real data until fixed | `.env`, `schema.prisma` |
| B6 | No single overview surface combining business metrics + shop-floor health + queue + activity | phase5 dashboard is QR/settings-centric |

## 3. What this revamp changed

- Fixed the datasource mismatch (SQLite) and seeded a full demo dataset
  (`prisma/console-seed.ts`) — every screen now renders against real rows.
- Built a dedicated **operator design system** (`src/components/console/`) with
  steel-blue/blue-violet tokens, 13px dense tables, unified StatusPill across
  6 status families, and a 12-view single-page console at `/`.
- New server layer `/api/console/*` (15 route files) with server-side state
  machines, aggregates (no client-side counting), audit logging on every
  mutation, and honest DeviceCommand lifecycle (nothing pre-claimed).
- Preserved all existing functionality: the legacy `/shop/*` portal, consumer
  flow, admin area and their APIs are untouched.

## 4. Classification per revamp spec

| Area | Status |
|---|---|
| Web shopkeeper console (new) | Implemented + browser-verified (this session) |
| Legacy portal / consumer / admin | Preserved (not regressed; routes untouched) |
| Windows WPF redesign | **Not implemented** — no Windows runtime in sandbox; contract documented in DESIGN-SYSTEM.md §cross-platform |
| Android redesign | **Not implemented** — same limitation; mobile web patterns serve as the reference |
| Production deployment | Owner-gated — nothing deployed, no production data touched |
