# Deliverable 7 — Shopkeeper UX Specification

**Baseline.** Website: `/shop/*` portal (15+ pages, Square-UI shell, mobile 5-tab nav) with a read-only `/shop/billing`. Windows: PrintEXE (13 views: Login, DeviceLink, Overview, Dashboard, Orders, OrderDetails, PrintQueue, Printers, SyncCenter, Diagnostics, Settings, Setup, MainWindow + tray). Android: consumer companion only — shopkeeper app is future.

---

## 1. Subscription states → UI matrix (authoritative for ALL platforms)

| State | Expected UI |
|---|---|
| No subscription | Plans + eligible offers + trial CTA (non-blocking banner/card; core ops unaffected) |
| Trialing | Trial period info + included features + "trial ends {date}" |
| Active | Current plan, entitlements, renewal date, price snapshot |
| Past due (pending/halted) | Payment recovery message + retry date + update-payment-method route |
| Suspended | Restricted-feature notice + renewal route (data intact — say so explicitly) |
| Cancellation scheduled | End date + resume option |
| Cancelled / Expired | Available plans + reactivation; restricted features show upsell, not dead-ends |

Rendering is **server-state-driven** from `GET /api/v1/subscriptions/me` — clients never infer state from cached data older than the session.

## 2. Website experience

### 2.1 New `/shop/billing` (replaces read-only card)
- **Current plan card**: plan name, version, state chip, period, renewal date, price snapshot breakdown (list → sale → coupon → tax → final), payment method (UPI AutoPay mandate ref / card), entitlement summary with live usage (devices used/limit, printers used/limit, staff used/limit).
- **Plans tab**: catalogue cards (benefits, list+sale price, frequency toggle monthly/quarterly/half-yearly/yearly where offered, recommended badge) with **server-computed personalized pricing** — eligible private offers and regional offers appear with "offer for you" labeling; ineligible plans show why (e.g. "2 devices used — Pro required") using entitlement data, never guessed client-side.
- **Coupon field** at plan selection (validated server-side: `POST /subscriptions/quote` with code → breakdown or typed error).
- **Checkout**: mandate/UPI-first flow via Razorpay (test mode in staging); honest pending states; success only after verified webhook (UI polls subscription state; never trusts the redirect).
- **Manage**: upgrade (immediate or at period end per plan rules + proration preview from server), downgrade (at period end), renew, cancel (reason optional, survey chip), resume, invoices list (download), payment history, update payment method (provider flow).
- **Change-effect clarity**: every plan-change confirmation states exactly when it takes effect and the proration amount — sourced from the server quote, never client math.

### 2.2 Dashboard integration
- Entitlement-aware feature surfaces: gated features (advanced reports, analytics) render locked-with-upsell instead of 403 dead-ends (fixes the current analytics-403 UX).
- Devices page: entitlement-aware "Add device" (disabled + upsell at limit), device cards gain presence tiers + last error.
- Notification center: subscription events (renewal upcoming per pre-debit window, payment failed, trial ending).

## 3. Windows (PrintEXE) experience

### 3.1 Subscription surface (new, minimal — Windows is an operations cockpit, not a shop)
- **Overview + Settings**: subscription status strip (state chip, plan, renewal date) — data from `companion/shop-snapshot` `subscription` block (same server computation as web; **no C# price math**).
- **Onboarding subscription popup** (Master Prompt §9.3): shown after login/link when `no subscription && paid onboarding applicable` — plan cards with the same server-computed offers, "Choose plan" deep-links to the web checkout (system browser — payment flows stay web-side; Windows never handles provider credentials). Dismissible; impressions/dismissals recorded (`subscription_offer.dismissed` audit + client-side cooldown) so it **never** repeats every launch; campaign frequency limits respected server-side via a `nextOfferPromptAt` hint in the snapshot block.
- **Past-due / suspended banner**: status strip turns warning-state with "Fix payment" → web deep-link. Core printing **never blocked** for suspended shops unless an entitlement explicitly removed it (default floor: cloud queue stays; advanced features degrade).
- **Entitlement-aware device linking**: linking a second PC at the free limit shows the upsell with the exact delta ("Pro adds 4 more devices"), mirroring the server's `ENTITLEMENT_REQUIRED` details.

### 3.2 Device/printer UX (existing, refined)
- Printers view: presence + error states from the existing sync; add desired-config status once §7 of Deliverable 4 ships ("config applied ✓ / failed — error").
- Diagnostics: subscription/pairing state already surfaced (v1.0.2); keep.
- SyncCenter: cursor/rev visibility (already in v1.0.2 observability); keep.

## 4. Android (future shopkeeper app — contract, not build)

The API contract (Deliverable 5 §10) is platform-neutral; the future shopkeeper app consumes: `subscriptions/me`, `subscriptions/plans`, `subscriptions/quote`, `subscriptions/checkout` (redirect to web payment), invoices, devices/printers read views + command request. Until it exists, the mobile web portal (existing responsive `/shop/*`) is the mobile shopkeeper surface — the spec requires the website's mobile experience to be complete (it is the de-facto mobile app today).

## 5. Onboarding & popup discipline (all platforms)

- Subscription onboarding shows when: no subscription AND a paid plan is published AND the shop has completed basic setup (post-onboarding, not first login).
- Promotional offers: server decides eligibility + frequency (`nextOfferPromptAt`); dismissals recorded; **never** interrupt active printing flows; **never** block account access, subscription management, or core operations because no plan was purchased (Master Prompt §9.3).
- Every offer card shows: list price, sale price, discount label, trial details if any, taxes + final payable (from the quote API — identical everywhere).

## 6. Cross-platform consistency rules

1. Same server-computed numbers everywhere (web, Windows, Android) — clients render, never calculate.
2. Same state machine vocabulary (the §1 matrix) — state chips consistent.
3. Payment actions happen on the web (provider flows, mandates); Windows/Android deep-link.
4. Provider credentials never reach clients.
5. Offline/degraded: Windows shows last-known subscription state with a staleness marker (existing snapshot semantics — empty-vs-failure distinction from v1.0.2).

## 7. Accessibility & quality bars

Existing design system (Square-UI, WCAG 2.2 AA tokens) applies; dialogs (Radix) keyboard-navigable with focus management; status chips never color-only (icon + text); price breakdowns machine-readable (table semantics); mobile: 44px targets, bottom-sheet patterns for plan selection on the web portal; reduced-motion respected (framer-motion defaults).
