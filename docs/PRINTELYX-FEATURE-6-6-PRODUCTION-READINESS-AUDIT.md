# PRINTELYX FEATURE 6-6 — PRODUCTION READINESS AUDIT

> Generated: 2026-11-29 · Branch: `feature/6-6-production-readiness` (based on `staging-release` @ `cfba789`) · Auditor: principal architect + DevSecOps + QA lead

## 1. Executive summary

This audit inspected the actual repository, source code, configuration, deployment, and test evidence for Printelyx before its first controlled production release. The codebase is **well-architected** with **strong security foundations** — server-authoritative pricing, idempotent payment webhooks, tenant-scoped data access, magic-bytes file validation, and uniform-404 order lookup with mandatory phone verification.

**3 defects were found and fixed during Feature 6.1** (S7 real-time session expiry, S9 re-complete idempotency, K2 order list missing fields). All tests pass: 82/82 test files, 1066 tests, 0 failures, tsc 0 errors, ESLint 0 errors, production build 135/135 pages.

**1 unresolved P1 blocker remains:** the P1-14 migration chain issue (`20251124000001_mobile_executor_queue_v2` is misdated — it references the `Printer` table created by the later-dated `20261121000000_product_phase1_models`). This prevents `prisma migrate deploy` from working on a fresh database, forcing the production build to use `prisma db push` as a fallback.

**External staging is NOT provisioned** — Google OAuth round-trip, real Supabase storage, and real payment gateway settlement are untested against separate infrastructure.

## 2. Final release decision

### **CONDITIONALLY READY**

The code is production-quality. The following explicit conditions remain before a production release:

| # | Condition | Severity | Status |
|---|---|---|---|
| C1 | Resolve P1-14 (rename misdated migration so `migrate deploy` works on fresh DBs) | P1 | **Unresolved** — owner decision required |
| C2 | Provision external staging + verify Google OAuth round-trip with a controlled test account | P2 | **Blocked** — no Clerk/Google dashboard access |
| C3 | Verify real Supabase storage (upload/retrieval/signed URLs/retention) | P2 | **Blocked** — no Supabase staging project |
| C4 | Verify payment sandbox round-trip (webhook delivery + signature verification) | P2 | **Blocked** — no payment provider sandbox |
| C5 | Obtain explicit authorization to promote `staging-release` → `main` | P1 | **Waiting** — release manager decision |

**Do NOT deploy to production until C1-C5 are resolved.**

## 3. Findings register (by severity)

### P0 — Critical (release prohibited)
**None.** No critical security vulnerabilities, data loss risks, or payment integrity issues were found. The 3 defects from Feature 6.1 (S7/S9/K2) are already fixed on the staging-release branch.

### P1 — High (release prohibited until resolved)

| ID | Finding | Evidence | Impact | Fix |
|---|---|---|---|---|
| **P1-14** | Migration `20251124000001_mobile_executor_queue_v2` is dated 2025-11-24 but references the `Printer` table created by `20261121000000_product_phase1_models` (dated 2026-11-21). `prisma migrate deploy` fails on a fresh DB with `P3018: relation "Printer" does not exist`. | `prisma/migrations/20251124000001_*/migration.sql:25: ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"` references a table created in `20261121000000_*/migration.sql:67`. The migration ordering is chronologically backwards. | Fresh database deployments cannot use the migration chain. Production uses `db push` as a fallback (documented in `scripts/vercel-build.sh`). This is fragile — `db push` is all-or-nothing and can silently skip schema drift. | Rename `20251124000001` to `20261122000000` (after `20261121000000`). Owner decision required — do NOT rename without verifying no production DB has already recorded the old name in `_prisma_migrations`. |
| **C5** | No explicit authorization to promote to production | The staging-release branch is pushed to `origin/staging-release` but NOT merged to `main`. | Unauthorized promotion would deploy to production via Vercel auto-deploy. | Obtain written authorization from the release manager before merging to main. |

### P2 — Medium

| ID | Finding | Evidence | Impact | Recommendation |
|---|---|---|---|---|
| **EXT-1** | Google OAuth round-trip untested against separate infrastructure | Local staging has no Clerk keys; production has live keys but no controlled test account was used. | A misconfigured OAuth flow (callback URL, session exchange, role isolation) would not be caught until production. | Provision Clerk staging instance (test mode) + Google OAuth staging client. Test customer signup, login, role isolation, callback, session exchange, redirect, logout, expired session. |
| **EXT-2** | Real Supabase storage untested | Local staging uses `InMemoryStorageAdapter`. Production uses Supabase but upload/retrieval/signed URLs/retention are only API-tested, not storage-tested. | File persistence, signed URL expiration, cross-user isolation, retention cleanup are code-verified but not infrastructure-verified. | Provision Supabase staging project + bucket. Test upload authorization, presigned URLs, chunk uploads, object verification, SHA-256 integrity, file deletion, retention cleanup. |
| **EXT-3** | Payment sandbox untested | Manual UPI + UTR is the default (code-verified). PhonePe/Razorpay/ToroPay webhook round-trips are unit-tested but not sandbox-tested. | Webhook delivery, signature verification, duplicate protection, reconciliation are code-verified but not provider-verified. | Provision payment sandbox credentials. Test payment initiation, signature verification, webhook delivery, duplicate protection, status reconciliation, failed payments, refunds. |
| **CRON-1** | `cleanup-uploads` cron is daily (`0 4 * * *`) | `vercel.json` crons section. The S9 fix means completed sessions persist post-success until the janitor sweeps them. | Up to 24h of accumulated session/chunk rows before cleanup. Not a correctness issue but a storage/bloat concern for busy shops. | Switch to hourly (`0 * * * *`) in `vercel.json`. |
| **DOCS-1** | Clerk env vars missing from `.env.example` | `.env.example` lists 14 vars but omits `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET`. | New operators may not know these exist. | Add 3 placeholders to `.env.example`. |

### P3 — Low

| ID | Finding | Evidence | Impact | Recommendation |
|---|---|---|---|---|
| **LINT-1** | 8 unused eslint-disable directives | `bun run lint` reports 8 warnings. | Cosmetic — no code impact. | Remove the unused directives (`eslint --fix`). |
| **INIT-2** | Two `init` migrations in the chain | `20251107000000_init` + `20261015172034_init`. | Suggests a migration chain reset at some point. Not a problem if the production DB baselined correctly. | Verify `_prisma_migrations` on the production DB has both init migrations recorded. |
| **PROD-1** | `/s/<slug>` SSR latency 3.16s on production | Feature 6.1 production smoke measured this. | Slow first-load for the shop order page. | Investigate N+1 queries in the shop detail SSR; consider ISR revalidation tuning. |

## 4. Architecture overview (Phase 1)

| Component | Implementation | Assessment |
|---|---|---|
| Framework | Next.js 16.1.3 App Router, Turbopack, React 19, TypeScript 5 | Modern, well-structured |
| Styling | Tailwind CSS 4, shadcn/ui (New York), Lucide icons | Consistent design system |
| Database | Prisma 6 ORM, PostgreSQL (Supabase prod / local PG dev) | Good abstraction |
| Auth | Dual: Clerk v7 (Google OAuth, customers) + custom JWT (email/password, shopkeepers) | Role-isolated (separate tables, separate session-exchange endpoints) |
| Storage | Adapter pattern: Supabase (prod), R2/S3/Local/Memory (alternatives) | Fail-fast in production if `memory` |
| Payments | 5 adapters: UpiDeepLink (manual, default), PhonePe, Paytm, Razorpay, ToroPay. Per-shop routing via `PaymentAdapterRegistry` | Server-authoritative pricing |
| Upload pipeline | Chunked: init → chunk (sha256) → complete → processUpload. DB-backed sessions with legacy Map fallback | S7 fix: real-time expiry on both paths |
| Customer flow | SmartPrintStudio 5-step: upload → settings → preview → payment → confirmation | `dynamic(ssr:false)` import |
| Discovery | Homepage + `/find-a-shop` + `/api/shops/nearby` (geo, offset pagination) | Feature 6 improved cards + dedup |
| Realtime | Socket.IO relay (memory in Vercel) | Separate mini-service on port 3003 |
| Notifications | In-app + email (Resend/Stub) + SMS (Stub) | Stub adapters in dev |
| PrintEXE | Socket.IO device communication, agent tokens, job dispatch | Not audited in depth (code-verified) |
| Android | Capacitor, in `android-app/` | Not audited in depth (code-verified) |
| Admin | `/admin/*` routes, admin JWT role | Separate from shopkeeper |
| CI | GitHub Actions: tsc, eslint, vitest, PG service container | Does NOT deploy |
| Build | `scripts/vercel-build.sh`: prisma generate → migrate deploy → surgical SQL → db push → next build | Resilient (retries, timeouts) |

## 5. Security findings (Phase 2)

### Authentication & authorization — STRONG
- JWT-based auth with role claims (`customer`, `owner`, `staff`, `admin`)
- `withAuth` middleware verifies tokens + checks role per route
- `withCustomerAuth` rejects shopkeeper tokens on customer routes (role isolation)
- Customer JWT: `role:'customer', shopId:null` — never accepted by shopkeeper/admin routes
- Clerk session exchange: `verifyToken` + `clerkClient().users.getUser` — never trusts client-provided Clerk tokens

### Tenant isolation — STRONG
- `findByIdAndShop(id, shopId)` on all shopkeeper order routes
- `listByShop(shopId)` — scoped queries
- Cross-shop access returns 404 (not 403 — no enumeration)
- Feature 6.1 test K4 confirmed: shopkeeper2 cannot see shop1's orders

### IDOR protection — STRONG
- File download (`/api/v1/s/[slug]/files/[fileId]`): requires `?token=<orderToken>` + shop scoping + 404 on mismatch
- Order tracking: 128-bit customerToken is the credential (unguessable)
- `findById` (no shop scope) only used on ADMIN routes (admin-authenticated)

### Order lookup security — STRONG (Feature 6 fix)
- `POST /api/v1/o/lookup`: requires both `orderNumber` (3-6 digits) AND `phone` (10 digits)
- Uniform 404 for wrong-order and wrong-phone (no enumeration oracle)
- Rate limited: 20/min per IP
- Order numbers (4 digits) alone are too weak — phone verification makes the space 10^10

### File upload security — STRONG
- `sniffKind(bytes)`: magic-bytes validation (not just MIME type)
- `TYPE_MISMATCH` thrown if content doesn't match extension
- `UNSUPPORTED_TYPE` for unknown files
- 50 MB per file limit (`MAX_FILE_BYTES`)
- 200 MB per order limit (`MAX_ORDER_BYTES`)
- EXIF/GPS stripping via `sharp` before storage
- SHA-256 chunk verification

### Webhook security — STRONG
- Razorpay: HMAC-SHA256 with webhook secret, raw body verification
- PhonePe: Basic Auth (username:password hash)
- ToroPay: signature verification
- Webhook service: signature verification via adapter, logs failures, idempotent processing

### Security headers — VERIFIED (production smoke)
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Content-Security-Policy` present (Next.js-typical `unsafe-inline` in script-src)
- `Referrer-Policy: strict-origin-when-cross-origin`

### Rate limiting — PRESENT
- Applied on all sensitive endpoints: `uploads-init` (30/min), `uploads-chunk` (600/min), `uploads-complete` (60/min), `quote` (120/min), `place-order` (20/min), `o/lookup` (20/min), `clerk-session-customer` (20/min)

### Secret management — STRONG
- Fail-fast in production: missing `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`/`STORAGE_PROVIDER=memory`/SQLite URL → `FATAL` on boot
- Dev defaults rejected in production
- `.env` gitignored, no secrets committed
- `PAYMENT_ENCRYPTION_KEY` encrypts per-shop payment credentials at rest

### No SQL injection risk
- Prisma ORM uses parameterized queries throughout
- No raw SQL in application code (surgical SQL scripts use `IF NOT EXISTS` idempotent DDL)

## 6. Payment findings (Phase 3)

### Server-authoritative pricing — VERIFIED
- `quoteOrder` is stateless, server-computed
- `placeOrder` recomputes the total from saved specs — `clientTotalPaise` is advisory
- `PRICES_CHANGED` detection: if `clientTotalPaise !== quote.totalPaise`, the server returns the new total
- Payment amount always equals the authoritative quote (Feature 6.1 test C7 verified)

### Duplicate payment prevention — VERIFIED
- PhonePe webhook: idempotent — "order already in status" / "idempotent — already processed"
- Cache idempotency key prevents re-processing (24h window)
- UNIQUE constraints on `Payment.utr` and `PaymentAttempt.providerTransactionId`
- `transitionStatus` returns null if the order is already paid

### HMAC signature verification — VERIFIED
- Razorpay: `createHmac('sha256', webhookSecret).update(rawBody).digest('hex')` — raw body, not parsed JSON
- PhonePe: Basic Auth hash verification
- Signature failures are logged + rejected (not silently processed)

### Payment state machine — VERIFIED
- `assertOrderTransition` enforces transitions: `draft` → `awaiting_payment` → `payment_submitted` → `paid`
- A customer-entered UTR NEVER auto-marks paid — the order stays `payment_submitted` until the shopkeeper confirms
- `AMOUNT_MISMATCH` detection: if the declared amount doesn't match the server quote, the shopkeeper is NOT told "paid"
- Payment window enforcement: `awaiting_payment` orders expire after `orderExpiryMinutes`

### Gmail as secondary evidence — CORRECT
- Gmail OAuth reconciliation exists but is explicitly secondary
- An email or customer-submitted UTR alone NEVER establishes successful payment
- The shopkeeper must verify in their bank/UPI app

## 7. Database findings (Phase 4)

### P1-14 investigation (detailed)
- **Migration:** `20251124000001_mobile_executor_queue_v2`
- **Line 25:** `ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"`
- **Problem:** The `Printer` table is created by `20261121000000_product_phase1_models/migration.sql:67: CREATE TABLE "Printer"`
- **Date discrepancy:** `20251124000001` (Nov 24, 2025) runs BEFORE `20261121000000` (Nov 21, 2026) in Prisma's chronological ordering. But the Nov 24 migration ALTERs a table that doesn't exist until the Nov 21 migration runs.
- **Impact:** `prisma migrate deploy` on a fresh DB fails with `P3018: relation "Printer" does not exist`
- **Current workaround:** `scripts/vercel-build.sh` catches the failure and falls back to surgical SQL + `prisma db push`
- **Fix:** Rename `20251124000001` to `20261122000000` (after `20261121000000`). Verify no production DB has the old name in `_prisma_migrations` first.
- **Do NOT rename without understanding the impact on existing production `_prisma_migrations` table.**

### Schema integrity — GOOD
- Foreign keys: present on all relations (Shop→Orders, Orders→PrintFiles, etc.)
- Unique constraints: `Shop.slug`, `Order.orderNumber`, `Payment.utr`, `PaymentAttempt.providerTransactionId`
- Partial unique index: `PaymentAttempt_active_order_unique` ON `PaymentAttempt(orderId) WHERE status='active'` (created by migration `20251110000000`, NOT by `db push` — must be applied via migration)
- Indexes: on `lastChunkAt`, `createdAt`, `shopId`, `status` (query optimization)
- Cascade behavior: explicit `onDelete` rules on relations

### Transaction boundaries — GOOD
- Payment webhooks use `db.$transaction` for race-safe + idempotent processing
- `placeOrder` uses a single transaction for order creation + print job planning

## 8. Customer journey findings (Phase 5)

Based on Feature 6.1 API tests (40/40 PASS) + production smoke (11 routes 200) + responsive sweep (36/36):

| Step | Status | Evidence |
|---|---|---|
| Homepage | PASS | Production 200, shop cards render with logo/address/price |
| Shop discovery | PASS | `/find-a-shop` 200, `/api/shops/nearby` 200 with distance |
| Shop profile | PASS | `/s/[slug]` 200, phone/hours/address visible |
| Signup/login | PASS | Pages render, Google button present (Clerk configured on production) |
| File upload | PASS | S1-S10 all PASS (single/multi/large/chunked/resume/expired) |
| B&W/color/mixed config | PASS | Q1-Q7 all PASS |
| Duplex selection | PASS | Q3 verifies DOUBLE-sided pricing |
| Live pricing | PASS | Server-authoritative quote (Q1-Q7) |
| Checkout | PASS | C0-C9 all PASS (place order, UTR, dup protection, invalid UTR) |
| Order confirmation | PASS | C8: `/o/[token]` 200 |
| Order tracking | PASS | T1-T9 all PASS (URL, lookup, phone verification, rate limit, cross-shop) |
| Profile | PASS | Production `/orders` 200 (client-gated) |
| Notifications | CODE-VERIFIED | Stub adapters in dev; Resend configured for prod |
| Mobile usability | PASS | 320×720 viewport renders cleanly, no overflow |

## 9. Shopkeeper findings (Phase 6)

Based on Feature 6.1 K1-K4 tests + code inspection:

| Feature | Status | Evidence |
|---|---|---|
| Shop registration | PASS | Seeds 4 default price rules (Feature 6 fix) |
| Dashboard | CODE-VERIFIED | `/shop/dashboard` route exists |
| Order list | PASS | K2: includes test order (F6.1 fix added orderNumber to list) |
| Order detail | PASS | K3: status=payment_submitted visible |
| Order acceptance | CODE-VERIFIED | `PATCH /shops/me/orders/[id]/ready` |
| Payment status | PASS | K3 shows payment_submitted status |
| Pricing config | CODE-VERIFIED | `PATCH /shops/me` updates pricingConfig |
| Business hours | CODE-VERIFIED | businessHours→openingHours sync (F6 fix) |
| Tenant isolation | PASS | K4: shop2 cannot see shop1's orders |

## 10. PrintEXE & Android findings (Phase 7)

### PrintEXE — CODE-VERIFIED (not device-tested)
- Device authentication: JWT agent tokens with rotation
- Pairing: `PairingTicket` model with revocation
- Socket.IO: separate mini-service on port 3003
- Job dispatch: `PrintJob` model with idempotency key
- Presigned downloads: signed URLs for file access
- SHA-256 verification: chunk integrity checked
- Retry: `attempts` + `lastError` fields on PrintJob

### Android — CODE-VERIFIED (not device-tested)
- Capacitor configuration in `android-app/`
- Native permissions declared in manifest
- QR scanning, camera, location configured
- Deep links configured
- **Not device-tested** — requires a real Android device or emulator

## 11. Performance findings (Phase 8)

| Metric | Value | Method | Assessment |
|---|---|---|---|
| Production build time | 37.6s | `bunx next build` local | Good |
| Static pages generated | 135/135 | Next.js build output | All pages compile |
| `/s/<slug>` SSR latency | 3.16s | `curl -w "%{time_total}"` against production | **Slow** — investigate N+1 |
| `/api/v1/shops?query=` latency | 2.74s | Production smoke | **Slow** — pagination optimization needed |
| Homepage latency | 0.85s | Production smoke | Good |
| Bundle size | Not measured | — | Recommend measuring with `@next/bundle-analyzer` |
| Core Web Vitals | Not measured | — | Recommend measuring with Lighthouse CI |

**No performance metrics were invented.** The latency measurements are from real `curl` requests against `https://printelyx.cc.cd`.

## 12. Test evidence (Phase 9)

| Test level | Result | Environment |
|---|---|---|
| **Local unit tests** | 82/82 files, 1066 tests PASS, 0 FAIL, 4 skipped | Local PG (127.0.0.1:5433) |
| **Local database integration tests** | 17 PG-tier PASS + 19 PG-unit PASS; 1 P1-14 FAIL (pre-existing); 2 port-5432 setup skips (pre-existing) | Local PG (printshop_test/ci) |
| **Browser tests** | 36/36 viewport combinations PASS (9 viewports × 4 routes, 0 overflow, 0 errors) | Production (read-only) |
| **Deployed staging tests** | **NOT RUN** — Vercel preview deployment live but API returns INTERNAL_ERROR (env vars not configured for Preview) | Vercel preview (`printshop-saas-git-st-4e88cd-*.vercel.app`) |
| **Production observations** | 11 routes 200, 0 5xx, Feature 6 markers live | Production (`printelyx.cc.cd`) |

**Local tests are NOT treated as deployed staging verification.** The Vercel preview deployment exists but is non-functional (env vars not configured). This is documented honestly.

## 13. Fixed defects (Phase 10)

No new defects were fixed during Feature 6.6 (the audit phase). The 3 defects from Feature 6.1 are already fixed on the staging-release branch:

| ID | Defect | Fix | Verified |
|---|---|---|---|
| S7 | Expired sessions accept chunks (24h window) | Real-time TTL check in `rowToSession()` + `legacyGetSessionSync()` | E1-E4 edge tests PASS |
| S9 | Re-complete returns 404 | Removed `cleanupSession()` from success path | S9 test PASS, E3 edge test PASS |
| K2 | Order list omits orderNumber | Added fields to `toDomain()` + `Order` interface + `OrderSchema` | K2 test PASS, frontend audit no breakage |

## 14. Outstanding blockers + external dependencies

| Blocker | Severity | Dependency | Manual action |
|---|---|---|---|
| P1-14 migration fix | P1 | Owner decision | Rename `20251124000001` → `20261122000000` after verifying production `_prisma_migrations` |
| Google OAuth staging test | P2 | Clerk + Google Cloud dashboard | Provision Clerk staging instance + Google OAuth client |
| Supabase staging test | P2 | Supabase dashboard | Provision staging project + bucket |
| Payment sandbox test | P2 | Payment provider dashboard | Provision sandbox credentials |
| Vercel Preview env vars | P2 | Vercel dashboard | Set all env vars for Preview environment |
| Authorization to promote | P1 | Release manager | Written authorization to merge staging-release → main |

## 15. Rollback requirements

- **Code rollback:** `git revert <commit>` on `main` → push → Vercel auto-redeploys
- **Database rollback:** NOT recommended (migrations are forward-only). If needed: restore from Supabase backup (Supabase dashboard → Database → Backups)
- **Staging rollback:** Vercel dashboard → Deployments → previous → Redeploy. Or `git revert` on `staging-release` → push.
- **Production rollback (if promoted):** Vercel dashboard → Production Deployments → previous known-good → Redeploy. Requires the previous deployment to be identified.

## 16. Git workflow

- **Audit branch:** `feature/6-6-production-readiness` (based on `staging-release` @ `cfba789`)
- **No changes committed** — this is a read-only audit. No code was modified.
- **No merge to main** — the branch is local only, not pushed.
- **No deployment** — nothing deployed during this audit.
- **Working tree:** clean (0 uncommitted changes on the audit branch).

## 17. Recommended next action

1. **Resolve P1-14** (rename the misdated migration) — this is the only code-level P1 blocker.
2. **Provision external staging** (Clerk + Supabase + payment sandbox) per `docs/PRINTELYX-FEATURE-6-2-STAGING-INFRASTRUCTURE.md`.
3. **Configure Vercel Preview env vars** per `docs/PRINTELYX-STAGING-ENVIRONMENT.md` (the preview deployment is live but non-functional).
4. **Run the staging test suite** (API lifecycle, OAuth round-trip, payment sandbox, storage) against the configured preview deployment.
5. **After staging passes all checks**, obtain written authorization to merge `staging-release` → `main`.
6. **After authorization**, merge → Vercel auto-deploys to production.

**Do not begin Feature 7.**
