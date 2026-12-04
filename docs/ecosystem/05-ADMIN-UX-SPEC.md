# Deliverable 6 — Administrator UX Specification

**Baseline.** Today's admin is a **read-only** platform console (`/admin`: Overview, Analytics, Monitoring, Orders, Shops, Login) behind 3-layer auth (route `withAuth(['admin'])`, access-check obscurity gate, env-credential bootstrap), built on the Square-UI `AppShell`. All 6 admin API routes are GET. The operator console (`/console`) is a separate, role-tiered shop-scoped workspace (14 routes, staff<operator<owner). This spec extends the **admin** console into the platform management interface without duplicating the console's shop-scoped surface.

---

## 1. Navigation (target sidebar)

```
Overview
Shops
Users & Roles          (new)
Devices                (new — cross-shop fleet view)
Printers               (new — cross-shop inventory/health)
Orders                 (existing, read-only)
─ Subscription ─
  Plans                (new)
  Price Book           (new)
  Coupons              (new)
  Campaigns            (new)
  Regional Rules       (new)
  Shop Offers          (new)
  Subscribers          (new)
  Payments             (new)
  Invoices             (new)
  Refunds              (new)
─ Platform ─
Analytics              (existing, extended)
Audit Logs             (existing, extended)
Settings               (new — platform settings)
```

Reuse: existing `AppShell`, admin table patterns, filters, pagination, and the `admin-types.ts` DTO layer. No duplication of `/console` routes — cross-shop admin views hit new `/api/v1/admin/*` endpoints only.

## 2. Dashboard (Overview + Analytics)

**Real metrics only — no fabricated statistics, no seeded production numbers.** Every metric states its methodology on hover ("what counts"):

| Metric | Methodology |
|---|---|
| Total / active shops | count `Shop`; active = `isActive && (order in 30d \|\| agent heartbeat in 7d)` — definition surfaced in UI |
| Connected Windows installations | count `PrintAgent` by kind=PC |
| Online / offline devices | read-side presence tiers (Deliverable 4 §5) |
| Printer count | count `Printer` (enabled) + by status |
| Active subscribers | `ShopSubscription.status IN (active, trialing)` |
| Trial subscribers | status = trialing |
| Past-due | status IN (pending, halted) past due date |
| MRR | sum of normalized monthly amounts of active subscriptions (annual/12, quarterly/3, half-yearly/6) at current snapshot prices — exclude paused/cancelled |
| ARR | MRR × 12 |
| New subscriptions (period) | count createdAt in window |
| Cancellations / churn | cancelled in window ÷ active-at-start (cohort formula shown in UI) |
| Coupon redemptions (period) | count `CouponRedemption` |
| Payment success rate | succeeded payments ÷ attempted in window (from `SubscriptionPayment`) |

Empty states show "No data yet" with the methodology note — never zeros-as-fake-data.

## 3. Subscription management (tabbed area)

Tabs: Overview · Plans · Price Book · Coupons · Campaigns · Regional Rules · Shop Offers · Subscribers · Entitlements · Payments · Invoices · Price History · Audit History.

### 3.1 Plan editor
Left: plan list (status chips draft/published/archived, display order, recommended badge). Right: editor with sections — Identity (internal/public name, slug, description, benefits list editor with ordering), Commercial (frequencies × prices table: list/sale/sale-end; currency; region scope per price), Entitlements (feature matrix from `FeatureDefinition` registry: booleans, numeric quotas, unlimited), Limits (devices/printers/staff), Trial (enabled, days, requires payment method), Lifecycle (upgrade/downgrade rules, renewal policy grandfather|current_published), Scheduling (effectiveFrom for a future version). Actions: Save Draft, Duplicate, Publish (confirmation dialog shows diff vs previous version + affected-cohort count), Archive (blocked if active subscribers would strand — offers migration path), Preview customer-facing card, Version history with diff view.

### 3.2 Coupon builder
Fields: code (generate high-entropy or manual with format validation), type (percentage/fixed), value, min invoice, max discount cap, duration (once / N cycles / until date / lifetime-with-contract), window (start/end), eligibility (plans multi-select, frequencies multi-select, new-subscribers-only / existing-too, shop allowlist, region rules), limits (global redemptions, per-shop), stacking (v1: locked "non-stacking" with explainer), enable/disable toggle. Redemption stats (count, by shop, recent). Danger zone: disable + purge (soft, audit-logged).

### 3.3 Campaign editor
Same eligibility machinery as coupons minus the code (automatic application), plus priority field and "best-single-discount" preview showing which campaign wins for sample shops.

### 3.4 Regional rules
Region scope builder: country / state / city / pincode / service-area picker with the source of truth called out ("matched against the shop's verified address; GPS is never used for billing eligibility").

### 3.5 Shop Offers (shop-specific commercial controls)
Shop picker → grant panel: private coupon, % discount, fixed discount, custom monthly/annual price (creates `ShopContract`), trial extension, complimentary subscription (approved contract required), extra device/printer capacity (entitlement override), feature override. Every grant requires a **reason** (mandatory text) and shows before/after + window; every action audit-logged (admin ID, shop ID, reason, before, after, start, end).

### 3.6 Subscribers
Table: shop, plan+version, state (state machine chip), period end, price snapshot, provider ref, coupons applied, overrides badge. Detail: full history (events, invoices, payments, webhook log), actions: suspend / resume / cancel-now / cancel-at-period-end / extend (grace), each with confirmation + reason + audit. **Refund actions** route through the existing refund service with `Refund` unique-constraint replay protection.

### 3.7 Payments / Invoices / Refunds
Payments: list from `SubscriptionPayment` with provider txn refs, status, method (UPI AutoPay/card/eMandate), attempt/retry timeline. Invoices: generated per charge (integer paise breakdown from the price snapshot), GST fields per Open Decision #2, download (PDF, server-rendered). Refunds: initiate (full/partial), provider ref, status timeline.

## 4. Devices & Printers (fleet views)

Devices: table (shop, name, kind, platform, version, presence tier, last seen, enabled), filters (online/offline/shop/kind), actions: enable/disable, revoke (danger confirmation — requeues jobs, deletes commands), send command (allowlist), rename. Per-device drawer: presence history summary, last error, command history, audit trail. Printers: cross-shop inventory (logical printers + paths), status rollup, filter by shop/status; per-printer: jobs count, health detail. All read paths server-derived (honest presence — "Device offline or not responding", never "PC is off").

## 5. Users & Roles

List platform users (admins), shop owners/operators/staff (via shops). **Admin authorization model** (enforced in backend routes, never by hiding buttons):

| Permission | Grant |
|---|---|
| view_subscriptions, view_payments, view_audit | Admin (read) |
| manage_plans, publish_prices | Admin (plans) — publish is a high-risk action: re-auth (password confirm) + audit |
| manage_coupons, manage_campaigns | Admin (promotions) |
| grant_shop_offers, set_shop_prices | Admin (commercials) — reason mandatory |
| process_refunds, suspend_subscriptions | Admin (billing-ops) — re-auth |
| manage_devices, revoke_devices | Admin (devices) |
| manage_admins, view_audit_log | Super-admin (env-credential bootstrap owner) |

High-risk actions require stronger authorization: step-up re-authentication (password confirm within a short window) — enforced server-side. Role model: v1 ships `admin` + permission flags (additive columns on User or a `PlatformRole` join), extensible to multiple admins later (Open Decision #6).

## 6. Interaction & accessibility standards

Desktop-first, responsive to tablet; dense-but-readable tables (existing Square-UI density); faceted filters + search on every list; consistent confirmation dialogs for dangerous actions (name-the-thing pattern: type the shop slug to revoke); empty states explain + link to creation; skeleton loading; toasts for mutations; keyboard navigable; WCAG 2.2 AA contrast (existing design tokens); audit trail visible next to every commercial entity ("who changed what, when" panel).

## 7. Route/API map (summary — full contracts in Deliverable 8)

All new: `GET/POST /api/v1/admin/subscription/plans`, `PATCH …/plans/[id]` (draft), `POST …/plans/[id]/publish`, `POST …/plans/[id]/archive`, `GET/POST/PATCH …/coupons`, `…/campaigns`, `…/regional-rules`, `GET/POST …/shops/[id]/offers`, `GET …/subscribers`, `POST …/subscribers/[id]/{suspend,resume,cancel,extend}`, `GET …/payments`, `GET …/invoices`, `POST …/refunds`, `GET/POST …/devices/[id]/{enable,disable,revoke,command}`, `GET …/fleet/printers`, `GET …/audit` (extended actions), `GET …/analytics` (extended subscription metrics). Every mutation: permission flag check server-side + re-auth for high-risk + AuditLog with before/after.
