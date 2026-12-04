# PRINTELYX — Unified Device Ecosystem + Fully Configurable Subscription Platform

## Stage 1 Research & Architecture Blueprint

**Program:** Printelyx — Local Printing Marketplace
**Repositories audited:** `Arjunyadavsoma/printshop-saas` (local clone, `main` @ `1eaddf7`) · `Arjunyadavsoma/PrintEXE` (remote, `main` @ `54b4f30`)
**Production:** https://printelyx.cc.cd
**Stage 1 date:** 2026-12-04
**Status: STAGE 1 COMPLETE — RESEARCH AND BLUEPRINT ONLY. No source files modified, no migrations created, no production changes, no pushes. Waiting for explicit approval before Stage 2 (implementation).**

---

## Document index (the 11 required deliverables)

| # | Deliverable | File |
|---|---|---|
| 1 | Executive architecture report | This README, §1–§8 below |
| 2 | Current-system audit | [`01-CURRENT-SYSTEM-AUDIT.md`](01-CURRENT-SYSTEM-AUDIT.md) |
| 3 | Industry research comparison | [`02-INDUSTRY-RESEARCH.md`](02-INDUSTRY-RESEARCH.md) |
| 4 | Device architecture | [`03-DEVICE-ARCHITECTURE.md`](03-DEVICE-ARCHITECTURE.md) |
| 5 | Subscription architecture | [`04-SUBSCRIPTION-ARCHITECTURE.md`](04-SUBSCRIPTION-ARCHITECTURE.md) |
| 6 | Administrator UX specification | [`05-ADMIN-UX-SPEC.md`](05-ADMIN-UX-SPEC.md) |
| 7 | Shopkeeper UX specification | [`06-SHOPKEEPER-UX-SPEC.md`](06-SHOPKEEPER-UX-SPEC.md) |
| 8 | Database and API design | [`07-DATABASE-API-DESIGN.md`](07-DATABASE-API-DESIGN.md) |
| 9 | Security threat model | [`08-SECURITY-THREAT-MODEL.md`](08-SECURITY-THREAT-MODEL.md) |
| 10 | Implementation roadmap | [`09-IMPLEMENTATION-ROADMAP.md`](09-IMPLEMENTATION-ROADMAP.md) |
| 11 | Open decisions | [`10-OPEN-DECISIONS.md`](10-OPEN-DECISIONS.md) |

Supporting evidence: `research/billing-platforms-research.md` (25+ official billing docs fetched & verified) · existing in-repo source-level device research at `docs/device-linking/OPEN-SOURCE-RESEARCH.md` (MeshCentral, Syncthing, CUPS, NATS JetStream, Tailscale, RustDesk — studied at actual source level with commit SHAs) · `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md` · `docs/device-linking/ADR-001-DEVICE-IDENTITY.md`.

---

## 1. Executive summary

Printelyx today is **two solid halves with a missing middle**:

1. **The device ecosystem (website ⇄ Windows PrintEXE) is far more complete than the initiative brief assumes.** The 2026-12-01 production incident and the device-linking program that followed already delivered: account-login → explicit Device Link (no token copy-paste, no pairing codes in the normal journey), 256-bit device tokens with DPAPI persistence + peppered-HMAC at rest, rotation with 10-minute grace, machineId dedupe, a 10-state client link state machine, lease-based job claiming with optimistic concurrency, a transactional-outbox revision sync, durable audited remote commands, and a hardened webhook/payment core. Most of Master-Prompt Phases A–C of the device roadmap **exists and is production-deployed**. The blueprint's job here is *gap-closure and consolidation*, not greenfield construction.

2. **The subscription business does not exist.** The `Subscription` Prisma model is fully orphaned (zero call sites). Real state is two columns (`Shop.subscriptionTier`, `Shop.subscriptionExpiresAt`) with four hard-coded tiers inside `src/lib/api/entitlements.ts`, a read-only `/shop/billing` page that deliberately refuses to invent a price, a `register` route that plants an inert 30-day expiry marker, and zero billing capability (no invoices, no checkout, no recurring payments, no coupons, no admin mutation routes). Platform revenue is hard-coded to zero. This is the greenfield part of the initiative — Phases D–J.

3. **The payment rails decision is effectively pre-made by verified facts.** Razorpay is the only provider with first-party UPI AutoPay for India-based merchants; Stripe is disqualified for domestic INR recurring (invite-only India, no UPI for India-based businesses, Smart Retries don't run on India-issued cards — all verified from official docs, see Deliverable 3). Razorpay plans are immutable and cannot express customer-specific prices, regional targeting, or flexible coupon engines — therefore **Printelyx must own the catalogue, price book, coupon/campaign engine and entitlements in-app, and use Razorpay purely as subscription payment rails** behind the existing provider-adapter seam (`packages/adapters`).

## 2. What already exists and can be reused (headline list)

- **Identity & auth:** 15-min access JWT + DB-backed single-use refresh rotation (`RefreshToken` table — the serverless fix), PBKDF2-600k passwords, Clerk (Google) for shopkeepers + customers, OTP, password reset. Four strictly separated identity spaces (account / device / device-authorization / sync-session) with contract-tested rules R1–R5.
- **Device lifecycle:** `POST /api/v1/agents/register` (account-authorized, machineId dedupe 409, entitlement-gated), pairing-ticket recovery path, `DELETE /agents/[id]` revoke (server-first), token rotation with overlap grace, `PrintAgent` enable/disable.
- **Client (PrintEXE):** .NET 10 WPF MVVM, 6 projects, xUnit; DPAPI credential bundle, per-PID atomic tmp writes + round-trip verify + .bak restore, SQLCipher local queue, single-flight refresh, circuit breakers, quadratic-jitter backoff, Windows service worker, WiX MSI + GitHub-Releases updater with SHA-256 verification.
- **Sync:** Gen-1 timestamp cursor (`sync/pull|push|status`, Customer bidirectional) + Gen-2 transactional outbox (`Shop.syncRev` + `SyncEvent`, delta-safe `companion/shop-snapshot`, heartbeat `syncHint`).
- **Remote commands:** `DeviceCommand` model with allowlist, full lifecycle incl. `outcome_unknown`, idempotency keys, terminal-state protection; console + dashboard senders.
- **Presence:** heartbeat (15 s client / 30 s recommended), `withDeviceAuth` presence refresh on every call, 90-s stale sweep, honest read-side tiers.
- **Payments (one-shot):** five adapters (PhonePe v1/v2, Paytm, Razorpay, UPI deep-link, ToroPay), atomic `applyPaymentTransition`, `PaymentEvent` unique dedup, `WebhookInbox` unmatched-callback recovery, reconciliation cron, refunds, Gmail evidence reconciliation.
- **Entitlement enforcement (seed):** `entitlements.ts` fail-closed gate already enforced at 4 real call sites (analytics, reports, snapshot, device count) — the embryo of the entitlement engine.
- **Admin & console:** admin read-only platform console (analytics/orders/shops/audit) with 3-layer auth; role-tiered operator console (14 guarded routes); Square-UI AppShell design system.
- **CI:** real-Postgres migration-deploy tiers, race flake checks, Playwright mobile matrix, Windows build+MSI matrix CI in PrintEXE.

## 3. What is defective and must be fixed first (priority order)

1. **CI dead workflows (printshop-saas):** `branches: ain]` corruption in `migration-integrity.yml`, `build-android.yml`, `site-audit.yml` — three of five workflows never trigger on main. (VERIFIED, committed in HEAD.)
2. **PrintEXE release skew:** latest GitHub release = v1.0.1 but code = v1.0.2+ (CI green since `41a11b5`); v1.0.3 tag pending. Installed-base updater health depends on this.
3. **PrintEXE credential-file dual-format collision risk:** at HEAD, the JSON bundle writer and the raw-token writer both target `%AppData%\PrintEXE\device-token.dat` under default config — restart restore would mis-parse the bundle as a raw token → guaranteed 401 → DeviceRejected. Needs runtime verification before v1.0.3 (HYPOTHESIS from verified code paths; tests use path overrides so CI is blind to it).
4. **`agents/register` null-serialization risk:** register body serializes literal `null` fields (`printerName: null`) against a zod schema documented to 400 on literal nulls (the exact class that broke job-status reporting once). Use the null-omitting serializer. (Verified code path, live-SaaS verification pending.)
5. **Password reset does not revoke refresh tokens** (documented TODO — up to 30-day residual access).
6. **Vercel realtime is memory-mode** (`vercel.json` `REALTIME_PROVIDER: "memory"`) — socket fan-out is per-instance on the production host; devices rely on REST polling. Render config has the sibling defect (`127.0.0.1:3004` loopback emit URL across services).
7. **Orphaned `Subscription` model + tier drift** (schema vs reality) — must be resolved by the subscription programme, not left ambiguous.

## 4. What must be newly developed

The full subscription platform (Phases D–J of the roadmap): catalogue + versioned price book, coupon/campaign/regional/shop-specific offer engine, deterministic server-side pricing precedence, Razorpay subscription rails adapter behind the existing `PaymentAdapter` seam (new `SubscriptionPaymentProvider` interface — the existing interface has no subscription methods), webhook handling for subscription events, invoice/payment persistence, entitlement engine expansion (numeric quotas, time-limited overrides, grace periods), admin console commercial sections (plan editor, coupon builder, shop commercial controls, subscribers, payments, audit), shopkeeper subscription UX (website + Windows + future Android), analytics (MRR/ARR/churn/trial conversion), and presence/sync consolidation on the device side (single cursor, normalized thresholds, expanded command catalogue, config-revision acknowledgement).

## 5. What should NOT be implemented

- **No message broker (NATS/Kafka/Redpanda).** Settled twice by source-level research and current architecture: PostgreSQL conditional updates + transactional outbox + REST + Socket.IO wake-up already express the required semantics.
- **No remote desktop, no arbitrary shell/PowerShell commands** (explicitly forbidden and already excluded by the command allowlist).
- **No file-based device keypairs / certificates / mTLS / challenge-response ceremony** (ADR-001 rejected; revisit only for TPM-backed keys).
- **No Stripe for domestic INR subscriptions** (verified disqualified), **no Chargebee as the catalogue owner** (it would fragment entitlement enforcement; optional future add-on only for GST invoicing if in-app invoicing proves insufficient — see Open Decisions).
- **No new microservices.** Monolith + modular boundaries + the one realtime mini-service remains the shape.
- **No client-side price computation anywhere** (no discount math in C# or browser — server-computed price breakdowns only).
- **No VPN / Tailscale-style overlay** for device connectivity (outbound-only TLS + Socket.IO is the model).

## 6. Recommended final architecture (one paragraph)

Keep and consolidate the existing four-identity device architecture exactly as shipped (ADR-001), close the listed defects, normalize presence thresholds, converge on the Gen-2 outbox cursor, and expand the command catalogue behind the existing durable-command model. Build the subscription platform **inside the monolith** as a new bounded context (models in Deliverable 8) with the SaaS as the sole commercial authority: admin-authored catalogue → versioned immutable published prices → server-resolved deterministic pricing (contract price > auto-campaign > coupon, non-stacking by default, integer paise only) → Razorpay subscription checkout (UPI AutoPay ≤ ₹15,000 frictionless; cards/eMandate above) → provider-webhook-driven lifecycle with the same idempotency discipline as the existing payment core → entitlements resolved server-side (`plan + add-ons + overrides`) and enforced fail-closed at real chokepoints → identical subscription data served to web, Windows and future Android through one API contract. Admin operations permission-gated and audit-logged; nothing destructive ever cascades to shop data on billing failure.

## 7. Highest-risk technical decisions

1. **Razorpay merchant enablement for subscriptions** (UPI AutoPay is "early access", eMandate "limited access" — verified from docs; enablement is a support-ticket business action outside engineering control). Fallback: card SI + eMandate only, or prepaid term top-ups (the architecture supports prepaid terms natively).
2. **₹15,000 frictionless ceiling** shapes plan pricing (a ₹499/mo plan fits; a ₹19,999/yr annual charge needs card/eMandate AFA). Plan design and provider rails must be co-designed.
3. **Migration of the installed base:** existing `Shop.subscriptionTier` values ('free' today in production, 'pro' only in seeds) must map into the new catalogue without silently changing anyone's terms.
4. **PrintEXE v1.0.3 release gate** — the updater's byte-identical portable asset + tag-version discipline must hold, and the credential-file collision (§3.3) must be runtime-verified first.
5. **Entitlement chokepoint selection** — the current 4 gates are honest; expanding enforcement (device limits, printer limits, staff accounts) touches hot paths (register, printers/sync, staff invites) and must stay fail-closed without bricking core order flow for non-paying shops (the Master Prompt requires account/shop/order access to survive expiry).

## 8. Acceptance criteria for declaring the initiative complete

- A shopkeeper can log into PrintEXE with their normal account, link a second Windows PC, see both devices + printers + live status on the website, send an authorized command from the web, and see it acknowledged — with no manual token/pairing step at any point (E2E scenario 1 of the Master Prompt, steps 1–15).
- An admin can create a plan (monthly + yearly prices, sale price), publish it as an immutable version, create a coupon restricted to a region or specific shop, and a targeted shopkeeper then sees exactly that offer on web and Windows with the same server-computed price (E2E scenario 2, steps 1–17, in a test payment environment).
- Subscription expiry restricts only entitlement-defined features; shop data, devices, printers, local encrypted queues and order history are untouched; renewal restores access.
- All webhook processing idempotent under duplicate/out-of-order/signed-invalid delivery; no activation from frontend redirects.
- Every admin commercial mutation is permission-checked server-side and audit-logged with before/after values.
- CI green on both repos including the three currently-dead printshop-saas workflows (once fixed), real-Postgres tiers, and the PrintEXE windows-build + MSI matrix; the flake/race suites pass repeatedly.
- Zero fabricated metrics anywhere: dashboards compute from real data with documented methodology (Deliverable 6 §3).

---

**STOP. Stage 1 ends here. Implementation (Stage 2) begins only after explicit approval of this blueprint.**
