# Printelyx — Security Review (Architecture & Database Audit Phase)

**Repository:** `Arjunyadavsoma/printshop-saas` · **Audited HEAD:** `ba30b6c` (clean tree) · **Date:** 2026-12-12
**Method:** read-only verification with exact file:line evidence; no assumptions. Every finding below was re-verified at `ba30b6c` even where first reported at `c6076cc`. No source code was modified. Remediations are documented separately (§8) — nothing was silently fixed.

This document supersedes the security sections of `docs/audit/COMPLETE-PAGE-INVENTORY.md` §9.3 (which remain accurate) and complements `docs/security/SECURITY_AUDIT.md` (historical).

---

## 1. The seven investigated findings

### Finding 1 — Admin orders endpoint exposes `customerToken` — **VERIFIED (P3)**
- `src/app/api/v1/admin/orders/route.ts:40` returns `customerToken: o.customerToken` for every order in the list; same exposure at `admin/orders/[id]/route.ts:27` and `admin/shops/[id]/route.ts:47`.
- The token IS the customer bearer credential: it authorizes tracking, timeline, cancel, payment submission, reorder (`/api/v1/o/[token]/**`) and file listing/print-setting PATCHes/presigned upload URLs/checkout (`with-order-access.ts:97` constant-time gate on `/orders/:id/*`).
- Access to admin orders requires full 2FA admin (Bearer JWT minted only after password+TOTP, 15-min TTL, refresh refused — `admin-auth/flow.ts:146-172`, `auth/refresh/route.ts:122-129`; or the DB-backed HMAC session cookie with revocation + CSRF origin check — `admin-auth/session.ts:136-162`). Password-only admin login was removed (`auth/login/route.ts:52-58`).
- **Risk:** a trusted admin can wholesale-harvest customer impersonation credentials in one paginated call; one XSS/log leak in the admin console becomes full customer takeover. Note: tokens for shop-created orders are only ~31-bit, 6-char (`packages/utils/src/ids.ts:7-23`); the "128-bit" claim in `o/[token]/route.ts:16` applies only to upload-init orders (`uploads/init/route.ts:64-73`).
- **Remediation §8.1.**

### Finding 2 — Two job endpoints bypass `withAuth` — **VERIFIED (P2)**
- `src/app/api/v1/shops/me/jobs/route.ts:17-28` (GET list) and `.../jobs/[jobId]/resolve/route.ts:42-60` verify JWT inline (comment at `:48-50` admits "Auth is verified inline"), trusting `claims.shopId`/`claims.role` from the token.
- Protections skipped vs `withAuth` (`src/lib/api/with-auth.ts:123-203`): DB user reload (`:146` — deleted users rejected), stale-token shop defense (`:148-150` — shop reassignment), fresh role from DB (`:154`, `:186-188`).
- Amplifier: refresh rotation re-mints access tokens **from the refresh token's stale claims without a DB read** (`jwt-auth.adapter.ts:447-452`); `revokeAllRefreshTokensForUser` runs only on password change/reset (`me/password/route.ts:88`, `auth/reset-password/route.ts:134`) — a demoted/reassigned/deleted user's chain survives up to the 30-day refresh TTL (`container.ts:482-483`) on these two routes only.
- Concrete today: `POST /api/v1/agents/token` (`agents/token/route.ts:14`) mints `{ sub: 'agent:<id>', shopId, role: 'staff' }`. `withAuth` rejects it (user lookup fails); the inline jobs routes **accept it** — any paired device can list and operator-resolve shop jobs. Cross-tenant impact is bounded (shopId comes from the device's own token) but the "must be a real user" invariant is broken.
- Contrast: 5 of 29+ shopkeeper routes use `withAuth` correctly (`devices/[deviceId]/route.ts:115/218/287`, `orders/[id]/route.ts:25/58`, `verify-payment:47`, `refund:35`, `payment-credentials:174/183/264`).
- **Remediation §8.2.**

### Finding 3 — Server-side tenant isolation — **VERIFIED STRONG, 2 exceptions**
- Correct enforcement (sample): `orders/[id]/route.ts:27-28` (`getByOwner` + `findByIdAndShop` — repo filter `{id, shopId}`, `order.repository.ts:88-91`); `devices/[deviceId]/route.ts:88-95` (`requireDevice` → 404 for foreign devices); `devices/[deviceId]/commands/route.ts:101-139` (cancel_job payload jobId re-checked against shop); `payment-credentials:174-185`; device side `agents/jobs/[id]/status:48`.
- No `/shops/me` route accepts shopId from body/URL as authorization (grep = 0 hits); unit-tested in `src/lib/api/cross-tenant-tests.test.ts`.
- **Exception (a):** the two jobs routes (Finding 2) scope by JWT claims instead of DB-backed session.
- **Exception (b): `shops/me/gmail/callback` — unauthenticated, trusts shopId from OAuth state (P3 today, P2 when sync ships).** `callback/route.ts:32-54`: state = `shopId:nonce`; only the nonce is compared to the cookie; the cookie set by `connect/route.ts:23-33` stores ONLY the nonce (not shopId/user). An authenticated attacker initiates their own connect flow, then replays the callback with `state=VICTIM_SHOP:<their-nonce>` + their own Google code → binds **their** Gmail refresh token to the victim shop's `ShopGmailConnection` (`:55-85`). Impact today: cross-tenant config poisoning (the payment-email consumer does not exist). **Remediation §8.3.**

### Finding 4 — Role validation — **VERIFIED SECURE**
- Role never client-supplied: register hardcodes `role:'owner'` (`auth/register/route.ts:356`); login issues from the DB row (`auth/login/route.ts:78`); Prisma `User.role` default 'owner' (`schema.prisma:122`); no route writes `User.role` from request input; admin users route read-only (`admin/users/route.ts:33`).
- `withAuth` enforces the fresh DB role; `withAdminGate` reloads the row, stale-shop check, re-checks current role ("the row may have been demoted", `admin/permissions.ts:412`), per-route permission registry (fail-closed parsing `:220-232`) + optional step-up (`:544-582`).
- Layered admin pages: Edge middleware HMAC gate (`middleware.ts:51-72`, fail-closed `:60-65`) + every admin API route re-validates in-route. Both layers confirmed.
- Minor (informational): schema comment says `owner | operator` while code uses `staff` — cosmetic; no API creates staff users yet (the only `staff` JWTs are device-minted, which interacts with Finding 2).

### Finding 5 — Device ownership validation — **PARTIALLY VERIFIED: one real gap (P2)**
- Enforced correctly: `withDeviceAuth` (`with-auth.ts:271-369`) — token hashed (v2 HMAC + pepper), agent row lookup, disabled 403 (`:323-333`), rotation-overlap read-only allowlist, per-agent rate limit; status/receipt/pending routes scope by the agent's own shop (`agents/jobs/[id]/status:48` `findByIdAndShop`); pairing: SHA-256 ticket hash only, 5-min expiry, atomic single-use consume (`companion/pair/route.ts:82, 103-115`), token = 32-byte CSPRNG, only HMAC hash stored (`:131-132`); ticket minting owner-authed (`pairing/begin:28-29`); `agents/register` resolves shop server-side (`:74`).
- **THE GAP — `POST /api/v1/agents/jobs/[id]/claim`:** `claim/route.ts:22-25` calls `claimTask(taskId, agent.id, agent.kind)` — **the agent's shopId is never passed or checked**. `claim-service.ts:49-99` loads by `{id}`, checks status/claimant only; the atomic update filters `{id, version}` — **no shopId predicate**. Consequence: a device of shop A holding a foreign job UUID can claim it, and the claim response hands back a **900-second presigned download URL for that shop's customer document** (`claim-service.ts:107-118`). `lease/renew` and `release` are claimant-bound but also unscoped (`:169-204, :225+`). Prerequisite: a leaked UUID (v4, not enumerable — logs/support screenshots realistically). **Remediation §8.4.**

### Finding 6 — Sensitive document access — **PARTIALLY VERIFIED (P3)**
- Read paths all gated: customer via token (`s/[slug]/files/[fileId]:25-29` requires `order.shopId === shop.id && order.customerToken === token`; `withOrderAccess` constant-time); shop via auth + tenant + order-scoped file lookup (`shops/me/orders/[id]/files/[fileId]/download:22-32`; collected/cancelled purge files `:35-39`); admin receives metadata + `customerToken` (Finding 1) but no direct download URL; no unauthenticated raw-file path (`storage/get` is dev-only + HMAC capability, `:24-33`); production documents reach devices only via 900-s presigned URLs minted per-claim, SHA-256-verified before printing.
- **The weakness:** upload `chunk`/`status`/`complete` are addressed by `uploadId` alone (`chunk/route.ts:23-31` — PUT append + DELETE abandon; `status:22-28`; `complete:32-35`); the `[slug]` segment is read and discarded (`:25`). The session DOES store `orderToken` (`uploads/init/route.ts:105-113`) but it is never re-verified post-init. A leaked `uploadId` (122-bit `crypto.randomUUID()`, `upload-sessions.ts:355` — travels in URLs/logs) can append attacker chunks (attacker-supplied checksum accepted), read progress, or cancel. Impact: upload **integrity** (poisoned document content the customer then prints) or DoS — not confidentiality. **Remediation §8.5.**

### Finding 7 — Payment and refund authorization — **VERIFIED SECURE (fail-closed throughout)**
- `confirm-payment` any shop role by design (operators at the counter; tenant-scoped in `order-flow.ts:105-1057`; payment state-machine transition enforced `:1070`); customer UTR submission never marks paid (`o/[token]/payment:10-12`).
- `verify-payment` owner-only (`:185`), tenant-scoped (`:52-54`), race-safe conditional transition (`:128-139`), blocks unpriced files (`:105-117`) and the UTR-bypass escape hatch (`:72-93`).
- `refund` owner-only ("staff cannot refund", `:59`), tenant-scoped (`:41-43`); no admin refund route exists (billing.write declared but no route consumes it).
- Client never trusted for payment success/amount: checkout re-prices server-side — "the request body is not even read" (`orders/[id]/checkout:23-28`); Razorpay checkout.js success handler verifies HMAC constant-time (`razorpay-webhook.ts:210-218`).
- Webhooks verify signatures and fail closed: Razorpay `X-Razorpay-Signature` + `timingSafeEqual` (`:162-168` → 400), tenant mismatch check, **mandatory amount check against the server-computed total** (`:63-67`), idempotency key, PAY-003 fail-closed re-verification against the provider before marking paid; PhonePe v2 SHA-256 auth header + `timingSafeEqual` (401 on failure, `phonepe-v2-webhook.ts:39-47, 133-134`; failed events leave orders unpaid `:245-254`); ToroPay HMAC (`toropay-webhook.ts:75-87`); Paytm adapter checksum (`webhook.service.ts:196-208`). Reconciliation cron uses the provider status API + `CRON_SECRET` bearer, fails closed when unset.

---

## 2. Cross-cutting verifications

- **`withAuth` (defined `src/lib/api/with-auth.ts:123-203`):** HS256 JWT verify (iss/aud/exp/type enforced, constant-time signature compare per `jwt-auth.adapter.ts`), DB user reload, stale-token shopId rejection, fresh-role principal, role gate, DB-backed 2FA admin-cookie fallback.
- **Admin pages** gated by Edge middleware (fast HMAC check) AND every admin API route re-validates in-route — layered defence confirmed.
- **Carried from Phase 0 (unchanged at `ba30b6c`, listed for completeness):** rate limiters fail OPEN on cache errors (P2-1); `setup-database` secret via `?key=` query (P2-2); console API manual validation incl. financial `PUT /api/console/pricing` (P2-3); Gmail callback internal error text reflected into redirect `?msg=` (P2-4, folded into §8.3); `native-printer` ZIP reflects `x-forwarded-host` into `pair.bat` origin (P3-12).

## 3. Severity register (this phase)

| # | Finding | Severity | Status |
|---|---|---|---|
| S-1 | Cross-tenant job claim (`agents/jobs/[id]/claim` unscoped) | **P2** | Open — §8.4 |
| S-2 | Two job endpoints bypass `withAuth` (+ refresh rotation without user read) | **P2** | Open — §8.2 |
| S-3 | Gmail callback trusts state shopId | P3→P2 when sync ships | Open — §8.3 |
| S-4 | Admin orders expose `customerToken` wholesale | P3 | Open — §8.1 |
| S-5 | Upload chunk/status/complete by uploadId alone | P3 | Open — §8.5 |
| S-6 | Rate-limit fail-open; setup-database `?key=`; console manual validation; native-printer origin reflection | P2/P3 | Carried (Phase 0 P2-1/2/3, P3-12) |
| — | Tenant isolation, role validation, payment/refund authz, webhook signatures | — | VERIFIED SECURE |

## 4. What was NOT found (verified absences)

- No unauthenticated document read path; no client-trusted price/role/ownership anywhere; no mock production data; `/dev/*` fail-closed in production; webhooks fail-closed; `subscription/dev/simulate` double-gated (403 in production + simulator-only); demo accounts empty in production; no dead links (Phase 0 §9.3 #10 + this audit).

---

## 5-8. Remediation register (documented separately per the phase rules — no scope expansion)

### §8.1 customerToken exposure (S-4, P3)
Drop `customerToken` from `GET /api/v1/admin/orders`, `admin/orders/[id]`, `admin/shops/[id]` payloads. If support workflows need order access, mint a scoped, audited, step-up-gated "act as order" link on demand instead. Files: `src/app/api/v1/admin/orders/route.ts:40`, `.../[id]/route.ts:27`, `admin/shops/[id]/route.ts:47`.

### §8.2 Inline-auth bypass (S-2, P2)
Rewrite `GET /api/v1/shops/me/jobs` and `POST .../jobs/[jobId]/resolve` as `withAuth(handler, ['owner','staff'])` using `principal.shopId`. Optionally add a user-existence check (or `jti`-based revocation) to refresh rotation (`jwt-auth.adapter.ts:447-452`). Files: `src/app/api/v1/shops/me/jobs/route.ts:17-28`, `.../jobs/[jobId]/resolve/route.ts:42-60`.

### §8.3 Gmail callback (S-3)
Store `shopId` (or `HMAC(userId, shopId, nonce)`) in the connect cookie and compare BOTH halves at callback; sanitize the reflected `?msg=` (Phase 0 P2-4). Files: `src/app/api/v1/shops/me/gmail/{connect,callback}/route.ts`.

### §8.4 Cross-tenant claim (S-1, P2)
Pass `{ agent, shopId }` from `withDeviceAuth` into `claimTask` and reject when `t.shopId !== agentShopId` (mirror `findByIdAndShop`); apply the same predicate to `lease/renew` and `release`; add a cross-tenant claim case to `cross-tenant-tests.test.ts`. Files: `src/app/api/v1/agents/jobs/[id]/claim/route.ts:22-25`, `src/lib/queue/claim-service.ts:49-99, 169-204`.

### §8.5 Upload capability (S-5, P3)
Require `?token=` (the session's `orderToken`) on chunk/status/complete, or key the session lookup by `(slug, uploadId, token)` — the data is already on the session row (`uploads/init/route.ts:105-113`). Files: `src/app/api/v1/s/[slug]/uploads/{chunk,status,complete}/route.ts`.

All five remediations are **code-level fixes requiring no destructive migration and no production data change**; each should ship with a regression test (the cross-tenant suite exists and is the natural home).
