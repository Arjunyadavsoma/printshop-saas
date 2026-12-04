# Deliverable 3 — Industry Research Comparison

**Sources.** Device-management research was performed at **actual source level** (shallow clones, file/line citations, commit SHAs) during the device-linking program — see `docs/device-linking/OPEN-SOURCE-RESEARCH.md` (the decision-grade record) and `docs/engineering/OPEN_SOURCE_SYNC_RESEARCH.md` (transport/delivery layer). Billing research was performed for this Stage 1 by fetching 25+ official documentation pages — full citations in `research/billing-platforms-research.md`. Nothing below is reproduced from blog summaries. Items marked **[GENERAL KNOWLEDGE — VERIFY]** could not be re-verified during Stage 1 and must be confirmed before reliance.

---

## 1. Device-management reference projects

### 1.1 Comparison matrix (enrollment / identity / lifecycle layer — source-verified)

| Reference | Relevant architecture | Useful patterns adopted/adoptable | Limitations | License | Printelyx adoption |
|---|---|---|---|---|---|
| **MeshCentral** (`0befd04`) | Installer-embedded group token + first-connect auto-register; server-side enrollment gates; cert-fingerprint identity; rejection taxonomy (BAD_TOKEN / AGENT_REVOKED / RATE_LIMITED); flap counters | Per-IP registration rate limits + auto-block; device-count caps; classified rejection codes; "hold, don't disconnect"; 4xx-never-retry triage | Static shared-secret installer token (weaker than account-authorized issuance); mutual-cert ceremony; desktop multiplexing; multi-server federation | Apache-2.0 | **Adopted:** stable error codes, rate limits, 4xx triage (shipped in `withDeviceAuth`) |
| **Syncthing** (`76540b6`) | Self-signed cert, SHA-256(cert)=DeviceID, TOFU, no rotation/revocation | Activity-derived liveness (traffic suppresses keepalives); 2–3.3× timeout margins; reconnect cooldown + flapper demotion; per-address last-error telemetry | Cert-as-identity (renewal breaks ID); plain PEM key on disk (weaker than DPAPI); no revocation; 20-year keys | MPL-2.0 | **Adopted:** presence-tier margins. **Rejected:** file-based keypairs (threat-by-threat tie with tokens, worse rotation — ADR-001) |
| **Tailscale / Headscale** (`54a4feca`) | Device self-generates keys; human approves out-of-band; two-tier identity (non-expiring machine key + expiring node key); explicit client state machine; revocation = push delta + 404-on-poll; client kill-switch; quadratic-jitter backoff cap 30–60 s | **The explicit state machine** (kills ad-hoc boolean UI); pending-approval as first-class; old-key continuity on rotation; dual-path revocation; kill-switch | Noise/WireGuard channel; DERP/NAT traversal; tailnet lock; ACL computation | BSD-3-Clause | **Adopted (shipped):** `DeviceLinkState` 10-state machine, dual-path revocation, kill-switch, backoff, rotation continuity. Browser-approved linking not needed — our users are already authenticated in-app (the stronger form) |
| **RustDesk** (`e78e6ab`) | Ed25519 keypair per device; machine-GUID binding; explicit provisioning gate (`NOT_DEPLOYED`); 15 s register / 30 s offline cadence; two credential classes | Provisioning-gate semantics (a device is nothing until linked); machine fingerprint at link (clone/stolen-key detection); registration hygiene (rate limits, audit, ≤2 s cadence class); visible fingerprint in linking confirmation | MAC-derived IDs; **plaintext private key in TOML**; ID churn on mismatch; P2P punching/relay | **AGPL-3.0 both repos** (`hbb_common` unlicensed submodule — treat as contaminated) | **Adopted:** provisioning gate, machineId hygiene (shipped). **Zero code copy, ever** — patterns reimplemented from architectural description only |
| **NATS JetStream** (`eb880ab`) | Durable streams, pull consumers, acks, redelivery, DLQ | The *semantics*: explicit ack, visibility timeout, max-deliver, backoff | ~40k LOC broker; not deployable on Vercel; new ingress/auth surface | Apache-2.0 | **Negative adoption (settled twice):** PostgreSQL conditional updates + outbox express the same semantics. **No broker.** |
| **CUPS** (`cb30cf8`) | Single-transition chokepoint (`cupsdSetJobState`), exit-code contract, retry-limit + dead-letter, kill-vs-fail distinction | Closed enum of outcomes + server-side classifier; every attempt counts; queue-stop gates claims on unhealthy printers; reasons arrays | IPP stack; blind requeue of killed jobs (forbidden for physical media) | Apache-2.0 | **Adopted:** job-state discipline (already the shape of the lease/claim work; `uncertain` never auto-retried) |

### 1.2 Windows printer architecture [GENERAL KNOWLEDGE — VERIFY per Microsoft Docs]

PrintEXE already implements against the real Windows printing stack, which constrains any redesign: `System.Printing` (`LocalPrintServer.GetPrintQueues`, `PrintQueue.QueueStatus`, `GetPrintCapabilities`), winspool.drv P/Invoke for spooler change notifications (`SpoolerChangeWatcher` — with validated export names after the `WinspoolClosePrinter` EntryPointNotFoundException incident), `PrintSystemJobInfo` semantics via `SpoolerOutcomeTracker` (tri-state observed-then-purged vs never-observed), rendering via bundled SumatraPDF (GPL-3.0, separate process — isolation from the app's license) with a RawGdiPrinter ESC/POS/GDI fallback. Stable printer identity should continue to come from IPP `printer-uuid` / mDNS UUID (`Printer.printerUuid` column exists for merging Windows-queue and LAN-IPP paths onto one logical `Printer`) rather than display names — already the schema's design.

## 2. Billing platforms (official docs fetched & verified — full citations in `research/billing-platforms-research.md`)

### 2.1 Razorpay Subscriptions (India-native)

- **Rails:** Cards SI (Visa/MC/RuPay), **UPI AutoPay** (mandate creation ≤ ₹1,00,000; **frictionless debits ≤ ₹15,000**, ₹1,00,000 for BFSI MCCs), eMandate/eNACH ≤ ₹1 Cr, Physical NACH. First transaction always AFA. >₹15k card debits need per-debit AFA (link live 72 h); debits initiated 36 h in advance with bank pre-debit SMS.
- **Plans:** `period` = daily/weekly/monthly/quarterly/yearly + interval multiplier (half-yearly = monthly×6); **plans are immutable** — editing means a new plan ID (a natural "version" primitive, but far weaker than a first-party price book); max duration 100 years.
- **Subscriptions:** states `created→authenticated→active→(pending→halted)→completed/cancelled/paused/expired`; trials via future `start_at` (₹5 auto-refunded auth); upfront amounts; Smart Payment Retries T+1/T+2/T+3 then `halted`.
- **Offers:** instant/cashback/already-discounted; % or flat; min amount, max cap, validity, redemption limits, payment-method restrictions; linkable to subscriptions — but **offers cannot be edited** (disable + recreate) and a linked offer updates **only at end of cycle**. Add-ons feature **deprecated**.
- **Critical constraint:** subscriptions can be **updated (plan/quantity) only when authorized via cards — NOT UPI/eMandate**. Customer-side pause/cancel from UPI apps (customer-paused UPI subs resumable only by the customer).
- **Webhooks:** 10 subscription events (`subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, …), signature + idempotent event IDs, 24 h exponential-backoff retries then endpoint disabled.
- **Eligibility gates (business risk):** UPI AutoPay is "early access"; eMandate "limited access"; enablement via support ticket. Pricing 2% domestic cards; "contact sales for subscription-specific pricing".

### 2.2 Stripe Billing

Strongest generic engine: coupons + promotion codes (≤20 discounts/sub; once/N-months/forever; first-time-only; min spend; caps), trials incl. item-level, proration, **subscription schedules (10 phases)**, per-customer Prices + `custom_unit_amount`, Smart Retries (8×/2 wk), webhooks (3-day retry + resend at 15/30 days), tax engine. **India blockers (all verified from official docs):** Stripe India is **invite-only**; **UPI (incl. AutoPay) not available to India-based businesses** ( eligibility list excludes IN — it serves foreign merchants charging Indian customers); e-mandates only via Subscriptions; mandates can't be updated/cancelled; 26 h pre-debit hold; **Smart Retries explicitly don't run on India-issued cards**. → **Disqualified as the domestic recurring provider.**

### 2.3 Chargebee

Best-in-class catalogue model: **Product Families → Plans → Price Points** (multi-currency × multi-frequency per plan); coupons (fixed/%/quantity; invoice- or item-level targeting by family/currency/frequency; new-vs-existing eligibility); **`subscription_items[].unit_price` customer-specific overrides**; per-item trials; full **GST engine** (CGST/SGST/IGST, per-state GSTIN, HSN/SAC, SEZ). Not a PSP — gateway-agnostic (Razorpay integration in private beta). Webhooks: 7 retries, **basic auth only (no HMAC)**, out-of-order snapshots. Adoption stance: **not as catalogue owner** (would fragment entitlement enforcement and add a second system of record); optional future addition for GST invoicing only (see Open Decisions).

### 2.4 Open-source billing

- **Lago** — AGPL-3.0, active, self-hostable; weekly/monthly/quarterly/semiannual/yearly plans, trials in days, pro-rata, wallets/credits; **no coupon engine found**. AGPL is contaminating for a closed-source SaaS if modified; self-host adds an operational surface.
- **Kill Bill** — Apache-2.0, Java, self-hostable, 16 billing periods (quarterly/biannual verified in source), plugin architecture; **no verified Razorpay/India plugin**. A JVM sidecar contradicts "no new infrastructure / no premature microservices".
- **Verdict:** neither adopted. The required model (versioned price book, regional targeting, shop-specific contracts, coupon engine, entitlements) is **simpler to own in-app** on the existing Prisma/PostgreSQL substrate than to adapt either project.

### 2.5 India recurring-payment compliance (RBI / NPCI)

- Framework (verified circulars): AFA relaxation ≤ ₹2,000 (Aug 2019) → raised to ₹5,000 (RBI/2020-21/74, Dec 4 2020) → compliance extended to Sept 30, 2021 (RBI/2020-21/118) → framework effective Oct 1, 2021. Current **₹15,000 frictionless threshold** verified via Stripe + Razorpay official docs (the amending RBI circular itself not fetched — **[VERIFY]**).
- Rules: first transaction always AFA; **pre-debit notification ≥ 24 h with exact amount + opt-out**; mandate registration/modification/cancellation flows; variable-amount mandates permitted within registered limits; failed-recurring handling; refunds per provider TAT. UPI AutoPay: NPCI rails (NPCI site blocked from sandbox — facts sourced from Razorpay/Stripe docs; **[VERIFY]** against NPCI for anything customer-facing).
- **Items requiring professional/payment-provider confirmation:** current GST treatment of SaaS subscriptions to Indian businesses (place of supply, HSN/SAC 998314/998313 classification), invoice content requirements, TDS implications for B2B subscribers, and the exact pre-debit notification obligations when the PSP (Razorpay) already sends bank SMS notifications.

### 2.6 Billing comparison matrix (decision view)

| Criterion | Razorpay Subscriptions | Stripe Billing | Chargebee | Self-hosted (Lago/KillBill) | **Printelyx in-app + Razorpay rails** |
|---|---|---|---|---|---|
| India recurring (UPI AutoPay) | ✅ first-party (early access) | ❌ not for IN merchants | via gateways | ❌ no India plugin | ✅ via Razorpay |
| Frictionless ceiling | ₹15,000 | n/a | n/a | n/a | ₹15,000 (shapes tiers) |
| Coupon engine | Offers: immutable, end-of-cycle updates | ✅ rich | ✅ richest | ❌ (Lago) | ✅ **ours** (campaign engine) |
| Customer-specific pricing | ❌ | ✅ | ✅ | partial | ✅ **ours** (contracts) |
| Regional targeting | ❌ | ❌ | partial | ❌ | ✅ **ours** |
| Versioned price book | Plans immutable = coarse versions | ✅ | ✅ price points | ✅ | ✅ **ours** (PlanVersion) |
| Webhook reliability | 24 h retries, then disable | 3-day + resend | 7 retries, no HMAC | self-managed | ✅ reuse our PaymentEvent/WebhookInbox discipline |
| Entitlement enforcement | ❌ | ❌ | ✅ (separate product) | ❌ | ✅ **ours** (fail-closed gates) |
| GST invoicing | basic | ✅ tax engine | ✅ strongest | plugins | in-app v1; Chargebee option later |
| Merchant eligibility risk | ⚠️ support-ticket enablement | ❌ invite-only | ✅ | n/a | ⚠️ same as Razorpay |
| System of record for commercial terms | ❌ (plans too rigid) | ✅ | ✅ | ✅ | ✅ **ours — required** |

**Decision:** own catalogue/pricing/coupons/entitlements in-app; Razorpay as subscription payment rails only; Stripe excluded for domestic recurring; Chargebee and OSS billing excluded as catalogue owners.

## 3. UX references (Phase 11 of the Master Prompt — design-research pointers for Stage 2)

[GENERAL KNOWLEDGE — stable, well-known patterns; verify live before pixel-level adoption] Stripe Dashboard (dense-but-readable data tables, faceted filters, event timelines, test-mode toggle), Chargebee (plan/price-point editors, coupon builders with eligibility matrices), Shopify Admin (navigation taxonomy, empty states, bulk actions), Linear (keyboard-first command palette, issue states), Vercel Dashboard (project/env/deployment hierarchy, log streaming), MeshCentral (device cards with presence badges, device groups), modern Windows 11 management apps (NavigationView, InfoBar status strips, settings pages). The existing Square-UI AppShell (admin/console) is the in-house baseline to extend rather than replace.
