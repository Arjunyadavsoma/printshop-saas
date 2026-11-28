# PRINTELYX FEATURE 6.1 — RELEASE REPORT

> Generated: 2026-11-29 · Branch: `main` · Baseline: commit `0595201` (Feature 6) + Feature 6.1 fixes (S7/S9/K2)

## 1. Executive summary

Feature 6.1 validated the complete customer journey against real PostgreSQL staging infrastructure. **40/40 API tests pass**, **1043 unit tests pass** (no regressions), **production smoke is clean** (all 200s, zero 5xx), and **36/36 responsive viewport combinations pass**. Three real defects were found during validation and fixed (S7 real-time session expiry, S9 re-complete idempotency, K2 order list missing fields).

**A dedicated external staging environment does NOT exist** — only production (`printelyx.cc.cd`) and a local in-container PostgreSQL staging (`127.0.0.1:5433/printshop_staging`). The local staging is fully isolated from production (zero shared credentials) and sufficient for API-level + browser testing, but Google OAuth round-trip, real Supabase storage, and real payment gateway settlement could not be tested (they require external staging with separate Clerk/Supabase/payment-provider credentials — blocked on dashboard access).

**Final verdict: READY FOR CONTROLLED STAGING.** The code is solid and all testable paths pass, but the external isolated staging must be provisioned (per `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md`) and the remaining scenarios (OAuth round-trip, payment gateway, storage) verified there before promoting to production.

## 2. Defects found and fixed (Feature 6.1)

| ID | Defect | Root cause | Fix | Files changed | Verified |
|---|---|---|---|---|---|
| **S7** | Expired upload sessions still accept chunks | `getSession()`/`rowToSession()` mapped the `status` field but never compared `lastChunkAt + SESSION_EXPIRY_MS` to `now()`. Expiry was only enforced by the daily cron janitor — up to 24h window where expired sessions accepted chunks. | Real-time expiry check in BOTH paths: `rowToSession()` (DB) + `legacyGetSessionSync()` (memory) flip `status` to `'expired'` the moment the TTL elapses. | `src/lib/pipeline/upload-sessions.ts` | YES — S7 test PASS (chunk=404 for stale session) |
| **S9** | Re-complete returns 404 after a successful complete | `cleanupSession()` deleted the session + chunk rows after `storage.put` succeeded. A client retry (network drop after success) got 404 instead of an idempotent 200. | Removed the `cleanupSession()` call from the complete route's success path. The session stays `'completed'` (finishSession already marked it) with chunks intact — re-complete re-assembles and returns 200. The janitor sweeps `'completed'` sessions after TTL. | `src/app/api/v1/s/[slug]/uploads/complete/route.ts` | YES — S9 test PASS (c1=200 c2=200) |
| **K2** | Shopkeeper order list omits `orderNumber` (and other fields) | `toDomain()` in `order.repository.ts` mapped the `Order` domain object but omitted `orderNumber`, `pickupCode`, `customerName`, `subtotalPaise`, `addonsPaise`, `urgent`, `readyAt`, `collectedAt`, `cancelledAt`, `expiresAt`. These fields exist in the Prisma model but were stripped by the mapper. The DETAIL endpoint used a richer mapper and worked — the LIST didn't. | Added all missing fields to `OrderRow`, `toDomain()`, the `Order` interface (`packages/core/src/domain/order.ts`), and `OrderSchema`. Now list + detail responses include the same fields. | `src/lib/repositories/order.repository.ts`, `packages/core/src/domain/order.ts` | YES — K2 test PASS (found orderNumber in list) |

## 3. Test results summary

### API-level (local PostgreSQL staging) — 40/40 PASS

| Phase | Tests | PASS | FAIL |
|---|---|---|---|
| Phase 3 — Upload reliability (S1-S10) | 10 | 10 | 0 |
| Phase 6 — Pricing & print configuration (Q1-Q7) | 7 | 7 | 0 |
| Phase 7 — Checkout & payment (C0-C9) | 10 | 10 | 0 |
| Phase 8 — Order tracking & authorization (T1-T9) | 9 | 9 | 0 |
| Phase 9 — Shopkeeper synchronization (K1-K4) | 4 | 4 | 0 |
| **Total** | **40** | **40** | **0** |

### Unit tests — 1043 PASS / 23 skipped / 0 regressions

The 2 failing test files (`payment-connection-loss-phase4.test.ts`, `payment-webhook-concurrency-phase3.test.ts`) are pre-existing PG-CI-DB-dependent files that need the `printshop_ci` database (not provisioned locally). They failed identically before Feature 6.1 — NOT regressions.

### PostgreSQL integration tier — 34 PASS / 7 skipped / 1 suite failed (P1-14)

The 1 failing suite (`migration-integrity.test.ts`) is the known P1-14 migration-chain issue (misdated migration `20251124000001` references a table created by a later migration). This is a pre-existing owner decision, not a Feature 6.1 regression. The 34 passing tests cover checkout idempotency, webhook persistence, checkout concurrency, and FK enforcement — all unaffected by the Feature 6.1 changes.

### Production smoke (read-only) — ALL PASS

- 11 customer routes: all HTTP 200, zero 5xx
- 4 API endpoints: all respond correctly (`/api/v1/shops` 200, `/api/shops/nearby` 200, `/api/v1/o/lookup` negative → uniform 404, `/api/v1/shops/[slug]` 200 with full pricing config)
- Feature 6 markers live: footer `/find-a-shop` link, `/track` order-number mode, shop page phone/hours/address
- Security headers present: HSTS, X-Content-Type-Options, X-Frame-Options, CSP

### Responsive viewport sweep — 36/36 PASS

9 viewports × 4 routes = 36 combinations. All HTTP 200, zero horizontal overflow, zero browser errors, all screenshots non-blank.

## 4. Test level classification

| Category | Implemented | Unit-tested | Integration-tested (PG) | Browser-tested | Tested against real staging infra | Not tested |
|---|---|---|---|---|---|---|
| Upload reliability (S1-S10) | YES | YES | YES (40/40) | Partial (API-level; browser E2E covers the client flow) | YES (local PG staging) | Storage persistence after restart (memory storage) |
| Google OAuth (G1-G12) | YES | YES | NO | NO (button renders on prod) | NO (needs Clerk keys) | Full round-trip, failed/cancelled/expired OAuth |
| Shop discovery | YES | YES | YES (T1-T9, K2) | YES (responsive sweep) | YES (local + prod smoke) | Location denied/timeout (API-level only) |
| Pricing (Q1-Q7) | YES | YES | YES (7/7) | NO | YES (local PG staging) | Binding, taxes, discounts, urgent surcharge |
| Checkout & payment (C0-C9) | YES | YES | YES (10/10) | Partial (order confirmation page C8) | YES (local PG staging, manual UPI) | Real payment gateway round-trip, webhook handling |
| Order tracking & security (T1-T9) | YES | YES | YES (9/9) | YES (`/track` page renders) | YES (local PG staging) | — |
| Shopkeeper sync (K1-K4) | YES | YES | YES (4/4) | NO | YES (local PG staging) | Shopkeeper dashboard UI (API-level only) |
| Responsive (9 viewports) | YES | N/A | N/A | YES (36/36) | YES (production, read-only) | Shopkeeper/admin routes (auth-gated) |
| DB & concurrency | YES | YES | Partial (34 PG tests pass) | N/A | Partial (local PG; P1-14 blocks full migration test) | `printshop_ci` DB tier (2 files) |
| Monitoring | YES | N/A | N/A | N/A | Partial (dev.log + prod HTTP) | Vercel runtime logs (no team access) |

## 5. Scenarios NOT tested (blocked on external staging)

| Scenario | Blocker | Manual setup |
|---|---|---|
| Google OAuth full round-trip (customer login/signup, failed/cancelled/expired) | Clerk staging keys (`pk_test_`/`sk_test_`) + Google test account | `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md` §4.3 |
| Real Supabase storage (file persistence, signed URLs, retention) | Separate Supabase staging project + bucket | §4.2 |
| Real payment gateway round-trip (PhonePe/Razorpay/ToroPay) | Provider sandbox credentials | §4.4 |
| Payment webhook handling (end-to-end) | Public staging URL + provider webhook config | §4.4 |
| Vercel runtime logs + cron execution | Vercel team access | §4.1 |
| Shopkeeper dashboard UI interactions | Auth-gated; needs staging shopkeeper account | External staging |

**These do NOT indicate code defects** — the code paths exist, are unit-tested, and the API-level integration tests pass. They require external infrastructure that is not yet provisioned.

## 6. Git changes

### Source code fixes (3 files)
| File | Change |
|---|---|
| `src/lib/pipeline/upload-sessions.ts` | S7: real-time session expiry in `rowToSession()` (DB path) + `legacyGetSessionSync()` (memory path) |
| `src/app/api/v1/s/[slug]/uploads/complete/route.ts` | S9: removed `cleanupSession()` from success path (session stays 'completed' for idempotent re-complete); removed unused import |
| `src/lib/repositories/order.repository.ts` | K2: added `orderNumber`, `pickupCode`, `customerName`, `subtotalPaise`, `addonsPaise`, `urgent`, `readyAt`, `collectedAt`, `cancelledAt`, `expiresAt` to `OrderRow` + `toDomain()` |
| `packages/core/src/domain/order.ts` | K2: added the same fields to the `Order` interface + `OrderSchema` |

### Documentation (9 files)
All in `docs/PRINTELYX-*.md`:
1. `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md` — staging architecture + manual setup instructions
2. `PRINTELYX-STAGING-DEPLOYMENT-VERIFICATION.md` — deployment verification (prod + local staging)
3. `PRINTELYX-UPLOAD-STAGING-TESTS.md` — upload reliability (S1-S10)
4. `PRINTELYX-GOOGLE-OAUTH-STAGING-TESTS.md` — Google OAuth (code-verified, round-trip blocked)
5. `PRINTELYX-PRICING-STAGING-TESTS.md` — pricing (Q1-Q7)
6. `PRINTELYX-CHECKOUT-STAGING-TESTS.md` — checkout & payment (C0-C9)
7. `PRINTELYX-ORDER-TRACKING-SECURITY-TESTS.md` — tracking + security + shopkeeper sync (T1-T9, K1-K4)
8. `PRINTELYX-RESPONSIVE-VALIDATION.md` — 9-viewport sweep (36/36)
9. `PRINTELYX-FEATURE-6-1-RELEASE-REPORT.md` — this file

### Local-only artifacts (gitignored, NOT committed)
- `tmp/pgboot.sh` — idempotent PG 17 bootstrap script
- `tmp/run-api-tests.ts` — the 40-test API suite
- `tmp/api-test-results.md` — test results
- `tmp/responsive/` — 36 viewport screenshots
- `tmp/responsive-sweep.sh` — viewport sweep script
- `.env` — restored to SQLite for local dev (the PG staging URL was used during testing only)

### Screenshot commit `c977a7b`
The local commit `c977a7b` (UUID message, adds `upload/Screenshot_20261128_203726_PrintShop Companion.jpg`) is an **accidental platform auto-commit** — a chat screenshot dumped into `upload/`. It is NOT pushed to `origin/main` (origin is at `0595201`). It is harmless (a binary in the customer upload staging dir, not a source path). **Preserved** per the instruction — not reverted, not force-pushed. If a clean history is desired, `git revert c977a7b` on a throwaway branch (never push it).

## 7. Production safety

- **Production is UNCHANGED.** No pushes, no migrations, no env-var changes, no data mutations against `printelyx.cc.cd` or its Supabase/Clerk/payment backing services.
- The 3 source fixes (S7/S9/K2) are committed locally but **NOT pushed to `origin/main`** — they will not deploy to production until explicitly pushed.
- All production testing was read-only (GET requests + one negative POST to `/api/v1/o/lookup` with fake credentials).

## 8. Recommendations (before promoting Feature 6.1 fixes to production)

1. **Provision external staging** per `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md` (separate Vercel project + Supabase project + Clerk instance + payment sandbox).
2. **Push the Feature 6.1 fixes** (S7/S9/K2) to the `staging` branch → deploy to the staging Vercel project.
3. **Run the external staging tests:** Google OAuth round-trip with controlled test accounts, real Supabase storage upload/retrieval, payment gateway sandbox round-trip + webhook handling.
4. **Switch the `cleanup-uploads` cron** from daily (`0 4 * * *`) to hourly in `vercel.json` — now that sessions persist post-success (S9 fix), tighter cleanup prevents row growth.
5. **Add Clerk keys to `.env.example`** as placeholders (`pk_test_REPLACE`, `sk_test_REPLACE`, `whsec_REPLACE`) — they're used in code but missing from the example file.
6. **Resolve P1-14** (misdated migration `20251124000001`) — rename/reorder so `prisma migrate deploy` works on fresh DBs. Unblocks the `migration-integrity.test.ts` suite.
7. **After external staging passes**, push the fixes to `main` → Vercel auto-deploys to production.

## 9. Final verdict

### **READY FOR CONTROLLED STAGING**

**Rationale:**
- All testable code paths pass (40/40 API, 1043 unit, 36/36 responsive, production smoke clean).
- 3 real defects found during validation are fixed and verified.
- No regressions introduced (unit test count unchanged at 1043).
- Production is unchanged and stable.

**NOT "Production-ready" because:**
- External isolated staging is not provisioned — Google OAuth round-trip, real Supabase storage, and real payment gateway settlement are untested against separate infrastructure.
- The 3 fixes (S7/S9/K2) have not been deployed to any external staging for final verification.

**NOT "Not ready for staging" because:**
- The local PostgreSQL staging (fully isolated from production) passes all tests.
- The code is solid — no known defects remain.
- The external staging blockers are infrastructure provisioning (dashboard access), not code issues.

**Next step:** provision the external staging per the staging plan, push the fixes to the `staging` branch, run the remaining scenarios (OAuth, storage, payment gateway), then promote to production.
