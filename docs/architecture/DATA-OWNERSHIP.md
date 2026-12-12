# Printelyx — Data Ownership Invariants

**Repository:** `Arjunyadavsoma/printshop-saas` · **Audited HEAD:** `ba30b6c` (clean tree) · **Date:** 2026-12-12
**Method:** read-only. Every violation listed carries an exact file reference and code evidence. Nothing is assumed; refuted claims are marked as such. Related docs: `SHOPKEEPER-DATA-OWNERSHIP.md` (historical, Dec-12 morning), `DATABASE-RELATIONSHIP-MAP.md`, `docs/security/SECURITY-REVIEW.md`.

---

## The five invariants

### I1 — The cloud owns customers, shops, roles, orders, payments, refunds, subscriptions, device registration, and authoritative job state.

**Status: HOLDS, with two scoped exceptions (V1, V2 below).**

Verified enforcements (positive evidence):
- Roles are never client-supplied: `auth/register/route.ts:356` hardcodes `role:'owner'`; no route writes `User.role` from input (grep `role: body` = 0 hits); admin users route is read-only (`admin/users/route.ts:33`).
- Orders/pricing are server-authoritative: checkout re-prices every file server-side — "NO client-supplied amount is accepted (the request body is not even read)" (`src/app/api/v1/shops/me/orders/[id]/checkout/route.ts:23-28`); `Order.customerId` "set only by placeOrder when the request carries a valid customer JWT — never trusted from the request body" (`prisma/schema.prisma:375-380`).
- Payment success is never client-asserted: customer UTR submission never marks paid (`/api/v1/o/[token]/payment/route.ts:10-12` — "verification is the shopkeeper's job"); webhooks verify signatures and fail closed (SECURITY-REVIEW §7).
- Device registration: pairing tickets are owner-minted, single-use, hashed; only the cloud stores `PrintAgent.tokenHash`.
- Authoritative job state: the `PrintJob` row + its state machine are cloud-owned; devices report, the server arbitrates (`status/route.ts` header comment: 409 on illegal transitions; first-claim-wins on `data.skipped`).

### I2 — PrintEXE owns local printer configuration, physical execution, and local execution observations.

**Status: HOLDS.**

- Local printer configuration: `desktop-app` keeps `config.json` (printer selection, pause, quotas) locally (`ConfigStore.cs:18-21`); the cloud's `Printer.desiredConfig` is a *desired* state with an explicit ack protocol — "a server-accepted command never implies applied configuration" (`prisma/schema.prisma:887-898`); a failed apply NEVER clears desiredConfig or advances configAckRev.
- Physical execution: the WPF agent prints via its own Windows queue + SumatraPDF; the cloud never claims a print succeeded without the agent's report (`agents/jobs/[id]/status`), and reports are device-authenticated.
- Local execution observations: `history.json`, `pendingReport.json`, `storage/index.json` are local artifacts (`HistoryStore.cs`, `JobOrchestrator.cs:377-378`, `StorageService.cs`). PC-first document store with retention/quota eviction that "never evicts unprinted files" (`StorageService.cs:41`).

### I3 — Android applications are clients, not authoritative sources of payment or job state.

**Status: HOLDS.**

- RN apps consume `@printelyx/core`'s API client; pricing stays server-side (the RN consumer shows an estimate only — `PrintStudioScreen.tsx:39-47` "real page count comes from backend after upload").
- Job actions from the shopkeeper RN app go through the same `withAuth`/`withDeviceAuth` endpoints as the web; the queue v2 claim is server-arbitrated with optimistic concurrency.
- Payments: RN "Pay now" deep-links UPI (`upiUri`) or falls back to the website (`TrackOrderScreen.tsx:97`) — it never asserts payment state.

### I4 — Client-supplied prices, roles, ownership, and payment confirmation are never trusted.

**Status: HOLDS — verified comprehensively.**

- Prices: server re-prices at checkout (above); quote engine refuses unknown price-rule shapes (`ruleMissing` fallback); `PriceRule.slabs` double-encoding was a writer bug fixed in `129c7f8` (with idempotent data repair), not a trust-the-client hole.
- Roles: I1 evidence.
- Ownership: every `/shops/me/**` route resolves the shop from the session (`repos.shops.getByOwner(principal.userId)`), never from body/URL (grep `body.shopId`/`params.shopId` = 0 hits); tenant isolation unit-tested (`src/lib/api/cross-tenant-tests.test.ts`).
- Payment confirmation: `verify-payment` is owner-only, race-safe, blocks unpriced files, blocks the UTR-bypass escape hatch (`verify-payment/route.ts:72-93, 105-117, 128-139`); refunds owner-only ("staff cannot refund", `refund/route.ts:59`).

### I5 — Uncertain physical print output must never be automatically reprinted.

**Status: HOLDS — the strongest invariant in the codebase.**

- Server: lease expiry before PRINTED → **UNCERTAIN (never auto-retried)** (`src/lib/queue/claim-service.ts:8, :275`); `recoverStaleJobs` moves stuck `printing` → `needs_review`, "never auto-requeues" (`src/lib/services/durable-queue.ts:33-39`); renewal MUST NOT resurrect an 'uncertain' task (`claim-service.ts:152-165`).
- The partial unique "one ACTIVE job per file" explicitly ALLOWS a reprint only after completed/needs_review — i.e., a reprint is always a new, deliberate job (`prisma/pg-constraints.sql:14-17`).
- Desktop: no auto-retry — a failed job is reported once; only manual reprint from the History page (`HistoryViewModel.cs:55-81`); "retry" appears only in pending-report replay and manual reprint.
- Cancel-command rejections treat uncertain as NOT cancellable (`command-channel.test.ts:117`: NOT_CANCELLABLE includes 'uncertain', 'needs_review').

---

## Violations register (exact references)

### V1 — Cross-tenant job claim (P2) — breaks I1's "authoritative job state is cloud-arbitrated per tenant"
- **`POST /api/v1/agents/jobs/[id]/claim`** calls `claimTask(taskId, agent.id, agent.kind)` — **the agent's shopId is never passed or checked** (`src/app/api/v1/agents/jobs/[id]/claim/route.ts:22-25`).
- `src/lib/queue/claim-service.ts:49-99` loads the task by `{ id }` and the atomic update filters on `{ id, version }` — **no shopId predicate**. Follow-ons `lease/renew` and `release` are claimant-bound but also unscoped (`:169-204, :225+`).
- **Impact:** a device of shop A holding a foreign job UUID can claim it and receives a **900-second presigned download URL for shop B's customer document** (`claim-service.ts:107-118`). Prerequisite: a leaked job UUID (not enumerable — realistically logs/support screenshots).
- Contrast: every other device route scopes correctly (`agents/jobs/[id]/status:48` uses `findByIdAndShop`).
- **Remediation:** pass `{ agent, shopId }` from `withDeviceAuth` into `claimTask` and reject `t.shopId !== agentShopId`; add a cross-tenant claim test to `cross-tenant-tests.test.ts`.

### V2 — Two job endpoints bypass `withAuth` (P2) — weakens I1's role/ownership enforcement
- `src/app/api/v1/shops/me/jobs/route.ts:17-28` and `.../jobs/[jobId]/resolve/route.ts:42-60` verify JWT inline, trusting `claims.shopId`/`claims.role` from the token. Skipped protections: DB user reload, stale-token shopId rejection, fresh role (all in `with-auth.ts:146-188`).
- Amplifier: refresh rotation re-mints access tokens **from the refresh token's stale claims without a DB read** (`jwt-auth.adapter.ts:447-452`); `revokeAllRefreshTokensForUser` runs only on password change/reset — so a demoted/reassigned/deleted user's chain survives up to the 30-day refresh TTL (`container.ts:482-483`) on these two routes only.
- Concrete today: `POST /api/v1/agents/token` mints `{ sub: 'agent:<id>', shopId, role: 'staff' }` (`agents/token/route.ts:14`) — `withAuth` rejects it (user lookup fails); the inline jobs routes **accept it** — any paired device can list and operator-resolve shop jobs.
- **Remediation:** rewrite both handlers as `withAuth(handler, ['owner','staff'])`.

### V3 — Gmail OAuth callback trusts shopId from state (P3 today, P2 when sync ships) — cross-tenant config poisoning
- `src/app/api/v1/shops/me/gmail/callback/route.ts:32-54`: state = `shopId:nonce`, only the nonce is compared to the cookie (set by `connect/route.ts:23-33`, which stores ONLY the nonce — not shopId or user). An authenticated attacker replays the callback with `state=VICTIM_SHOP:<their-nonce>` + their own Google code, binding **their** Gmail refresh token to the victim shop's `ShopGmailConnection`.
- Impact today: cross-tenant config poisoning only (the payment-email-matching consumer does not exist). **Becomes payment-relevant when the reconciliation engine ships.**
- **Remediation:** store `shopId` (or `HMAC(userId, shopId, nonce)`) in the cookie and compare both halves at callback.

### V4 — Admin orders expose `customerToken` wholesale (P3) — hands out customer impersonation credentials
- `src/app/api/v1/admin/orders/route.ts:40` returns every order's `customerToken` (also `admin/orders/[id]:27`, `admin/shops/[id]:47`). The token IS the bearer credential for order/file/payment access (`/api/v1/o/[token]/**`, `with-order-access.ts:97`).
- Admin is a trusted 2FA principal, but one XSS/log leak in the admin console becomes full customer takeover. Tokens for shop-created orders are only ~31-bit, 6-char (`packages/utils/src/ids.ts:7-23`) — the "128-bit" claim in `o/[token]/route.ts:16` applies only to upload-init orders (`uploads/init/route.ts:64-73`).
- **Remediation:** drop `customerToken` from list/detail payloads; mint scoped, audited, step-up-gated support links instead.

### V5 — Upload chunk/status/complete addressed by uploadId alone (P3) — integrity, not confidentiality
- `s/[slug]/uploads/{chunk,status,complete}/route.ts` look up the session by `uploadId` only; the `[slug]` segment is read and discarded (`chunk/route.ts:25`). The session row DOES store `orderToken` (`uploads/init/route.ts:105-113`) but it is never re-verified post-init.
- Impact: a leaked `uploadId` (122-bit UUID traveling in URLs/logs) can append attacker chunks (checksum attacker-supplied), read progress, or cancel the upload. **Remediation:** require `?token=` on chunk/status/complete, or key the session by `(slug, uploadId, token)`.

### Non-violations (verified, do not re-litigate)
- `confirm-payment` allows any shop role by design (operators at the counter; contrast owner-only `verify-payment`) — accepted, documented.
- Capacitor RN/web all converge on `/api/v1/auth/refresh` with rotation — consistent (divergence: the Capacitor-after-refresh persistence bug in `auth-context.tsx:222-223`, a storage bug not an ownership violation).
- Desktop no-refresh device-token model is by design (revocation via dashboard Revoke device).
- Prices/roles/shop-ownership are never client-trusted anywhere (Phase 0 §9.3 #10 + this audit's I4 evidence).
