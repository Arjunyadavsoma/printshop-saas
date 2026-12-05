# PRINTELYX Unified Device Ecosystem — Stage 2 Implementation Log

**Phase-by-phase record of the Stage-2 implementation (Phases 0, B–J of
docs/ecosystem/09-IMPLEMENTATION-ROADMAP.md), written from the actual git
history.** Every "Verified" line below is quoted from the real commit
message — nothing here is invented. Status vocabulary:

- **SHIPPED** — merged to `main`, verified per the cited evidence.
- **SHIPPED WITH LIMITS** — merged and verified, with a documented,
  deliberate deviation (listed under "Deferred / known-limited").
- **PENDING (external)** — work that lives outside this repository (the
  PrintEXE companion repo / Razorpay business actions) and cannot be
  verified from here.

---

## Phase 0 — Pre-flight repairs

**Commit `ac5536d` — `fix(phase-0): password reset/change revokes sessions + timing-safe access-check`**

**What was built**
- `src/lib/auth/refresh-token-store.ts` — `revokeAllForUser(userId)` (DB scoped delete; cache fallback 0).
- `src/lib/auth/jwt-auth.adapter.ts` — `revokeAllRefreshTokensForUser`.
- `src/app/api/v1/auth/reset-password/route.ts` — revokes every live refresh token after a successful reset; the count lands in the audit entry metadata.
- `src/app/api/v1/me/password/route.ts` — revokes all tokens, then mints a fresh pair for the calling session.
- `src/app/api/v1/admin/access-check/route.ts` — SHA-256 digest + `crypto.timingSafeEqual` (was: length-leaking early return + `Buffer.equals`).

**Verified (quoted):** "tsc clean, eslint 0 errors, vitest 1336 passed / 0 failed (4 file-level failures are CI-only infrastructure prerequisites: real-Postgres suites need 127.0.0.1:5433, seed-safety needs the dev SQLite db — all pre-existing, unrelated to auth changes)."

**Deferred / known-limited**
- **0.1 (CI `branches:` corruption) — resolved as FALSE POSITIVE**: "a display artifact of the authoring environment… Exit-code git-grep against HEAD proves the workflows contain `branches: [main]`; zero file changes were needed."
- **0.2–0.4 (PrintEXE serializer, credential dual-format collision, v1.0.3 tag)** — PENDING (external): PrintEXE client-side work lives in the companion repository; not verifiable from this repo's history.

---

## Phase B — Unified device synchronization (gaps only)

**Commit `51e7fd2` — `feat(phase-b): presence canon + snapshot subscription block + sync deprecation + printer identity`**

**What was built**
- `src/lib/sync/presence.ts` — the canonical presence module (fresh 90s / stale 300s); all consumers import one module.
- `src/app/api/v1/agents/heartbeat/route.ts` — additive `connectionState`/`updateState` diagnostics (new nullable `PrintAgent` columns).
- `src/app/api/v1/companion/shop-snapshot/route.ts` — server-resolved `subscription` block + `entitlementsRev`; new SyncEvent kinds `subscription.updated`, `printer.config_changed`.
- `src/lib/subscriptions/summary.ts` — `getSubscriptionSummary()` / `publishSubscriptionUpdated()` resolving tier/status/effective tier through the SAME entitlements resolver the gate uses.
- `src/app/api/v1/sync/pull/route.ts` — deprecation telemetry + `Deprecation`/`Sunset`/`Link` headers.
- `src/app/api/v1/shop/printers/sync/route.ts` — printer identity precedence uuid → systemName → agent+path heuristic; renames emit `printer.config_changed` instead of duplicating.
- `prisma/schema.prisma` — additive PrintAgent columns + event-kind indexes.

**Verified (quoted):** "tsc clean, eslint 0 errors, outbox suite 12/12 green."

**Deferred / known-limited**
- `sync/pull` removal decision deferred until after PrintEXE v1.1.0, "backed by real traffic numbers".
- PrintEXE-side rendering of the snapshot subscription block (`SyncEngine.cs`) — PENDING (external).

---

## Phase C — Remote management (command catalogue expansion)

**Commit `1fa63f9` — `feat(phase-c): 16-type remote command catalogue + desired-config/ack + console UX`**

**What was built**
- `src/lib/commands/catalogue.ts` — 16 command types (from the shipped 5) with per-type zod payloads, terminal semantics, transactional emission side effects, confirm-gated high-risk `restart_application`.
- `prisma/schema.prisma` + migration — Printer `desiredConfig`/`desiredConfigRev`/`configAckRev`/`configAckAt`.
- `src/app/api/v1/agents/config/ack/route.ts` — device-authed ack; "failed application retains the error and never claims success".
- `src/app/api/v1/companion/commands/route.ts`, `src/app/api/console/devices/[id]/route.ts`, `src/app/api/console/printers/[id]/route.ts` — command dropdown, restart confirmations, printer settings editor with honest ack status.
- `docs/integration/COMPANION_V1_CONTRACT.md` v1.3 + regenerated `companion-v1.schema.json`.

**Verified (quoted):** "tsc clean, eslint 0 errors, outbox 12/12, contracts 33/33, console suites green (seed-safety failure pre-existing: needs local dev SQLite)."

**Deferred / known-limited**
- PrintEXE `CommandPoller` handlers for the 11 new types — PENDING (external companion release; old clients ignore unknown command types, so the server side is additive-safe).

---

## Phase D — Admin console foundation

**Commit `c498946` — `feat(phase-d): admin permission model, step-up re-auth, fleet views, audit, settings`**

**What was built**
- `src/lib/admin/permissions.ts` — 11-key permission registry with risk tiers, super-admin bypass, `withAdminPermission` guards auditing every denial; User gains `isAdmin`/`adminPermissions`/`isSuperAdmin`.
- `src/app/api/v1/admin/reauth/route.ts` — 15-min HS256 step-up JWT with a distinct `admin_stepup` type claim; `requireStepUp()` binds `sub` to the calling admin.
- `src/app/admin/fleet/page.tsx`, `src/app/admin/users/page.tsx` — read-only fleet + users views, honest empty states, canonical presence.
- `src/app/admin/audit/page.tsx` + `src/app/api/v1/admin/audit/route.ts` — action-prefix filter + pagination.
- `src/app/admin/settings/page.tsx` + `src/app/api/v1/admin/settings/route.ts` + `PlatformSetting` table — the `SUBSCRIPTIONS_ENABLED` flag surface.

**Verified (quoted):** "tsc clean, eslint 0 errors, console suites green; 48-assertion runtime smoke (login bootstrap → guard allow/deny+audit → step-up round-trip → users/fleet/audit/settings routes) passed 48/48; full suite failures verified pre-existing (CI-only PG + dev SQLite)."

**Deferred / known-limited**
- Single (super-)admin identity in v1; multiple named admins is Open Decision #6.

---

## Phase E — Subscription catalogue

**Commit `c1d513a` — `feat(phase-e): subscription catalogue — plans, versioned price book, entitlements v2, plan editor`**

**What was built**
- `prisma/schema.prisma` + `20261202...phase_e_catalogue` migration — Plan / PlanVersion (immutable published snapshots, `UNIQUE(planId,version)`) / PlanPrice (versioned integer-paise price book).
- `src/lib/subscriptions/features.ts` — FeatureDefinition registry (5 boolean gates + 3 numeric quotas; unknown keys dropped fail-closed).
- `prisma/subscription-seed.ts` — 4 plans mirroring the legacy tiers exactly; free@0 maps the installed base.
- `src/lib/subscriptions/entitlements-v2.ts` — catalogue-first resolution with fail-closed legacy fallback; `SUBSCRIPTIONS_ENABLED` gate.
- `src/lib/subscriptions/catalogue.repository.ts` — published-version immutability enforced at the repo layer (update/delete → 409).
- 7 admin plan routes (`src/app/api/v1/admin/plans/**`) + `src/app/admin/plans/page.tsx` (editor, cohort preview, version diff); publish/archive demand the step-up token.
- Orphaned legacy `Subscription` model dropped (migration `DROP TABLE`; zero call sites verified).

**Verified (quoted):** "tsc clean; lint identical to baseline; console+outbox suites green; 41/41 runtime smoke (seed, publish v2, grandfathering pin, immutability rejections, flag on/off, zero behavior change)."

**Deferred / known-limited**
- Trials (plan trial config → checkout creating `trialing` rows) are NOT wired — surfaced honestly by the Phase-J trial-conversion metric's empty state.

---

## Phase F — Pricing & promotions

**Commit `a11d32c` — `feat(phase-f): promotions engine — deterministic resolver, coupons, campaigns, shop contracts, quote snapshots`**

**What was built**
- `prisma/schema.prisma` + migration — PromotionCampaign / Coupon / CouponRedemption (`UNIQUE(couponId,shopId)`) / ShopContract / PriceQuoteSnapshot.
- `src/lib/subscriptions/resolve-price.ts` — the deterministic NON-STACKING resolver (contract > campaign > coupon) with full breakdown trace; integer paise, `Math.floor` percent discounts, floor 0; region from the shop's VERIFIED address.
- `src/lib/subscriptions/promotions.repository.ts` — the race-safe redemption core (conditional counter bumps under caps + UNIQUE arbitration inside one transaction).
- `src/app/api/v1/shops/me/subscription/quote/route.ts` + `offers/route.ts` — shopkeeper quote + offers (server-side eligibility only).
- Admin CRUD: `src/app/api/v1/admin/coupons/**`, `campaigns/**`, `contracts/**` behind new permissions; campaign ACTIVATE + contract CREATE demand step-up; `src/app/admin/promotions/page.tsx`.
- `src/app/api/v1/cron/cleanup/route.ts` + `src/lib/subscriptions/pricing-sweep.ts` — expired-snapshot sweep releasing unconsumed redemptions.

**Verified (quoted):** "tsc clean, lint 0 new errors, console+outbox 53/53 green; prisma client regenerated."

**Deferred / known-limited**
- Non-stacking v1 (one discount per quote — locked by design).
- Tax hook is a stub (GST invoicing correctness pending professional tax review — Open Decision #2).

---

## Phase G — Billing integration

**Commit `0291f37` — `feat(phase-g): billing integration — lifecycle, Razorpay seam, webhooks, prepaid, invoices`**

**What was built**
- `prisma/schema.prisma` + `20261206000000_phase_g_billing` migration (the latest migration) — ShopSubscription / SubscriptionPayment / SubscriptionWebhookEvent (`UNIQUE(provider,eventId)`) / SubscriptionInvoice / RazorpayPlanMap / InvoiceNumberSequence.
- `src/lib/subscriptions/billing/provider.ts` — the `SubscriptionPaymentProvider` seam; adapters: `razorpay-subscription.adapter.ts` (immutable-plan cache, HMAC-SHA256 + timingSafeEqual, fail-closed, 503 without credentials), `prepaid-subscription.adapter.ts`, `simulator-subscription.adapter.ts`.
- `src/lib/subscriptions/billing/lifecycle.ts` — the single guarded state machine (dedup wall, amount match, terminal monotonicity, conditional updates, legacy Shop mirror, after-commit fan-out).
- `src/lib/subscriptions/billing/checkout.service.ts` — snapshot-consuming checkout, one-per-shop rule, NO client-trusted activation (rows created `paused`).
- `src/app/api/v1/webhooks/subscriptions/razorpay/route.ts` — public webhook (signature fail-closed, deterministic event-id dedup).
- `src/app/api/v1/shops/me/subscription/**` — checkout / cancel / resume / status / invoices / dev-simulate (NODE_ENV-gated).
- `src/app/api/v1/admin/subscriptions/route.ts` + `[id]/confirm-payment/route.ts` (billing.write + step-up) + `src/app/admin/subscriptions/page.tsx`.
- `src/app/api/v1/cron/reconcile-payments/route.ts` — reconciliation cron extension.

**Verified (quoted):** "tsc clean, lint baseline (0 errors), console+outbox suites green, prisma client regenerated; no client-trusted activation — webhook/simulator events are the only activation path."

**Deferred / known-limited**
- **Razorpay subscription enablement is a BUSINESS ACTION** (support ticket on the Razorpay account — Open Decision #1) — the adapter is code-complete but production mandates need the account feature enabled.
- Invoice PDF rendering deferred: `pdfStorageKey` is honestly `null` (the row is the record; PDF generation was scheduled for Phase J and remains deferred — see Phase J limits).

---

## Phase H — Entitlement enforcement

**Commit `68e9ddd` — `feat(phase-h): entitlement enforcement — numeric quota gates, never-brick, expiry UX`**

**What was built**
- `src/lib/subscriptions/quota-gate.ts` — `requireQuota` for maxDevices/maxPrinters/maxStaffUsers; catalogue-first resolution with legacy floors on resolver failure (never throws, never bricks); denials carry the structured upsell payload through `error.details`; audited as `quota.denied`.
- Enforcement points: `src/app/api/v1/agents/register/route.ts`, `companion/pairing/begin`, `companion/pair` (numeric maxDevices + post-insert TOCTOU backstop that disables only the row the request created); `shop/printers/sync` (maxPrinters on the insert branch only — over-quota NEW printer is a per-printer `blocked:'quota'` marker while the batch stays 200).
- `src/lib/api/entitlements.ts` — `ENTITLEMENT_REQUIRED` with the upsell payload; `src/lib/subscriptions/summary.ts` gains `graceEndsAt` + `renewalHint`.
- Expiry UX: `src/app/shop/dashboard/page.tsx` + `src/components/phase5/dashboard-analytics.tsx` render an actionable upgrade card instead of an infinite spinner.

**Verified (quoted):** "Smoke (temporary, deleted): 5/5 — free 2nd register 402 + payload; expired Pro with 3 devices: all intact, 4th blocked with renewal route; over-quota new printer skipped batch-safely; summary grace fields; analytics 403 → ENTITLEMENT_REQUIRED + payload. Tests updated for the intentional code changes (4 files) + re-link exemption case."

**Deferred / known-limited**
- **Staff invite route does not exist** — the quota is enforced and ready, but "NO such route exists in production today" (honest absence documented in the gate header with the exact one-liner a future handler needs).

---

## Phase I — Cross-platform subscription experience

**Commit `b11342d` — `feat(phase-i): shopkeeper subscription experience — /shop/billing rebuild, checkout, offers`**

**What was built**
- `src/app/api/v1/shops/me/subscription/plans/route.ts` — public plans route (published plans + region-aware prices + `pickPrice` single source of truth + provider availability).
- `src/app/shop/billing/page.tsx` — the rebuilt billing surface (honest status badges, cancel-at-period-end wording, monthly/yearly toggle, coupon quote flow rendering the server breakdown verbatim, checkout with provider radios).
- `src/components/billing/load-razorpay.ts` — lazy promise-cached Checkout.js loader; "the handler is never trusted — it only starts polling".
- `src/components/billing/subscription-strip.tsx` + `offer-banner.tsx` — dashboard wiring + the `nextOfferPromptAt` offer-frequency discipline.

**Verified (quoted):** "tsc clean, lint 0 errors, api+console suites 180 passed; runtime smoke 3/3 (plans listing shape, region preference, sale passthrough, provider availability, 401 guard)."

**Deferred / known-limited**
- PrintEXE (Windows) rendering of the subscription block / onboarding popup / status strip — PENDING (external; the wire contract shipped in Phase B).
- Playwright browse→quote→checkout journeys were not added in this phase (staging E2E remains a Phase-J-exit item — see below).

---

## Phase J — Analytics & production readiness (this phase)

**Commit (uncommitted working tree at the time of this log — Phase J changes)**

**What was built**
- `src/lib/subscriptions/analytics.ts` — the REAL-ROWS-ONLY subscription analytics service: MRR (per-period normalization to monthly, floor at integer paise, sum AFTER normalization; past_due counted until grace elapses — matches entitlement reality), ARR = MRR × 12, ARPU = MRR ÷ occupying count, subscribers by plan/status, churn (windowed; denominator = occupying-at-window-start approximation + churned, with the cancel-at-period-end future-`endedAt` caveat documented), trial conversion (v1 approximation: currently-trialing ∪ audit-proven `before.status='trialing'` exits; converted = active-or-beyond with a captured payment), payment success rate (captured ÷ (captured+failed) in window; created/authorized/refunded excluded), coupon performance (redemption counts + run-rate revenue attributed via `priceSnapshotId → PriceQuoteSnapshot.couponId`). Every metric carries a methodology block comment + a one-line formula string in the API's `methodology` envelope.
- `src/app/api/v1/admin/analytics/subscriptions/route.ts` — `GET ?window=` behind `analytics.read`; window zod-validated 1–90 days; `dataAvailable: false` per section on zero rows (never fabricated numbers); `subscriptionsEnabled` flag so the UI distinguishes "disabled" from "no data".
- `src/app/admin/analytics/subscriptions/page.tsx` — the admin analytics UI (Commercial group): MRR/ARR/ARPU/occupying cards, plan + status distributions, churn, trial conversion, payment success, coupon table; every section renders its methodology line; honest empty states ("No subscriptions yet — metrics appear when the first shop subscribes").
- `src/app/admin/monitoring/page.tsx` + `src/app/api/v1/admin/analytics/route.ts` — the subscriptions-ops section (Phase J.3): REAL `SubscriptionWebhookEvent` rows — counts by type last 24h, signature-invalid count, latest 10 processing errors with error text. Permission: `analytics.read` (read-only operational health; raw payloads NOT exposed, so `audit.read` is not needed) — choice documented in the route.
- Repository read helpers: `SubscriptionBillingRepository.listAllPayments` / `listWebhookEventsSince`; `PromotionsRepository.listAllRedemptions` / `listAllSnapshots`.
- `src/components/portal/admin-types.ts` — `AdminAnalyticsOperations` + `AdminSubscriptionAnalyticsResponse` DTOs.
- Security validation pass against `docs/ecosystem/08-SECURITY-THREAT-MODEL.md` §2 mitigations — all 11 checklist items CONFIRMED with file:line evidence (see the Phase-J report in the task log; no gaps found, no fixes required).

**Verified**
- `bun run typecheck` — clean (0 errors).
- `bun run lint` — 0 errors, 0 warnings in Phase-J files (22 pre-existing "unused eslint-disable" warnings in untouched files).
- `bunx vitest run src/lib/console/ src/lib/sync/outbox.test.ts` — **53/53 green**; `operations.test.ts` (analytics route regression) — 4/4 green.
- Runtime smoke (temporary vitest file, **deleted after the run**): **43/43 checks PASS** — empty-state flags on zero rows; MRR math incl. quarterly/half_yearly/yearly normalization floors and paused/terminal exclusion (₹146000 expected = 50000 + floor(120000/12) + floor(30000/3) + floor(36000/6) + 25000 + 45000); churn denominator (6 occupying-at-start + 1 churned, 100-day-old expired excluded); payment success 2/3 with in-flight and out-of-window rows excluded; coupon redemption + attributed revenue via the snapshot link; audit-derived trial conversion 1/1; window zod bounds (0/91/abc/7.5 rejected); webhook-ops repository read (signature-invalid + error text).

**Deferred / known-limited**
- Invoice PDF rendering (still `pdfStorageKey = null`) — the invoice ROW remains the honest record; rendering is the next polish pass.
- The two Master-Prompt E2E scenarios + heartbeat/snapshot load sanity in staging — the roadmap's Phase-J acceptance items that need a staging environment and the Razorpay test account; tracked in the checklist below.
- Real-Postgres test suites remain a CI-tier item (need provisioned databases) — pre-existing, unchanged.

---

## Remaining before full production activation

- [ ] **Razorpay subscription enablement** — the support ticket on the Razorpay account (Open Decision #1). The adapter, webhook and lifecycle are code-complete and test-mode-verified; production mandates are blocked on the account feature alone.
- [ ] **Migration deployment** — `prisma migrate deploy` against production for the Phase E–G chain (latest: `20261206000000_phase_g_billing`). All migrations are additive (tables + columns + indexes; the single DROP is the verified-zero-dependency orphaned legacy `Subscription` table).
- [ ] **`SUBSCRIPTIONS_ENABLED` seed verification** — confirm the platform flag's post-migration state in production (Admin → Settings) and flip it deliberately as the go-live switch.
- [ ] **PrintEXE v1.0.3+ companion release** — the PrintEXE client-side set (Phase 0.2–0.4 fixes, the Phase-B snapshot subscription-block render, Phase-C command handlers, Phase-I subscription UX) ships as a tagged companion release; until then devices run the current client against additive-only server contracts.
- [ ] **Staging E2E walkthrough** — the two Master-Prompt E2E scenarios end-to-end (test payment env only — never a real transaction) + heartbeat/snapshot load sanity with the subscription block present; both are Phase-J acceptance items that require the staging environment.
