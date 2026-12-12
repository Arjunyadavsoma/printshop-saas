# Printelyx — Architecture & Database Audit (Phase 1)

**Repository:** `Arjunyadavsoma/printshop-saas` · **Verified HEAD:** `ba30b6c` (`docs(audit): complete page & system inventory — Phase 0 baseline`, clean tree, matches the reported route-inventory commit) · **Date:** 2026-12-12
**Mode:** read-only (documentation-only). No source code, schema, migration, secret or deployment configuration was modified. All findings carry exact file references; refutations are stated as such.

---

## 1. Verified repository HEAD

- HEAD = `ba30b6c` (confirmed `git rev-parse HEAD`; working tree clean). This is the commit the task named as the latest inventory baseline — **no drift**.
- Baseline re-verified at this HEAD (§9): TypeScript PASS; ESLint PASS with 20 warnings; Vitest **1413 passed / 39 skipped / 4 environment-dependent file failures** — matching the reported baseline exactly. The 4 failures are PG-only integration tests (`ECONNREFUSED 127.0.0.1:5433` ×3) and `console/seed-safety` (missing local `db/custom.db`) — not regressions.
- **Model-count correction:** Phase 0 reported "55 Prisma models"; the verified count is **54** (`grep -c '^model ' prisma/schema.prisma`). Recorded in `DATABASE-RELATIONSHIP-MAP.md`.

## 2. Architecture map (Task 1)

Delivered as `docs/architecture/SYSTEM-ARCHITECTURE.md`. Summary:

- **9 surfaces:** consumer web, shopkeeper web (`/shop` + `/console` legacy), admin web (`/admin` + console ops), consumer RN app, shopkeeper RN app, legacy Capacitor wrapper (live, marketed), PrintEXE WPF desktop, Bun reference print-agent, Node native-printer service (what `/download-app` actually serves as "PrintEXE Desktop Agent").
- **Backend:** Next.js App Router, 205 route files / 230 handlers; adapter architecture invariant (business logic → `@platform/core` interfaces only; adapters in `@platform/adapters`: storage in-memory/local-disk/R2/S3/Supabase, payment UPI-deeplink/Razorpay/PhonePe/Paytm/ToroPay, email Resend/stub, cache in-memory/Upstash, realtime in-memory/socket.io).
- **PostgreSQL:** Supabase; direct host IPv6-only (the historical P1001 root cause); `db-ready.mjs` DIRECT→pooled precheck now a mandatory build gate; **`_prisma_migrations` does not describe the real production database** (P0-1).
- **File storage:** R2/S3 presigned 900 s URLs minted per job-claim, SHA-256 verified by agents before printing; `FileCleanupTask` retention (15-min after-receipt grace / after-collect / 24 h shop default).
- **Auth:** three independent chains (shopkeeper JWT+rotating refresh; consumer per-order token + account JWT — deliberately separate tables; admin password+TOTP with DB-backed revocable sessions) + device tokens (pairing → hashed token, optional short-lived JWT exchange).
- **Background jobs:** cron endpoints (reconciliation 02:00, cleanup 03:00 — expired leases → UNCERTAIN never auto-retried, upload janitor 04:00) + GitHub scheduler (primary); startup `recoverStaleJobs` → `needs_review`, never requeues.
- **Device sync:** transactional outbox (`SyncEvent`, per-shop monotonic `rev` from `Shop.syncRev`, same-transaction append); `deltaSafe:false` → full snapshot.
- **Deployment:** Vercel `bom1`; `vercel-build.sh` post-`6e67b16` (db-ready mandatory → guarded `migrate deploy` with all failures FATAL → ensure tier → auth-schema hard gate → `next build`); production behind Vercel Attack Challenge — deployment state of `ba30b6c` UNVERIFIED from sandbox; 9 CI workflows.

## 3. Database findings (Task 2)

Delivered as `docs/architecture/DATABASE-RELATIONSHIP-MAP.md` (all 54 models: purpose, PK, FKs, uniques, indexes, tenancy, sensitive fields, APIs, migration history, retention). Headline findings:

| ID | Finding | Severity |
|---|---|---|
| DB-1 | **Migration drift / dual convergence paths:** 42 migrations + 12 `ensure-*.sql` must stay textually in sync (CASCADE/RESTRICT incident `e418942` is the proven failure mode); `_prisma_migrations` ≠ real production DB; `CustomerResetToken` verified missing in production; stale schema header ("32 migrations", actual 42) | **P0 (prod) / P2 (repo governance)** |
| DB-2 | **Missing FK enforcement on ownership columns:** `Shop.ownerUserId` plain string, no relation (nothing enforces the owner exists or belongs to this shop; two divergent ownership paths); `Customer.shopId`, `PrintDeliveryAttempt`/`FileCleanupTask`/`Refund` logical-only FKs; `RefreshToken.userId` no FK (rows survive user deletion until TTL) | P2 |
| DB-3 | **Unused model:** `PaymentEvidence` — zero code references (only a doc comment at `gmail/disconnect/route.ts:14`); the Gmail reconciliation engine that would write it was never implemented. Do not drop (no destructive migrations); mark reserved | P3 |
| DB-4 | **Missing index:** `Order.orderNumber` — public `/o/lookup` does cross-shop `findOne` by orderNumber with NO index; orderNumber is not globally unique (only `(shopId, tokenNumber)` is) → first-match arbitrary under cross-shop collision. Add index or scope | P3 |
| DB-5 | **Status-enum casing divergence:** zero Prisma enums by convention (zod/state machines enforce) but mixed conventions: lowercase (Order/PrintJob/Refund/…) vs UPPERCASE (Payment `PENDING`, Printer `OFFLINE`) | P3 |
| DB-6 | **Nullable unsafe assumptions:** `PrintFile.pageCount` null → placeholder pricing (verify-payment blocks unpriced files — enforced but coupled); `Order.orderNumber` (DB-4); documented-safe nullables (storage telemetry "never zero", subscription tier) | P3 |
| DB-7 | **Retention gaps:** AuditLog / Notification / OrderEvent have no retention policy — indefinite growth | P3 |
| DB-8 | Cascade risk LOW by design: one explicit Cascade (UploadChunk→Session, appropriate); required relations Restrict; shops never hard-deleted; legacy `Subscription` drop was zero-call-site verified first | — |
| DB-9 | Duplicate-record guards comprehensive (10+ unique walls incl. dedup walls for webhooks, coupon redemption DB arbitration, partial uniques in `pg-constraints.sql`) | — |
| DB-10 | Transaction boundaries strong: outbox same-transaction, invoice-sequence in-transaction, optimistic-concurrency claims, race-safe payment transitions, DB-arbitrated coupon redemption | — |

## 4. Security findings (Task 3)

Delivered as `docs/security/SECURITY-REVIEW.md`. The seven investigated findings:

| # | Finding | Verdict | Severity |
|---|---|---|---|
| S-1 | Admin orders expose `customerToken` (admin/orders:40, admin/orders/[id]:27, admin/shops/[id]:47) — the customer bearer credential, wholesale-harvestable | VERIFIED | P3 |
| S-2 | `shops/me/jobs` + `jobs/[jobId]/resolve` bypass `withAuth` (inline JWT; skips user reload, stale-shop defense, fresh role); amplified by refresh rotation without user read (30-day window); device-minted `staff` JWTs accepted today | VERIFIED | **P2** |
| S-3 | Tenant isolation on `/shops/me/**` | VERIFIED STRONG | — (2 exceptions: S-2 routes, gmail/callback) |
| S-4 | Role validation (never client-supplied; layered admin pages+API) | VERIFIED SECURE | — |
| S-5 | Device ownership: `agents/jobs/[id]/claim` unscoped by shopId → cross-tenant claim + 900-s presigned document URL to foreign device | PARTIALLY VERIFIED | **P2** |
| S-6 | Document access: read paths gated; upload chunk/status/complete by `uploadId` alone (session stores orderToken but never re-verifies) → integrity/DoS | PARTIALLY VERIFIED | P3 |
| S-7 | Payment/refund authorization (owner-only verify/refund; server re-pricing "request body not even read"; webhooks fail-closed incl. PAY-003 re-verification) | VERIFIED SECURE | — |
| S-8 | NEW this phase: `gmail/callback` trusts shopId from OAuth state → cross-tenant config poisoning (P3 today, P2 when the reconciliation engine ships) | VERIFIED | P3→P2 |

## 5. Client duplication analysis (Task 4)

### 5.1 React Native shared business logic — correct core, duplicated shell
- **Shared correctly in `@printelyx/core`:** API client (envelope, Bearer, 401→single-flight refresh→replay-once, 30 s timeout, OFFLINE/TIMEOUT classification `api-client.ts:78-163`), SecureStore auth (`auth.tsx:35-36, 140-243`), domain types (`types.ts:99-310`), polling hooks, `formatINR`, theme tokens.
- **Copy-pasted between the two apps:** UI components (~128 lines verbatim, `apps/*/src/components/index.tsx`), Login/Register screens (clones differing by endpoint + branding), ThemeProvider boilerplate, App.tsx shell (shopkeeper has a tautology `role === 'owner' ? 'owner' : 'owner'`).
- **Pricing intentionally server-side** — RN shows an estimate only (`PrintStudioScreen.tsx:39-47`). Two unrelated packages named `core` (`/packages/core` server vs `/mobile-apps/packages/core` mobile SDK) — naming collision hazard.
- **Google sign-in return path broken (P1):** RN opens the web OAuth flow; the web ends at `/profile?clerk=1` / `/shop/login?clerk=1` (`sso-callback-client.tsx:31-32`); no `Linking.addEventListener('url')` anywhere; `printelyx://` scheme registered but unconsumed (also double-claimed by the WPF app's `DeepLink.cs:20`). Dead helper `tokenExpiringSoon` (`auth.tsx:262-267`).

### 5.2 Capacitor duplication — the wrapper is a strict superset
- Wraps the live site (`capacitor.config.ts:27`); adds native camera scan, UPI intent chooser, notifications, deep links; Google works (full web auth). RN consumer lacks camera scan, notifications, offline queue, working Google. Capacitor is the only app marketed on `/download-app`; RN consumer is tag-only.
- Version drift inside one app: package.json 1.3.0 / build.gradle "1.3" / `injector.ts` APP_VERSION 1.2.0; keystore with hard-coded fallback passwords (`android/app/build.gradle:28-30`).
- **Options:** (a) keep Capacitor, freeze/retire RN consumer — cheapest, zero UI maintenance; (b) keep both — permanent feature-drift tax; (c) keep RN, retire Capacitor — requires porting camera/UPI/notifications first (regression risk). **Recommendation: (a)** with an explicit owner decision (P1-5 remains open).

### 5.3 PrintEXE contract with backend
- Device token via pairing (`/api/v1/companion/pair`), DPAPI at rest (`TokenStore.cs:18-50`) — **no SQLCipher/SQLite anywhere in desktop-app** (correcting the Phase 0 mention).
- Pure HTTP polling: heartbeat 15 s, job poll 3 s, command poll 10 s. Claims via legacy `/status {status:'printing'}` (first-claim-wins); does NOT use v2 `/claim`+lease. Endpoints (grep-verified): heartbeat, pair, jobs/pending, jobs/[id]/status, companion/commands ×2, agents/me, presigned download, local `:32192` mini-server.
- **Uncertain prints:** binary completed|failed only; 5-min SumatraPDF timeout reported `failed` (a mislabel — server records failed, not needs_review). No auto-retry anywhere (I5 holds); manual reprint from History only. Crash recovery via `pendingReport.json` replay-once.
- **Duplication:** three shop-side agents (WPF, Bun print-agent, Node native-printer) with non-identical protocol subsets; the website's desktop download serves the Node one, not the WPF app. **Recommendation:** pick one primary per OS (WPF for Windows), align it to v2 claim/lease incl. `needs_review`, fix the download link.

### 5.4 Cross-client auth/error/contract consistency
- Auth: web/RN/Capacitor converge on `/api/v1/auth/refresh` with rotation + one retry; desktop by-design no-refresh device token. **Bug:** Capacitor-after-refresh persistence (`auth-context.tsx:222-223` writes rotated tokens to localStorage unconditionally → next cold boot reads the consumed refresh token from Preferences → forced re-login).
- Errors: web most mature (idempotent offline queue for safe mutations only, 401 redirects); RN surfaces via Alert/ErrorView but no retry/offline queue and **dangling unpaid orders on mid-flow failure** (`PrintStudioScreen.tsx:64-124`, no order-restore); desktop most silently-tolerant (catch→log→false; a missing `downloadUrl` degrades to a false 'failed' print — `JobOrchestrator.cs:185-189`).
- Versioning: `/api/v1` + unversioned `/api/shops*` coexist; the documented negotiation policy (`X-PrintShop-Companion-Version`, 426) is **not implemented anywhere**; only the companion contract is machine-versioned (`contracts/companion.ts` '1.3' + CI drift test).

## 6. Data ownership violations (Task 5)

Delivered as `docs/architecture/DATA-OWNERSHIP.md`. The five invariants HOLD; five scoped violations registered:

| ID | Violation | Invariant affected | Severity |
|---|---|---|---|
| V-1 | Cross-tenant job claim — `agents/jobs/[id]/claim` unscoped (`claim/route.ts:22-25`, `claim-service.ts:49-99`); hands a 900-s presigned URL for a foreign shop's document | I1 (cloud-arbitrated job state) | **P2** |
| V-2 | Inline-auth job endpoints + refresh rotation without user read (`jobs/route.ts:17-28`, `jwt-auth.adapter.ts:447-452`); device-minted `staff` JWTs accepted | I1/I4 (role/ownership enforcement) | **P2** |
| V-3 | Gmail callback trusts state shopId (`gmail/callback:32-54`) — cross-tenant config poisoning; payment-relevant when sync ships | I4 | P3→P2 |
| V-4 | Admin orders expose `customerToken` wholesale (`admin/orders:40`) | I4 (credential custody) | P3 |
| V-5 | Upload chunk/status/complete by uploadId alone (`uploads/{chunk,status,complete}`) — integrity/DoS, not confidentiality | I4 | P3 |

Non-violations verified: `confirm-payment` any-role by design; prices/roles/ownership never client-trusted; webhooks fail-closed; desktop no-refresh by design; RN never asserts payment/job state.

## 7. Prioritized backlog (P0–P3)

### P0 — production integrity (owner action)
| ID | Item |
|---|---|
| P0-1 | Execute the production migration reconciliation runbook (`docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md` §11.A): backup → read-only `_prisma_migrations` inspection → baselined `migrate deploy` → verify `CustomerResetToken` + `PriceRule.slabs` repair → confirm the next deployment's build log shows the db-ready/migrate-deploy shape → re-run the forgot-password behavioral probe. This closes DB-1. |

### P1 — security & broken shipped flows
| ID | Item | Files |
|---|---|---|
| P1-1 | Scope `agents/jobs/[id]/claim` (+`lease/renew`, `release`) by agent shopId; add cross-tenant claim test | `claim/route.ts`, `claim-service.ts`, `cross-tenant-tests.test.ts` |
| P1-2 | Route `shops/me/jobs` + `jobs/[jobId]/resolve` through `withAuth`; consider user-existence check on refresh rotation | `jobs/route.ts:17-28`, `jwt-auth.adapter.ts:447-452` |
| P1-3 | RN Google sign-in: implement the deep-link return (`Linking` + backend redirect + token hand-off) or remove the button | `mobile-apps/apps/*/src/screens/auth/*`, `sso-callback-client.tsx` |
| P1-4 | Consumer-Android duplication owner decision (Capacitor vs RN) with cutover plan; fix version triplet + keystore passwords if Capacitor stays | `android-app/**`, `docs/ecosystem/10-OPEN-DECISIONS.md` |
| P1-5 | (carried) Wire `tests/security/security.test.ts` into a vitest tier (runs nowhere today) | `vitest.config.ts` |

### P2 — hardening, consistency
| ID | Item |
|---|---|
| P2-1 | Gmail callback: bind state cookie to shopId/user; sanitize reflected `?msg=` (folds Phase 0 P2-4) |
| P2-2 | Stop returning `customerToken` in admin payloads (folds Phase 0 P1-1 → S-4/V-4) |
| P2-3 | Upload capability: re-verify orderToken on chunk/status/complete (folds Phase 0 P2-5) |
| P2-4 | `Shop.ownerUserId` FK or documented dual-ownership invariant + test (DB-2) |
| P2-5 | Schema-drift governance: periodic prod-vs-schema `migrate diff`; keep ensure-tier parity (carried P2-12); fix stale "32 migrations" header (P3-1 folds here) |
| P2-6 | RN mid-flow failure: order-restore + retry semantics for the 5-step order flow (dangling unpaid orders) |
| P2-7 | Capacitor refresh persistence bug (`auth-context.tsx:222-223`) |
| P2-8 | Desktop contract hardening: fail claims loudly on missing downloadUrl (no false 'failed'); align WPF to v2 claim/lease + `needs_review`; fix `/download-app` link to the chosen agent (folds P2-16) |
| P2-9 | (carried) Console API zod validation; rate-limit fail-closed for auth-sensitive routes; `setup-database` secret to header; `/orders/[id]` consumer redirect; staff API; admin users write surface; `test:e2e` project name; workflow concurrency groups; middleware→proxy migration — unchanged from Phase 0 register |

### P3 — polish
| ID | Item |
|---|---|
| P3-1 | `PaymentEvidence` fate decision when the Gmail reconciliation engine ships; `/shop/payments` amount-differs detection (same feature family) |
| P3-2 | Index `Order.orderNumber` or scope `/o/lookup`; drop duplicate `CustomerAccount.clerkId`/Shop `slug` indexes (additive migration) |
| P3-3 | Retention policy for AuditLog/Notification/OrderEvent |
| P3-4 | Status-enum casing normalization (additive, never destructive) |
| P3-5 | (carried) Unused eslint-disable warnings; searchable help; dynamic pricing table; APP_VERSION drift; `mobile-ci` lint step; Lighthouse budget; native-printer origin allowlist; Vercel Attack Challenge scope review with owner |

## 8. Files created or modified

Created (this phase, documentation only):
1. `docs/architecture/SYSTEM-ARCHITECTURE.md`
2. `docs/architecture/DATA-OWNERSHIP.md`
3. `docs/architecture/DATABASE-RELATIONSHIP-MAP.md`
4. `docs/architecture/API-CONTRACTS.md`
5. `docs/security/SECURITY-REVIEW.md`
6. `docs/audit/ARCHITECTURE-AND-DATABASE-AUDIT.md` (this document)

Modified: none (no source, schema, migration, script, secret or deployment change — read-only phase honored).

## 9. Tests executed and exact results

| Check | Command | Result |
|---|---|---|
| TypeScript | `bun run typecheck` | **PASS** (exit 0) |
| ESLint | `bun run lint` | **PASS** (exit 0; 20 warnings — all unused eslint-disable directives; carried P3) |
| Unit/integration | `npx vitest run` | **1413 passed / 39 skipped / 4 failed FILES** (118 files): `payment-connection-loss-phase4`, `payment-webhook-concurrency-phase3`, `upload-sessions-realtime` (all `ECONNREFUSED 127.0.0.1:5433` — CI provides PG on the required tier) and `console/seed-safety` (missing local `db/custom.db`). Environment-dependent, not regressions; identical to the Phase 0 baseline. |
| Production | — | Not probed this phase (already documented: Vercel Attack Challenge blocks scripted access; deployment of `ba30b6c` UNVERIFIED — owner action P0-1). |

## 10. Recommended implementation sequence for Phase 2

Ordered by (risk removed ÷ effort), honoring "fix critical failures before new features":

1. **P0-1 first** — the production reconciliation runbook unblocks everything: until `_prisma_migrations` describes the real DB, every future migration carries the drift risk, and `CustomerResetToken` stays missing (customer forgot-password silently broken in production).
2. **P1-1 (cross-tenant claim)** — smallest high-impact security fix: one predicate + one test; closes the only P2 that leaks foreign documents.
3. **P1-2 (withAuth on the two jobs routes)** — mechanical rewrite to the standard guard; closes the auth-pattern bypass and the device-minted-staff-JWT acceptance.
4. **P2-1/2/3 security bundle** — gmail state binding, admin customerToken removal, upload orderToken re-verification: three small, independent, test-covered fixes.
5. **P2-7 + P2-6 client bugs** — Capacitor refresh persistence, then RN order-restore for the dangling-orders flow.
6. **P1-3 / P1-4 owner decisions** — RN Google return path and the consumer-Android duplication: these gate Phase 2 UI work on the mobile side; require owner sign-off, not just code.
7. **P2-8 desktop contract alignment** — WPF to v2 claim/lease + `needs_review` + loud failures; then the `/download-app` link fix; then the print-agent consolidation decision.
8. **P2-4/P2-5 schema governance** — ownerUserId invariant, drift cadence, stale header.
9. **P3 polish** — in the carried order.

**Sequencing rule carried from Phase 0:** each item ships with its regression test in the existing suites (`cross-tenant-tests.test.ts`, `companion.contract.test.ts`, queue tests) — no item above lacks a natural test home.
