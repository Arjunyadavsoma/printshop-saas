# Deliverable 11 — Open Decisions

Decisions that cannot responsibly be finalized without additional evidence or business input. **No uncertainty concealed** — each item states what is known, what is unknown, who must decide, and the default if no decision arrives.

---

1. **Razorpay subscription enablement (BLOCKING for Phase G, not for D–F).**
   Known: UPI AutoPay is "early access" and eMandate "limited access" per official docs; enablement is a support-ticket process with merchant-category checks; pricing is "contact sales" beyond the 2% cards rate.
   Unknown: whether this merchant account will be approved, with which methods, and at what fee.
   Owner: business. Default if unresolved: ship Phase G with **prepaid terms + card SI only** (no mandate needed for prepaid), add UPI AutoPay when approved. Action: file the support ticket on Day 1 of Stage 2.

2. **GST / tax treatment of the platform subscription (B2B SaaS to Indian shops).**
   Known: Chargebee exposes a full GST engine; Razorpay invoices exist but are basic; HSN/SAC classification for SaaS (998314/998313 class) and place-of-supply rules apply; the platform will invoice shops (business customers) — GST registration status of the platform operator is a business fact we do not have.
   Unknown: platform's GSTIN, intra- vs inter-state treatment, whether tax-inclusive or tax-exclusive pricing, invoice content obligations, TDS implications for B2B subscribers.
   Owner: business + tax professional. Default: implement `taxPaise` as a computed hook with a configurable rate (0% default), GST fields on invoices nullable, and the resolver's step 9 stubbed behind config so rates can be set without code changes. **Do not guess rates.**

3. **Installed-base terms migration.**
   Known: production shops are tier `free` (verified: no code path mutates tier; 'pro' exists only in seeds); `subscriptionExpiresAt = now+30d` markers are inert.
   Unknown: whether the business intends to grandfather existing shops on a paid-equivalent tier at launch (commercial decision).
   Owner: business. Default: seed `free` published plan at ₹0; no auto-migration; every shop starts on free; admin can grant contracts/overrides with audit.

4. **Platform-billed subscriptions vs per-shop payment credentials.**
   Known: one-shot order payments are shop-direct (money flows to shopkeepers; zero-commission model). Subscriptions bill the *platform* — provider credentials are therefore platform-level (env), unlike the per-shop credential model of the existing adapters.
   Unknown: which Razorpay account entity (existing platform key vs a new one) and who controls it.
   Owner: business. Default: dedicated env credentials (`RAZORPAY_SUBSCRIPTION_*`) separate from any shop credentials; encryption at rest via the existing `PAYMENT_ENCRYPTION_KEY` pattern.

5. **Half-yearly frequency representation.**
   Known: Razorpay plan `period` supports monthly×6 (verified) but mandate-frequency caveats exist for UPI (undefined frequencies treated `as-presented`).
   Unknown: bank-side acceptance rate of 6-month UPI mandates in practice.
   Owner: engineering + provider support (test in Phase G test mode). Default: support half-yearly in the catalogue; map to monthly×6 at the provider; fall back to card/eMandate for that frequency if UPI mandates fail in testing.

6. **Admin RBAC granularity.**
   Known: the Master Prompt demanded permission-tiered admins with high-risk re-auth; the admin panel that implemented this has since been REMOVED from the product (see CHANGELOG), making the decision moot for the current surface.
   Unknown: whether a permission-tiered management surface will return in another form, and whether role separation (commercials vs devices vs support) is organizationally real.
   Owner: business. Default: platform-team operations run directly against the database; reintroduce a permission-tiered surface only when more than one operator needs distinct scopes.

7. **Persistent realtime hosting.**
   Known: production Vercel runs `REALTIME_PROVIDER=memory` (no cross-instance fan-out; devices poll); the Render config's loopback emit URL is dead; the realtime mini-service exists and works on self-hosted/Caddy topologies.
   Unknown: budget/willingness to run a persistent small service (Render free tier / VPS) for production realtime.
   Owner: business + engineering. Default: keep REST-polling as the production mechanism (it is the designed fallback and works); treat Socket.IO push as an enhancement once a persistent host is chosen. No code risk either way.

8. **TPM-backed device keys (deferred trigger, ADR-001 §6).**
   Known: only hardware-backed non-exportable keys change the device-credential threat model; shop-PC TPM availability is unverified.
   Unknown: fleet hardware profile. Owner: engineering (future trigger, not Stage 2). Default: current token model.

9. **Android shopkeeper app timing.**
   Known: the contract is platform-neutral (Deliverable 5 §10); current android-app is consumer-only; mobile web portal is the de-facto shopkeeper mobile surface.
   Unknown: business priority. Owner: business. Default: not in this initiative's scope; contract-ready.

10. **Chargebee (or equivalent) for GST invoicing.**
    Known: in-app invoicing is buildable; Chargebee's GST engine is the strongest third-party option but adds a second commercial system if used as more than an invoice renderer.
    Unknown: outcome of Open Decision #2 (tax complexity). Default: in-app invoices; revisit Chargebee only if tax complexity exceeds in-app capability.

11. **RBI pre-debit notification ownership.**
    Known: Razorpay/banks send mandate pre-debit SMS (36 h advance for cards — verified); our design adds in-app/Windows notifications as belt-and-braces.
    Unknown: whether the platform has any *independent* legal obligation for pre-debit notification when the PSP already notifies (needs professional review).
    Owner: legal/professional review. Default: ship provider-side notifications + our in-app notice; document the reliance on the PSP.

12. **`sync/pull` deprecation window for legacy agents.**
    Known: Gen-1 pull is still consumed by older installed agents (pre-outbox); telemetry on usage is not currently aggregated.
    Unknown: fleet version distribution (the updater's adoption rate after v1.0.3 will tell us).
    Owner: engineering (measure first). Default: keep Gen-1 routes serving until telemetry shows <1% usage, then remove in a minor release with a printed deprecation notice in the changelog.
