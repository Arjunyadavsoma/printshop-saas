# Billing Platform Industry Research — Printelyx (India SaaS, INR, UPI-heavy)
**Task ID: RESEARCH-BILLING** | Research date: 2026-12-04 | All facts below fetched from official sources unless marked `[GENERAL KNOWLEDGE - VERIFY]`.

---

## 1. RAZORPAY SUBSCRIPTIONS (India-native)

### 1.1 Core model (VERIFIED)
Source: https://razorpay.com/docs/payments/subscriptions.md (fetched; site also exposes markdown at `.md` suffix)

- Plan-based recurring billing: create a **Plan** (pricing + billing schedule) → create a **Subscription** per customer → Razorpay auto-charges at intervals.
- Separate product: **Recurring Payments** (token-based, merchant-initiated, no plan/schedule) for usage/milestone billing — "When to Use Subscriptions vs Recurring Payments" section.
- Claimed advantages: automated billing, multiple billing models (fixed / usage-based / add-ons), flexible plans (trials, upfront charges, pricing tiers), customer upgrade/downgrade/pause/cancel, **Smart Payment Retries**, auto-invoicing every cycle.
- Available in 🇮🇳 India, 🇲🇾 Malaysia, 🇸🇬 Singapore, 🇺🇸 US (per docs page header).
- Lifecycle states (https://razorpay.com/docs/payments/subscriptions/states.md): `created → authenticated → active → (pending → halted) → completed / cancelled / paused / expired`.
- **Trial**: implemented via a future `start_at` date — fully custom duration (no fixed 1-week/1-month template). Auth transaction of ₹5 is auto-refunded when start date is in the future (create.md, workflow.md).
- **Upfront amount** (setup/security fee) collectible at authentication (`addons` key in API) (create.md).
- **Updates / upgrades / downgrades** (update.md): can update plan, quantity, start date (immediate or end-of-cycle), total count, and linked offer. Proration handled by Razorpay (charge difference or refund via **Credit Note**; min prorated difference 50 paise). **Constraint (verified): subscriptions can only be updated when authorized via CARDS — not via UPI or eMandate.**
- **Pause/resume/cancel**: merchant via Dashboard/API. For UPI subscriptions, the *customer* can also pause/cancel from their UPI app — and a customer-paused UPI subscription can only be resumed by the customer (faqs.md).
- **Add-ons feature is DEPRECATED** (faqs.md); upfront amount is passed via `addons` key in the create API (create.md).
- Plans are **immutable**: cannot edit or delete a plan; must create a new plan (or duplicate + modify) (create-plans.md, faqs.md) → effectively "versioned price books" = new plan IDs.

### 1.2 Billing frequencies (VERIFIED)
Source: https://razorpay.com/docs/api/payments/subscriptions/create-plan.md

- `period` values: `daily`, `weekly`, `monthly`, `quarterly`, `yearly` + `interval` multiplier (half-yearly = monthly × interval 6). Custom frequencies supported ("once in 3 weeks").
- **Mandate-frequency caveat (verified)**: For UPI, undefined frequencies outside daily/weekly/monthly/quarterly/yearly are treated `as-presented`; for domestic cards, undefined frequencies outside weekly/monthly/yearly are `as-presented` when registering mandates with banks; for eMandate ALL frequencies are `as-presented`.
- Max subscription duration: 100 years (faqs.md). Daily plans need interval > 7.

### 1.3 Offers / coupons (VERIFIED)
Sources: https://razorpay.com/docs/payments/offers/create.md, API index https://razorpay.com/docs/api/payments/subscriptions.md, update.md

- Offers: types **Instant / Cashback / Already-Discounted**; discount **Percentage or Flat**, with **minimum order amount**, **maximum discount cap**, offer validity window, redemption limits, per-payment-method restrictions.
- Subscription-level offer APIs exist: **Link an Offer to a Subscription** (`POST /v1/subscriptions`), **Delete an Offer linked to a Subscription** (`DELETE /v1/subscriptions/:sub_id/:offer_id`).
- Offers cannot be edited once created (disable + recreate). Offer linked to a subscription can only be updated **at end of cycle**, not immediately (update.md). Plans reject `offer_id` (offer attaches at subscription level).

### 1.4 Payment methods & India limits (VERIFIED)
Source: https://razorpay.com/docs/payments/subscriptions/supported-payment-methods.md + faqs.md

| Method | Networks / rails | Max amounts |
|---|---|---|
| Cards (SI/tokenised) | Visa, Mastercard, RuPay; bank-dependent for debit | ≤ ₹15,000 frictionless per debit; ₹1,00,000 for BFSI MCCs (6211; 6300/6529/5960; 6012/5413); above that AFA per debit |
| UPI AutoPay | PhonePe, Google Pay, Paytm, BHIM, Amazon Pay + NPCI member banks | Mandate creation up to ₹1,00,000; **frictionless (no AFA) debits ₹15,000** (₹1,00,000 for BFSI) |
| eMandate (eNACH) | Netbanking / debit card / Aadhaar auth | ₹1,00,00,000 |

- UPI recurring only in INR, only < ₹15,000 checkout setting ("UPI: Enable this to accept UPI payments when recurring charge is less than ₹15,000. Only INR is supported" — faqs.md). eMandate (netbanking) INR only.
- Handles supporting >₹15,000 UPI: Google Pay, Paytm, Amazon Pay; PhonePe/BHIM only ≤₹15,000 (faqs.md).
- First transaction always needs 2FA/AFA (cards: OTP/3DS; UPI: UPI PIN; eMandate: netbanking) — faqs.md.
- Debits initiated 36h in advance for cards; bank sends pre-debit SMS; AFA link active 72h for >₹15,000 debits (faqs.md).

### 1.5 Retries / dunning (VERIFIED)
Source: https://razorpay.com/docs/payments/subscriptions/payment-retries.md

- Cards & UPI: retry on T+1, T+2, T+3 after failed charge day → then `halted`. Emandate: retry only after last payment's confirmation/rejection (>24h possible); charge moved to T-1 / T-3 on bank holidays.
- In `halted`, invoices keep generating but no auto-charge; customer must update payment method or pay old invoice manually. Razorpay sends failure emails with Update-Card link; hosted page supports switching: Card→Card/UPI/eMandate, UPI→Card, eMandate→Card.
- After recovery, previous failed charges are NOT re-attempted — only future cycles (states.md).

### 1.6 Webhooks (VERIFIED)
Sources: https://razorpay.com/docs/payments/subscriptions/subscribe-to-webhooks.md, https://razorpay.com/docs/webhooks.md

- Subscription events: `subscription.authenticated`, `.activated`, `.charged`, `.completed`, `.updated`, `.pending`, `.halted`, `.cancelled`, `.paused`, `.resumed`; plus `invoice.paid`.
- Reliability: exponential-backoff retries **for 24 hours**; webhook **disabled** if failing for 24h; signature header `X-Razorpay-Signature`; idempotency via unique `x-razorpay-event-id` header; ports 80/443 only; separate live/test URLs; docs recommend supplementing webhooks with API fetch for instant-confirmation UX.

### 1.7 Merchant eligibility / gating (VERIFIED)
- FAQ payment-method list labels: "UPI (early access)", "Emandate (limited access)" (faqs.md).
- Enabling/disabling subscription payment methods **requires contacting Razorpay support** — not self-serve in Dashboard (faqs.md).
- UPI Intent on Standard Checkout requires support-team enablement (faqs.md).
- Prerequisite: enable **Flash Checkout** in Dashboard (subscriptions landing page).
- TAT for subscription product approval: not stated in fetched docs [GENERAL KNOWLEDGE - VERIFY].
- Pricing (VERIFIED from https://razorpay.com/pricing/ embedded data): Subscriptions "Charged as per underlying payment method rates (2% for domestic cards). Contact sales for subscription-specific pricing." Features listed: cards/UPI AutoPay/eMandate/Physical NACH, fixed/as-presented/usage-based models, free trials + custom discount periods, in-plan upgrades without billing disruption, auto-invoicing, webhooks.

---

## 2. STRIPE BILLING

### 2.1 Core model (VERIFIED)
Source: https://docs.stripe.com/billing/subscriptions/overview.md

- **Products + Prices** catalog; Subscription statuses: `trialing, active, incomplete, incomplete_expired, past_due, canceled, unpaid, paused`.
- Initial payment window: 23h (`incomplete` → `incomplete_expired` if unpaid).
- `collection_method`: `charge_automatically` or `send_invoice` (emailed invoice w/ due date).
- Entitlements feature auto-creates feature access on activation.
- Updates/upgrades/downgrades without cancel/recreate; pause payment collection; cancel now / at period end / after N cycles (via schedules).
- **Subscription status resolution** setting: "most recent invoice" (default) vs "all invoices" for when `past_due` returns to `active`.

### 2.2 Coupons & promotion codes (VERIFIED)
Source: https://docs.stripe.com/billing/subscriptions/discounts.md

- **Coupons** (backend-applied) vs **Promotion codes** (customer-facing codes wrapping coupons; many codes → one coupon).
- Percentage or flat-amount discounts; apply **once, for N months, or indefinitely**; up to **20 discounts per subscription/invoice** (shared coupon+promo limit).
- Promotion codes support: restrict to specific customer, first-time customers only, minimum spend, redemption caps, deactivation without deletion.

### 2.3 Trials, proration, schedules (VERIFIED)
Sources: .../trials.md, .../prorations.md, .../subscription-schedules.md

- **Trial offers** (API 2026-09-30+): free trials, **discounted trials** (intro price > 0 < regular), upgrade trials, item-level trials; requires new "flexible" billing mode; not supported in Checkout/pricing-table/payment-links (outside preview); legacy `trial_end` still exists; `paused` status possible when trial ends without payment method.
- **Proration**: automatic credit/debit line items on plan changes; preview API; negative prorations not auto-refunded; configurable `proration_behavior` (`create_prorations`, `none`, `always_invoice`) per update and per schedule phase.
- **Subscription schedules**: up to **10 phases**, durations in week/month/year or explicit dates; automate future upgrades/downgrades, backdating, coupon-for-first-N-months intro phases; `end_behavior` config; Dashboard + API.
- **Customer-specific pricing**: Prices are immutable objects → per-customer prices are created as new Price objects (can share one Product); Price supports `custom_unit_amount` (amount supplied at subscription time) — verified in API object output of https://docs.stripe.com/api/subscriptions/create.md and /api/subscription_items/create.md.
- Recurring `interval`: day/week/month/year with `interval_count` (verified in https://docs.stripe.com/api/prices/create.md examples).

### 2.4 Dunning / retries (VERIFIED)
Source: https://docs.stripe.com/billing/revenue-recovery/smart-retries.md

- **Smart Retries** (AI-chosen retry times) enabled by default: up to 8 retries within 2 weeks (configurable 1wk–2mo); custom retry schedules; payment-method priority order; hard-decline codes never retried without new PM.
- **INDIA CRITICAL LIMITATION (verified)**: "Stripe doesn't retry payments when … **The payment card is India-issued**." → no Smart Retries/dunning for India-issued cards; recovery depends on customer action.
- Failed-payment settings choose terminal state: `canceled` / `unpaid` / remain `past_due`.

### 2.5 Webhooks (VERIFIED)
Source: https://docs.stripe.com/webhooks.md

- Automatic retries **up to 3 days** (live mode) with exponential backoff; sandbox events retried 3×.
- Manual resend: Dashboard **15 days**, Stripe CLI **30 days**.
- **No event-ordering guarantee** (documented explicitly); signature verification via `Stripe-Signature` + per-endpoint `whsec_` secrets; up to 16 event destinations; EventBridge / Azure Event Grid destinations supported.

### 2.6 India availability & e-mandates (VERIFIED — key findings)
Sources: https://docs.stripe.com/india-recurring-payments.md, https://docs.stripe.com/payments/upi.md, https://docs.stripe.com/payments/upi/upi-autopay.md, https://stripe.com/in/pricing

- RBI rules implemented by Stripe: e-mandate registration with AFA (3DS/UPI PIN); pre-debit notification ≥24h pre-charge with skip/cancel option; **recurring transactions over 15,000 INR require AFA each time**; UPI doesn't support off-session transactions > ₹15,000.
- Stripe waits **26 hours** after off-session card charge request (24h notification + buffer); UPI charged 1 day after notification. PaymentIntent sits in `processing` during this window and can't be canceled.
- e-Mandates supported **only via Subscriptions** — not PaymentIntents/SetupIntents. Can't pass an existing mandate to a Subscription; **can't cancel or update a mandate**. Mandates for non-INR subscriptions only registered if an India PM is attached at creation. Pre-Oct-2021 subscriptions need re-creation.
- Decline/error codes for India flows: `payment_intent_mandate_invalid`, `india_recurring_payment_mandate_canceled`, `transaction_not_approved`, `debit_notification_undelivered`; mandate `inactive_reason` values (issuer_not_supported, currency_not_supported, card_not_supported, processing_error, undetermined, canceled, expired).
- **UPI payment method business-location eligibility (verified from UPI doc): AT, AU, BE, BG, CA, CH, CY, CZ, DE, DK, EE, ES, FI, FR, GB, GI, GR, HR, HU, IE, IT, LI, LT, LU, LV, MT, NL, NO, PL, PT, RO, SE, SG, SI, SK, US — i.e., Stripe's UPI (incl. AutoPay) is NOT available to India-based Stripe accounts**; it lets foreign merchants charge Indian customers. (Also relevant: UPI restricted MCCs include 2742 Miscellaneous Publishing & Printing.)
- UPI AutoPay mandate: default/max auto-charge amount **15,000 INR** (15,000,000 paise); `amount_type` maximum/fixed; mandate expiry up to 40 years (UPI scheme max), default 10 years.
- **Stripe India (for Indian businesses) is invite-only**: stripe.com/in and stripe.com/in/pricing show "Request an invite"; Standard pricing **2% cards issued in India / 3% international cards**, no setup or monthly fees (verified from https://stripe.com/in/pricing).

---

## 3. CHARGEBEE

### 3.1 Product catalog (VERIFIED)
Source: https://www.chargebee.com/docs/2.0/product-catalog (also reachable at /docs/billing/2.0/...)

- **Product Families → Plans → Price Points**, plus **Addons** (recurring/flat/quantity), **Charges** (one-time), **Coupons**, **Coupon Sets**.
- **Price Points**: multiple currency + billing-frequency combinations per single plan/addon (monthly/quarterly/half-yearly/yearly + INR/USD etc. as variants of one plan) — strong fit for "versioned price books".
- Billing frequencies (https://www.chargebee.com/docs/billing/2.0/subscriptions/subscriptions): day/week/month/year-based with interval divisors (e.g., 6-month plan accepts 1/2/3/6-month addons); **multi-frequency billing** mode bills each item on its own cadence. One plan per subscription; multiple addons/charges/coupons. 900-subscriptions-per-customer cap.
- Subscription statuses: `Future, In Trial, Active, Non Renewing, Paused, Canceled`.
- Trials: per-subscription `trial_end` and **per-item trial** (`subscription_items[].trial_end`), `trial_end_action` (verified in API https://apidocs.chargebee.com/docs/api/subscriptions.md).
- **Customer-specific price overrides (verified)**: `subscription_items[].unit_price` overrides the item price ("only allowed when price overriding is enabled for the site") — apidocs subscriptions.md.

### 3.2 Coupons (VERIFIED)
Source: https://www.chargebee.com/docs/billing/2.0/product-catalog/coupons

- Types: **Fixed Amount**, **Percentage**, **Offer Quantity** (free units on per-unit plans).
- Apply on: **Invoice Amount** or **Each Specified Item** (plans/addons/charges; selectable by product family, currency, billing frequency; new price points auto-inherit applicability).
- Restrictions: **new vs existing customer eligibility**; surplus fixed-amount discount rolls to next invoice in-cycle; coupon sets for distribution; discounts applied before tax.

### 3.3 Webhooks (VERIFIED)
Source: https://www.chargebee.com/docs/billing/2.0/site-configuration/events_and_webhooks

- JSON POST; requires 2xx; **up to 7 retries at exponential intervals** on timeout/failure.
- Payload = point-in-time snapshot (immutable across retries); delivery asynchronous, **can arrive out of order**; docs advise retrieving current state via API.
- **Basic auth only — HMAC signing NOT supported** (stated in doc FAQ, under evaluation).

### 3.4 India capabilities (VERIFIED)
Sources: https://www.chargebee.com/docs/billing/2.0/taxes/indian-gst; https://www.chargebee.com/docs/payments/2.0/payment-gateways-and-configuration/razorpay; https://www.chargebee.com/payment-gateways/

- **Indian GST engine**: CGST/SGST/UTGST/IGST auto-classification by customer region vs org address; per-state GSTIN registration; default + state-level rate overrides + Cess; HSN/SAC codes; Avalara integration option; **SEZ taxation** config; tax-inclusive/exclusive price types per currency.
- **Razorpay gateway integration is in PRIVATE BETA** ("Contact Chargebee Support to enable Razorpay Domestic / Export on your test and live sites"): supports **Cards, UPI mandates, and Netbanking e-mandates for Indian customers**. Chargebee lists Razorpay as a "Preferred Partner" gateway.
- Chargebee is **not a gateway/PSP** — routes across 40+ gateways (Stripe, PayPal, Adyen, Braintree, Checkout.com, dLocal, GoCardless, Razorpay, etc.); separate docs sections exist for **RBI e-Mandate** and **RBI Tokenization Regulations** compliance.
- Dunning: ML-powered payment retries / dunning v2 product docs exist (https://www.chargebee.com/docs/payments/2.0/dunning/dunning-v2.md; listed in product nav).
- Pricing model (https://www.chargebee.com/pricing/): SaaS subscription fee — page currently shows **Starter $0** ("Exclusively for Chargebee Billing customers") and **Enterprise: custom pricing based on number of active subscribers**; classic %-of-revenue Performance tier not visible on fetched page [verify with Chargebee sales].

---

## 4. RBI E-MANDATE / RECURRING PAYMENTS COMPLIANCE (India)

### 4.1 Circulars (VERIFIED from rbi.org.in)
- **Dec 4, 2020 — "Processing of e-mandates for recurring transactions" (RBI/2020-21/74, DPSS.CO.PD No.754/02.14.003/2020-21)** — https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12002: original Aug 21, 2019 circular (DPSS.CO.PD.No.447/02.14.003/2019-20) permitted **AFA relaxation for e-mandates/SI on cards & PPIs up to ₹2,000** (later extended to UPI); Dec 2020 raised the AFA-relaxation limit to **₹5,000 per transaction w.e.f. Jan 1, 2021**; non-compliant processing (domestic or cross-border) to stop by March 31, 2021.
- **Mar 31, 2021 — "Framework for processing of e-mandates for recurring online transactions" (RBI/2020-21/118, CO.DPSS.POLC.No.S34/02-14-003/2020-2021)** — https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12051&Mode=0: compliance deadline **extended one-time to Sept 30, 2021** (hence framework fully effective **Oct 1, 2021**); "no new mandate … shall be registered … unless … compliant".
- ₹5,000 → **₹15,000** AFA-free threshold: verified operationally from Stripe docs ("Recurring transactions over 15,000 INR (or equivalent) must go through AFA each time") and Razorpay docs (₹15,000 frictionless for all; ₹1,00,000 for BFSI MCCs 6211, 6300/6529/5960, 6012/5413 — faqs.md). The specific RBI circular raising it (June 25, 2021, DPSS.CO.PD No.1361/02.14.003/2021-22) was NOT fetched [GENERAL KNOWLEDGE - VERIFY].

### 4.2 Framework rules (VERIFIED via Stripe/Razorpay official docs describing the framework)
- **Mandate registration**: first transaction requires AFA (cards: OTP/3DS; UPI: UPI PIN; eMandate: netbanking/Aadhaar/debit-card auth). Card data must be tokenised per RBI (Razorpay docs).
- **Pre-debit notification**: ≥24h before each recurring debit, customer must be notified (SMS/app) with the **exact debit amount** and a way to **skip/cancel**; Stripe holds off-session card charges 26h; Razorpay initiates card debits 36h early; UPI AutoPay debit 24h after notification.
- **AFA threshold**: debits ≤ ₹15,000 frictionless (BFSI MCCs up to ₹1,00,000); above → AFA link (active 72h, per Razorpay) per debit.
- **Mandate limits**: UPI AutoPay mandate creation up to ₹1,00,000 (frictionless debits capped ₹15,000 / ₹1,00,000-BFSI); eMandate up to ₹1,00,00,000; UPI scheme mandate max life 40 years (Stripe doc).
- **Customer control**: cardholders can pause/resume/cancel from issuer's bank portal (Razorpay notifies via webhooks); UPI customers can pause/cancel from UPI apps. Card-network/issuer coverage matters: unsupported issuer/card → mandate `inactive` (Stripe inactive_reason table).
- Any off-session merchant-initiated transaction is treated as "recurring" in scope (Stripe doc note).

### 4.3 NPCI UPI AutoPay
- **Direct fetch FAILED**: npci.org.in returns Akamai "Access Denied" from this sandbox (tried /what-we-do/upi/autopay, /product/autopay/all-members). NPCI facts above are therefore sourced from Razorpay/Stripe official docs (which link to NPCI pages). [NPCI direct verification unavailable in this environment.]

---

## 5. OPEN-SOURCE BILLING (brief)

### 5.1 Lago
Sources: https://github.com/getlago/lago (repo: **AGPL-3.0**, `isArchived:false`, active), https://getlago.com/, https://docs.getlago.com/ (+ /docs/llms.txt), https://getlago.com/docs/guide/plans/plan-model.md
- **License: GNU AGPL-3.0** (verified on repo). Agent SDKs/MCP server distributed under separate terms (repo README note).
- Model: open-source, **headless/API-first** metering → pricing → entitlements → invoices → payments; usage-based + subscriptions + prepaid credits/wallets + hybrid.
- Plan intervals (verified): **Weekly, Monthly, Quarterly, Semiannual (6mo), Yearly**; base charge in advance or arrears; **trial period in days (first plan only)**; plan/charge-level taxes; automatic **pro-rata** on join/exit/upgrade/downgrade.
- **Self-hostable** ("Deploy Lago anywhere" use-case; self-hosted docs section); Lago Cloud is the paid hosted offering. Payment collection is orchestration-only (connect Stripe/Adyen/GoCardless etc.); no gateway of its own.
- Coupons: no dedicated coupon engine found in docs index (discounts via wallets/prepaid credits; "edit negotiated subscription terms" for custom deals) [verify if needed].

### 5.2 Kill Bill
Sources: https://api.github.com/repos/killbill/killbill (**Apache License 2.0**, 5,887 stars, "Open-Source Subscription Billing & Payments Platform"), https://raw.githubusercontent.com/killbill/killbill/master/README.md, https://raw.githubusercontent.com/killbill/killbill-api/master/src/main/java/org/killbill/billing/catalog/api/BillingPeriod.java
- **License: Apache-2.0** (verified). In production since 2010; Java platform; **self-hosted ("you run it on your own infrastructure and you own your data")**; highly modular plugin architecture (payment gateways, tax engines) without forking core.
- Scope (README): catalogs & pricing, subscriptions, usage metering, invoicing, payments across gateways, credits, tax, dunning, trials & promotional discounts.
- Billing periods (verified from source enum): DAILY, WEEKLY, BIWEEKLY, THIRTY_DAYS/31/60/90, MONTHLY, BIMESTRIAL(2mo), **QUARTERLY(3mo)**, TRIANNUAL(4mo), **BIANNUAL(6mo)**, ANNUAL, SESQUIENNIAL, BIENNIAL, TRIENNIAL.
- Governance: OSS free with no SLA; **Aviate** = commercial enterprise license + support. Docs sites (killbill.io, docs.killbill.io) were Cloudflare-challenged from this sandbox; **no maintained Razorpay/India payment plugin could be verified** — India gateway support would likely require custom plugin development [VERIFY].

---

## 6. COMPARISON MATRIX

| Dimension | Razorpay Subscriptions | Stripe Billing | Chargebee | Self-hosted (Lago / Kill Bill) |
|---|---|---|---|---|
| **India recurring (domestic)** | ✅ Native; cards SI + eMandate(eNACH) + UPI AutoPay + physical NACH; INR | ⚠️ Works via e-Mandates (Subscriptions only; 26h/24h pre-debit hold); **India accounts invite-only**; no auto-retries for India-issued cards | ✅ Via gateway integration — Razorpay gateway in **private beta** (cards/UPI mandates/netbanking e-mandates); RBI e-mandate compliance docs | ⚠️ None built-in — depends entirely on the gateway you integrate (Razorpay plugin availability unverified for Kill Bill; Lago has no Razorpay integration listed) |
| **UPI AutoPay** | ✅ Full (PhonePe/GPay/Paytm/BHIM/Amazon Pay; mandate ≤₹1L; frictionless ≤₹15k; customer pause/cancel in UPI app) | ⚠️ Available but **not to India-based businesses** (business-location eligibility list excludes IN); mandate max auto-charge ₹15,000 | ✅ Through Razorpay gateway (private beta) | ❌ DIY via gateway integration |
| **Coupon engine** | ⚠️ Basic: instant/cashback/already-discounted, % or flat, min amount, max cap, validity, redemption limits; offer links at subscription level; end-of-cycle-only updates | ✅ Strong: coupons + promotion codes, % or flat, once/N-months/forever, ≤20 discounts/sub, first-time-only, min spend, redemption caps | ✅ Strongest: fixed/%/quantity coupons, invoice- or item-level, plan/addon/charge targeting by family+currency+frequency, new/existing-customer eligibility, coupon sets | Lago: wallets/prepaid credits (no coupon engine found); Kill Bill: promotional discounts supported (README-level detail) |
| **Customer-specific pricing** | ⚠️ Limited: subscription quantity + plan swap; plans immutable; no per-sub price-override field documented | ✅ Per-customer Price objects; `custom_unit_amount` prices; subscription schedules | ✅ First-class: `subscription_items[].unit_price` override (site-level "price overriding" flag) | ✅ Both support custom pricing (Lago: negotiated subscription terms; Kill Bill: custom catalog) |
| **Versioned pricing / price books** | ⚠️ Plans immutable → new plan IDs; no effective-dated book | ✅ Immutable Price objects + schedules; no formal effective-date book | ✅ Price points per plan (multi-currency/frequency); grandfathering entitlements feature | Lago: plans + pro-rata; Kill Bill: catalog versioning is a known feature [GENERAL KNOWLEDGE - VERIFY] |
| **Billing intervals** | ✅ daily/weekly/monthly/**quarterly**/yearly + interval multiplier (half-yearly = monthly×6); `as-presented` caveats for mandates | ✅ day/week/month/year + interval_count | ✅ day/week/month/year + intervals; multi-frequency billing | Lago: weekly/monthly/**quarterly/semiannual**/yearly; Kill Bill: 16 enum periods incl. quarterly & biannual |
| **Webhooks reliability** | ✅ Exponential backoff 24h → endpoint auto-disabled; signature + event-id idempotency | ✅ 3-day auto-retry (live); manual resend 15/30 days; no ordering guarantee; signed; EventBridge/EventGrid | ⚠️ 7 retries exponential; basic auth only (no HMAC); out-of-order; snapshot payloads | Lago: webhooks exist; Kill Bill: queue-based — details not fetched |
| **Dunning / retries** | ✅ T+1/T+2/T+3 then halted; hosted payment-method update page; method switching | ✅ Smart Retries (AI) default 8×/2wk — **but not for India-issued cards** | ✅ ML-powered dunning v2 (via gateways) | DIY |
| **Cost model** | 2% (domestic cards) + GST, per-transaction; "contact sales for subscription-specific pricing" | 2% IN cards / 3% intl cards (India invite-only); SaaS fees for advanced features [verify] | SaaS subscription fee (Starter $0 / Enterprise custom by subscriber count) | Infra + eng cost; Lago AGPL (copyleft) or Lago Cloud; Kill Bill Apache-2.0 free + optional Aviate support |
| **Merchant eligibility risk (for Printelyx)** | LOW — India-first aggregator; gated bits: UPI subs "early access", eMandate "limited access", enable via support ticket; supported-bank coverage for card SI | HIGH — India onboarding invite-only; UPI unavailable for IN businesses; e-mandate limitations (no mandate update/cancel, subscriptions-only); no dunning on IN cards | MEDIUM — not a PSP; depends on gateway choice; Razorpay gateway still private beta (support-enabled); GST stack strong | HIGH — you own RBI compliance end-to-end; no verified India rails |

---

## 7. IMPLICATIONS FOR PRINTELYX (printing marketplace, INR, UPI-heavy)

1. **Razorpay is the only option with first-party domestic UPI AutoPay + eMandate + card SI** — mandatory for UPI-heavy Indian print shops. Stripe cannot serve India-based UPI subscriptions at all (eligibility list excludes IN businesses), and Stripe India itself is invite-only.
2. **RBI compliance is payment-rail-level**: pre-debit notifications (24h), AFA ≤₹15,000 frictionless, per-debit AFA above. Any platform choice still routes through this; Razorpay/Stripe/Chargebee-Razorpay all handle notification mechanics, but product pricing should assume ₹15,000 UPI ceilings for self-serve tiers.
3. **Coupons, region targeting, versioned price books, customer-specific overrides are weak in Razorpay** — the classic architecture for Printelyx is **billing logic in-app + Razorpay as rails**: model plans/coupons/price books in your own DB (or Chargebee), create Razorpay plans per price point, use subscription-level offers only for simple discounts.
4. **Chargebee adds GST invoicing (CGST/SGST/IGST, multi-GSTIN, HSN)** + mature coupon/price-point engines, but its Razorpay gateway integration is still **private beta** — factor support-ticket enablement and testing into the plan.
5. **Self-hosted (Lago/Kill Bill)** removes per-transaction platform tax but leaves UPI AutoPay/eMandate integration, webhooks, retries, and RBI compliance fully on the team — highest engineering risk for an India-first launch.

### Next actions
- Open Razorpay account; raise support ticket to enable Subscriptions (UPI + eMandate) and confirm subscription-specific pricing.
- If GST-compliant invoicing + rich coupons are must-haves: request Chargebee Razorpay-gateway private-beta access and trial it against Razorpay-only integration.
- Verify the ₹5,000→₹15,000 RBI circular (June 25, 2021) and NPCI AutoPay pages from a non-blocked network before citing in the formal report.
- Get Stripe India invite status confirmed with sales if global (non-INR) expansion matters later.
