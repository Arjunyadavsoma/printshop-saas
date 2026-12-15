# Deliverable 5 — Subscription Architecture

**Posture.** Greenfield. Today there is no subscription business (Audit §9). This document specifies the full target architecture: concepts, catalogue, pricing, promotions, entitlements, lifecycle, billing integration, and cross-platform consistency. Provider research (Deliverable 3) fixes the two load-bearing decisions up front:

- **Printelyx owns the commercial system of record** (catalogue, prices, coupons, contracts, entitlements). Razorpay is used **only as subscription payment rails** — its plan/offer primitives are too rigid (immutable plans, no customer-specific pricing, offer updates only end-of-cycle) to be the catalogue.
- **Razorpay is the only viable domestic recurring provider** (UPI AutoPay ≤ ₹15,000 frictionless; cards SI; eMandate). Stripe is disqualified for domestic INR recurring (verified). Chargebee/OSS billing are not adopted as catalogue owners.

---

## 1. Separated subscription concepts (purpose & ownership)

| Entity | Purpose | Owner (who authors it) |
|---|---|---|
| `ProductFamily` | Grouping for catalogues (e.g. "Printelyx for Shops") — future add-on families | Platform team |
| `SubscriptionPlan` | A sellable plan (Starter, Pro…): names, description, benefits, badges, display order, status | Platform team |
| `PlanVersion` | **Immutable published commercial terms** of a plan (entitlements + limits + trial config + upgrade rules) — publishing creates a new version | Platform team (publish action) |
| `PlanPrice` | Price point within a version: frequency × currency × region-scope × sale price × effective window | Platform team (part of the version) |
| `PriceBook` (logical) | The set of published PlanPrices at a moment in time | Derived |
| `FeatureDefinition` | Central feature registry (`analytics`, `multi_device`, `printer_limit:N`, …) | Engineering + platform team |
| `PlanEntitlement` | Feature grant inside a PlanVersion (boolean / quota / tier / unlimited) | Platform team (in version) |
| `ShopSubscription` (replaces orphaned `Subscription`) | The shop's live subscription contract: purchased plan **version snapshot**, state machine, period, provider refs | System (checkout/webhooks) |
| `SubscriptionItem` | Line items: base plan + add-ons (future) | System |
| `SubscriptionPriceSnapshot` | Immutable per-line price breakdown at purchase (list/sale/coupon/override/tax/final — integer paise) | System |
| `SubscriptionEntitlementOverride` | Platform-team-granted per-shop entitlement deltas (time-limited or permanent) with reason + audit | Platform team |
| `Coupon` / `PromotionCampaign` / `PromotionEligibilityRule` / `CouponRedemption` | Discount engine (§4) | Platform team |
| `ShopContract` (shop-specific price override) | Negotiated custom prices for a shop (replaces global-plan mutation) | Platform team |
| `SubscriptionPayment` / `SubscriptionInvoice` / `Refund` (reuse) | Money records for subscriptions | System |
| `SubscriptionWebhookEvent` | Durable, idempotent provider event log (mirrors `PaymentEvent` discipline) | System |
| `SubscriptionAuditLog` (or AuditLog actions) | Append-only commercial history | System |

Full Prisma models: Deliverable 8. **Shop-level tenant isolation** on every table; integer minor units (paise) everywhere; **no floats in billing, ever**.

## 2. Configurable product catalogue

Plan editor capabilities (catalogue management UX): create/edit drafts, duplicate, publish (→ new immutable version), archive; per plan: internal name, public name, description, public benefits (ordered list), plan identifier (slug), billing frequencies (monthly/quarterly/half-yearly/yearly — **supported**, prepaid terms, free plans), currency (INR v1), trial configuration (enabled, duration days, requires payment method?), entitlements & limits (device limit, printer limit, staff-account limit, feature booleans/tiers), add-on eligibility, upgrade/downgrade rules, display order, recommended badge, effective date, version history with diff view, customer-facing preview, affected-cohort view (which subscribers are on which version).

**No hard-coded three plans.** The schema supports N plans and custom commercial arrangements (shop contracts). Seed: the four existing tier names (free/starter/pro/enterprise) become the initial four plans — `free` publishes with price 0 so the installed base maps without term changes (Open Decision #3).

## 3. Pricing configuration

- Frequencies: monthly, quarterly, half-yearly (`monthly×6` semantics internally; provider mapping in §6), annual, prepaid terms (N months upfront, no auto-renewal), free plans, free trials (duration in days; Razorpay trials = future `start_at` + ₹5 auto-refunded auth — provider detail).
- Sale pricing: every PlanPrice carries `listAmountPaise` and optional `saleAmountPaise` + `saleEndsAt` — both displayed (list struck through), never conflated.
- Scheduled price changes: a future PlanVersion with `effectiveFrom` — publishing schedules it; renewal-time application (§8) — existing subscribers keep purchased terms by default.
- Shop-specific overrides: `ShopContract` rows (plan version + frequency + custom amount, optional window, approval metadata) — **never** mutate the shared plan.
- Region-specific prices: `PlanPrice.regionScope` (country/state/city/pincode/service-area) matched against the **verified shop address** (`Shop.city/state/pincode` — server-side data, not client-submitted location), GPS explicitly not a billing input (Master Prompt §5.6).
- Amount separation enforced in the snapshot: catalogue price → published price → sale price → coupon discount → shop override → tax → **final payable** (each persisted).

## 4. Promotion & discount engine

Coupon/campaign model supports: percentage (e.g. 20% off), fixed amount (₹200 off), one-time (first invoice only), recurring for N cycles, long-duration (until expiry date), lifetime (contract-bound, platform-team-granted), automatic campaigns (no code), coupon-code campaigns (shopkeeper enters code), private campaigns (selected shops only), regional campaigns, custom negotiated prices (via ShopContract, §3).

Every promotion defines: start/end time, eligible plans + frequencies, eligible shops (allowlist), eligible regions (country/state/city/pincode), new-vs-existing subscriber eligibility, minimum invoice value, maximum discount cap, global redemption limit, per-shop limit, discount duration, stacking behavior (v1: **non-stacking** — one discount per invoice; stacking rules deferred), priority, pause/revoke (halts *future* redemptions; issued terms unchanged).

`CouponRedemption` enforces limits transactionally (`@@unique([couponId, shopId])` for per-shop-once; counters with conditional updates for global limits — same pattern as rev allocation). **Coupon enumeration resistance:** invalid codes return generic responses; rate limits on validation; codes are high-entropy generated (no sequential codes).

## 5. Deterministic pricing precedence (the algorithm, testable)

```
resolvePrice(shopId, planVersionId, frequency, couponCode?):
 1. Load published PlanVersion (must be published & not archived)
 2. Resolve PlanPrice for (version, frequency, currency, region match on verified shop address)
 3. base = sale ?? list
 4. If an approved ShopContract covers (shop, plan, frequency) and is active → base = contract amount (contract WINS over catalogue; record source)
 5. Evaluate eligible automatic campaigns (region/shop/new-vs-existing/redemption caps) → best single candidate by priority
 6. If couponCode: validate (exists, active, window, eligibility, caps) → candidate by priority
 7. Choose ONE discount (v1 non-stacking): highest priority, tie → largest discount, tie → contract-defined
 8. discountAmount = min(cap, pct×base or fixed), floor at ₹0, never below minimum invoice
 9. tax = computeTax(base − discount, shop billing profile)   [GST rules — Open Decision #2]
10. final = base − discount + tax (integer paise)
11. Persist SubscriptionPriceSnapshot {breakdown steps} — the ONLY price the client ever sees or pays
```

**Invariants:** never trust a client-supplied amount; the same server-side result is returned to web, Windows, and Android (`GET /api/v1/subscriptions/quote`); identical inputs ⇒ identical outputs (pure function of DB state + now()); every step recorded for auditability. Tests: property-based (invariants) + table-driven (matrix from §4).

## 6. Billing & payment architecture

### 6.1 Provider abstraction

New `SubscriptionPaymentProvider` interface (in `@platform/core/interfaces`, adapter in `packages/adapters`) — the existing `PaymentAdapter` (one-shot orders) is untouched:

```
createSubscriptionCheckout(ctx) → { providerSubscriptionId, checkoutUrl/shortUrl, nextAction }
fetchSubscriptionState(providerSubscriptionId) → normalized state
cancelSubscription / updatePaymentMethodLinks / (update plan — cards only per provider)
verifyWebhook(rawBody, headers) → { eventId, type, payload }
```

v1 adapter: **Razorpay** (keys via platform-level encrypted credentials — subscriptions bill the *platform*, not the shop, unlike one-shot order payments which are shop-direct; note this reverses the existing per-shop credential model — flagged in Open Decision #4). Mapping: our `PlanVersion+frequency` → a Razorpay plan created at checkout time (Razorpay plans are immutable — a new PlanVersion naturally maps to a new Razorpay plan; cache the mapping in `SubscriptionPlan.providerPlanRef`), amount must match our server-computed price (fail-closed if the provider rejects a mismatched amount); our `ShopSubscription` ↔ `providerSubscriptionId`; **our system remains the commercial record** — Razorpay state is reconciled, not trusted blindly.

### 6.2 Payment lifecycle

`checkout_initiated → mandate/first-payment pending (authenticated) → active → (renewal: pending → charged | failed → retry T+1/T+2/T+3 → halted) → suspended → recovered | cancelled | completed | expired`. Trial: `trialing` (future start) → first charge at period start. Prepaid term: `active` until `currentPeriodEnd` then `expired` (renewal is a new checkout — no mandate needed; this is the >₹15,000-frictionless fallback and the no-mandate fallback).

Grace & dunning: configurable grace period (default 7 days — matches existing `entitlements.ts` grace) on `pending`/`halted`; suspension restricts entitlements to a defined floor (Master Prompt §6.4) while **preserving account, shop, orders, devices, printers, local encrypted queues — never deleting data, never killing in-flight physical prints**; platform-team override with audit; renewal route surfaced everywhere.

### 6.3 Webhook reliability (mirrors the proven one-shot core)

Signature verification (timing-safe, raw body) → durable `SubscriptionWebhookEvent` with `@@unique(provider, eventId)` → idempotent processing (unique constraint catch → skip) → out-of-order tolerance (state machine transitions are conditional updates; stale events skipped with reason) → duplicate delivery absorbed → reconciliation cron (extend `/api/v1/cron/reconcile-payments` or a sibling `reconcile-subscriptions`) polls provider state for subscriptions stuck in `pending` → failed-event dead-lettering (status + errorMessage + retry counter, like `WebhookInbox`) → operational counters on the platform dashboard. **Never** activate from frontend redirects (checkout return URL only renders status; activation happens on verified webhook or server-side state fetch).

### 6.4 India compliance design points

UPI AutoPay mandate registration at checkout (first transaction AFA); debits ≤ ₹15,000 frictionless (plan design constraint); pre-debit notifications are provider/bank-side (Razorpay sends bank SMS; we additionally send in-app/Windows notification — belt & braces); mandate modification/cancellation surfaces (customer can pause/cancel UPI subs in their UPI app — we must handle `subscription.cancelled` webhooks for customer-initiated cancellations); variable-amount mandates avoided in v1 (fixed plan prices only); GST invoices — see Open Decision #2.

## 7. Entitlement engine (expansion of the shipped seed)

Current: 4 hard-coded tiers → feature booleans, fail-closed, 4 enforced chokepoints. Target: same fail-closed philosophy, generalized:

```
resolve(shopId) = PlanEntitlement(version)  +  Add-on entitlements (future)
              +  SubscriptionEntitlementOverride (time-windowed)
              → EffectiveEntitlements { features: Map<string, boolean|number|'unlimited'>, state }
```

Enforced server-side at real chokepoints (additive, each with fail-closed default and an honest upsell response, not a bare 403): analytics, reports, shop-snapshot analytics block, **device count (register/pair — exists)**, **printer count (printers/sync)**, **staff accounts (staff invite)**, queue depth limits, retention window, future: advanced pricing, priority support. Website/Windows/Android may cache entitlement snapshots (heartbeat already carries `syncHint`; add `entitlementsRev` + include in `shop-snapshot`) but **cannot grant access** — the server is authoritative on every mutation and on every gated read.

Expiration policy (Master Prompt §6.4): preserve everything; restrict only entitlement-defined features; display renewal route; platform-team override with audit; configurable grace periods (plan-level + platform default).

## 8. Plan & price versioning (immutability rules)

- Draft edits affect nobody. Publishing snapshots a new `PlanVersion` (+ its `PlanPrice` rows) — immutable thereafter.
- New subscribers buy the current published version. Existing subscribers keep `SubscriptionPriceSnapshot` terms **by default**.
- Price changes roll out at renewal: a scheduled future version becomes the renewal price for subscribers on older versions **only if** the plan's `renewalPolicy = current_published` (default `grandfather` — opt-in migration). Explicit migration (moving a cohort to a new version) is a platform-team action with affected-cohort preview, confirmation, and audit (Master Prompt §5.8).
- Historical invoices never recomputed. All changes auditable.

## 9. Add-ons (future-ready design, minimal v1)

`SubscriptionItem` supports `kind: PLAN | ADDON`; the catalogue reserves add-on product entries (extra device seats, extra printers, staff seats, extended retention, priority support). v1 ships the **data model + entitlement resolution** so add-ons are additive later without migration of the core. Device/printer/staff add-ons are quota top-ups resolved by the same entitlement engine.

## 10. Cross-platform consistency (the contract)

One API, three clients: `GET /api/v1/subscriptions/me` (status, plan, entitlements, renewal), `GET /api/v1/subscriptions/plans` (catalogue + eligibility-filtered offers), `POST /api/v1/subscriptions/quote` (server-computed price), `POST /api/v1/subscriptions/checkout` (initiate), webhook-driven state, `GET /api/v1/subscriptions/invoices`. PrintEXE consumes the same endpoints (it already has an account-JWT path) plus the `shop-snapshot` block; **no discount math in C# or TypeScript clients, ever**. Provider secret credentials never leave the server (Windows sees none of them).
