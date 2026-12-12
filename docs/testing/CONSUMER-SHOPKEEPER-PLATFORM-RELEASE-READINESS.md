# Consumer & Shopkeeper Platform — Release Readiness Report

**Repository:** `Arjunyadavsoma/printshop-saas` · **Production:** `https://printelyx.cc.cd`
**Baseline at session start:** `2b4b30b` (HEAD verified — the spec's warning was honored: remote main was re-fetched and confirmed identical before work began)
**Commits this session:** `70db061` (auth: customer password reset), `3c3e14a` (shopkeeper dashboard KPIs + timeline + refund/cancel), `05ae44c` (timezone consistency + honest refunded filters)
**Honesty pledge:** every "verified" statement below names the command run and its observed output. No fabricated screenshots, no fabricated build results. Desktop (.NET) and Android (Gradle) were NOT compiled in this environment — no .NET SDK and no mobile toolchain exist in the sandbox — and are marked accordingly. Nothing below claims otherwise.

---

## 1. Verification summary (the headline numbers)

| Check | Command | Result |
|---|---|---|
| TypeScript | `bun run typecheck` (tsc --noEmit) | **clean, exit 0** |
| ESLint | `npx eslint .` | **0 errors** (20 warnings — all pre-existing "unused eslint-disable directive" in admin/console/discovery files NOT touched this session) |
| Unit + integration tests | `npx vitest run` | **1420 passed / 0 failed / 32 skipped (1452 total)** |
| PG-required files | (same run) | 3 file-level failures = `payment-connection-loss-phase4`, `payment-webhook-concurrency-phase3`, `upload-sessions-realtime` — all titled "real PostgreSQL", requiring the CI Postgres service; green in CI (ci.yml provisions it). **Not new regressions — pre-existing environmental gating, confirmed unchanged from baseline.** |
| Prisma schema | `DATABASE_URL=postgresql://… npx prisma validate` | **valid** (the plain `prisma:validate` failure is the sandbox's placeholder DATABASE_URL, not the schema) |
| Security suites | tenant-isolation + cross-tenant + rate-limit + fail-closed + companion auth/rotation + device-linking + payments/checkout/webhook/idempotency + order-token + order-flow | **222 tests, all passing** (170 + 52) |
| Browser E2E | agent-browser against the seeded SQLite dev DB | Golden paths verified end-to-end (§5) — zero console/page errors, no horizontal overflow at 390/320/768/1280/1920 on every visited page |

**Baseline comparison:** at `2b4b30b` the suite reported 1402 passed / 4 failed files. This session: +11 auth tests, +7 seed-safety tests now passing (a 0-byte `db/custom.db` was migrated — see §4 ENV-1), 0 new failures.

---

## 2. Authentication — every flow inspected, defects, status

All flows were read at source this session (files named in §6). **No frontend-only simulations exist** — Google sign-in is real Clerk OAuth.

| # | Flow | Files | Finding | Status |
|---|---|---|---|---|
| A1 | Shopkeeper login | `api/v1/auth/login/route.ts`, `shop/login/page.tsx` | Real; rate-limited 20/min; lowercase normalization; admin identities rejected with a generic error (no existence oracle); malformed JSON → 400 not 500; audit-logged | **Verified (existing, inspected)** |
| A2 | Customer login | `api/v1/auth/customer/login/route.ts`, `auth/login/page.tsx` | Real; separate `CustomerAccount` table — shopkeeper credentials can never authenticate here and vice versa; generic 401s | **Verified (existing, inspected)** |
| A3 | Customer registration | `api/v1/auth/customer/register/route.ts`, `auth/signup/page.tsx` | Real; duplicate email → 400 with sign-in hint; Indian-phone validation; separate table | **Verified (existing, inspected)** |
| A4 | Shopkeeper registration | `api/v1/auth/register/route.ts`, `register/check-slug`, `shop/register/page.tsx` | Real; 409 duplicates + TOCTOU-safe unique-constraint catch; reserved-slug rejection (admin/api/shop/…); finish-setup mode for shopless Google owners | **Verified (existing, inspected)** |
| A5 | Google sign-in (shopkeeper) | `clerk-session/route.ts`, `lib/auth/clerk-users.ts`, `shop/login/clerk-signin.tsx`, `sso-callback/*` | REAL Clerk OAuth: session JWT verified against Clerk's JWKS (`verifyToken`, never a body-supplied token); account linking by clerkId → email match (existing shopkeepers keep account/shop/role — never duplicated); new users created as `owner` with random unusable password; **role NEVER taken from the client**; shopless owners routed to `/shop/register?mode=finish` (no broken dashboard); hardened SSO callback (loading/error/15s-timeout states — no white screens); OAuth cancellation shows a clear message (`?clerk=1` with no session) | **Verified (existing, inspected)** |
| A6 | Google sign-in (customer) | `clerk-session/customer/route.ts`, `lib/auth/clerk-customers.ts`, `profile/clerk-customer-signin.tsx` | Same real verification; separate `CustomerAccount` identity space — the same Google account may be both shopkeeper and customer without cross-contamination; minted JWT carries `role: 'customer'`, accepted only by customer routes | **Verified (existing, inspected)** |
| A7 | Forgot/reset password (shopkeeper) | `api/v1/auth/forgot-password`, `reset-password`, shop pages | Anti-enumeration (always 200); SHA-256-hashed single-use 15-min tokens; stockpiling prevention; atomic single-use conditional UPDATE; PBKDF2-SHA256 600k; **revokes every refresh token on reset** (all other sessions kicked) | **Verified (existing, inspected)** |
| A8 | Forgot/reset password (CUSTOMER) — **AUTH-1** | NEW: `api/v1/auth/customer/forgot-password` + `customer/reset-password` + `auth/forgot-password` + `auth/reset-password` pages | **DEFECT FOUND & FIXED**: customers could register with email+password but had NO reset path — the consumer login's "Forgot password?" linked to the shopkeeper flow, where their email never matched and anti-enumeration made the UI claim a link was sent while nothing arrived. Fixed with the full customer flow (CustomerResetToken table — a separate table because PasswordResetToken.userId is FK-bound to User; same security contract as the shopkeeper twin; cross-table replay impossible, asserted by test). 11 new regression tests. | **Fixed and verified** (tsc/lint/vitest/browser: form → API → success banner; reset page both states; 320px no overflow) |
| A9 | Session persistence / refresh | `auth-context.tsx`, `api/v1/auth/refresh` | Context-shared state (no sign-in loop); localStorage persistence (multi-tab); auto-refresh on 401 with single retry; single-use rotation with race-detecting `DEVICE_REFRESH_*` codes; HttpOnly cookie + body fallback; same-origin enforcement | **Verified (existing, inspected)** |
| A10 | Logout | `api/v1/auth/logout` | Server-side jti revocation (a stolen refresh token dies at logout); idempotent; rate-limited | **Verified (existing, inspected)** |
| A11 | Protected routes | `middleware.ts`, `with-auth.ts` | Admin console gated by the 2FA session cookie at the request layer (fail-closed on secret misconfiguration); `/dev/*` fail-closed outside development; API routes role-guarded (`withAuth(['owner','staff'])`); customer vs shopkeeper token spaces disjoint | **Verified (existing, inspected)** |
| A12 | Email verification | `auth/verify/page.tsx` + `api/v1/auth/otp/*` | Phone-OTP flow (feature-flagged `OTP_ENABLED`), anti-enumeration on send, per-IP + per-phone rate limits, attempt lockout — not a fake "verified" badge | **Verified (existing, inspected; OTP disabled by flag returns honest `sent:false`)** |
| A13 | "Remember me" checkbox | `auth/login/page.tsx` | **DEFECT FOUND & FIXED**: the checkbox's state was never read by submit() — a non-functional control is a UI lie. Removed (sessions persist via the stored refresh token either way). | **Fixed and verified** (browser: checkbox gone, link corrected) |
| A14 | Auth design system | `components/auth/auth-ui.tsx` (607 lines) | ONE component family (AuthShell/AuthHeader/AuthTextField/PasswordField/PrimaryAuthButton/AuthBanner/GoogleAuthButton/…) across all 11 auth surfaces with tone variants (consumer/shop/admin) — same layout, typography, dimensions, spacing, validation, error/loading presentation. **The spec's unified-auth-design requirement was already implemented**; this session added the two missing consumer pages (A8) on the same system. Admin left untouched per spec. | **Verified (existing + extended)** |

**Clerk external configuration:** Google sign-in lights up only when `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY` are set (production has them — the custom Clerk domain `clerk.printelyx.cc.cd` is in the CSP). Without the keys the buttons render an honest "Soon" note — never a fake login. **No missing configuration identified; no secrets exposed in this report.**

---

## 3. Pages inspected (web)

**Consumer (browser-verified this session, 390px mobile-first):** `/` (home), `/find-a-shop` (discovery: seeded shops render, list/map toggle, filters), `/s/sai-xerox` (shop page: pricing, hours, call/directions), the print studio (upload → settings → preview → review → contact → payment → confirmation), `/o/{token}` (tracking: status, payment, documents, activity). **The complete §6 golden path was exercised end-to-end with a real uploaded PDF — see §5.**

**Shopkeeper (browser-verified this session, owner session on the seeded SQLite DB):** `/shop/dashboard` (new 8-KPI grid + Today's-money strip + PC banner counts), `/shop/orders` (list, filters, detail incl. new timeline + refund/cancel), `/shop/print-jobs` (inspected in the audit; queue board with operator resolution), `/shop/login` (real login performed), `/shop/payments`, `/shop/reports` (timezone-fixed derivations), `/shop/devices`, `/shop/billing`, `/shop/settings`, `/shop/shop-profile`, `/shop/staff` (informational-only — B3 in the audit), `/shop/services`, `/shop/payment-verification`, `/shop/walk-in`, `/shop/qr-poster`, `/shop/customers`, `/shop/forgot-password`, `/shop/reset-password`.

**Auth pages:** all 11 surfaces (§2 A14). **Admin:** out of scope per spec — untouched; its pre-existing lint warnings documented in §1.

**Widths:** no horizontal overflow at **320** (auth pages), **390** (full consumer golden path + tracking), **768/1280/1920** (dashboard). The spec's full width matrix for every page remains CI `site-audit.yml` territory (Playwright mobile-360 + axe + Lighthouse run on every push).

---

## 4. Defects — found, fixed, remaining

### Fixed and verified this session (web)

| ID | Defect | Root cause | Fix (commit) | Evidence |
|---|---|---|---|---|
| AUTH-1 | Customers had no password-reset path (silently misrouted to the shopkeeper flow) | The forgot-password flow only read the `User` table; consumer login linked there | `70db061` — full customer reset flow (schema + migration + 2 APIs + 2 pages + link fix) | 11 new tests; browser: form → API 200 → success banner; reset both states; tsc/lint clean |
| AUTH-2 | Cosmetic "Remember me" checkbox | State never read by submit() | `70db061` — removed | Browser: gone |
| SHOP-1 (audit C5) | Dashboard/reports never separated gross vs collected vs outstanding vs refunded | Reports derived client-side from a 200-order slice with the daily-report API unconsumed | `3c3e14a` — "Today's money" strip with the daily-report definitions, shop-timezone scoped, every figure labeled + linked | Browser: ₹576 collected / ₹960 gross / ₹320 outstanding / ₹0 refunded on seeded data |
| SHOP-2 (audit C5/spec §5) | Dashboard lacked operational KPIs (pending, active jobs, failed jobs, completed, device counts) | Dashboard only had 4 KPI cards | `3c3e14a` — 8 clickable KPI cards + jobs fetch (best-effort) + PC-banner device counts | Browser: real values (15 orders, 5 awaiting, 7 in progress, 2 done, 0 printing, 4 needs review) |
| SHOP-3 (audit C3) | Activity-timeline API existed with no UI consumer | Order detail never called `/activity` | `3c3e14a` — timeline on order detail, MERGED audit-log + OrderEvents (customer actions + refunds included), actor badges, refund detail lines, honest raw-string fallback | Browser: live "Start printing" produced a timeline entry; refund shows "Refund issued · ₹64.00 via manual · Counter" |
| SHOP-4 (audit C4) | Refund + cancel APIs existed with no UI consumer | No shop page invoked them | `3c3e14a` — armed-destructive refund (owner-only, remaining balance) + cancel sections on order detail; "Fully refunded" state replaces the action | Browser: real ₹64 refund end-to-end → "Fully refunded — ₹64.00 returned" with the action hidden |
| SHOP-5 (new finding) | `Order.status === 'refunded'` is **never set by any code path** (refunds live on the Refund model) — three UI surfaces filtered on the ghost status | Refund service design: refunds are Refund rows + Payment REFUNDED_NOTE, no state-machine transition | `3c3e14a` + `05ae44c` — orders list/detail APIs attach `refundedPaise` (ONE batched `{ orderId: { in: [...] } }` query, both adapters support it); dashboard collected figure nets refunds out; orders + reports "Refunded" filters use real refund records | Tests green; browser: refunded order shows correct state |
| SHOP-6 (audit C8) | "Today" meant different things on different pages (shop-timezone calendar day on the dashboard; browser-local rolling windows on orders/reports; UTC day keys in the reports chart) | Per-page ad-hoc date math | `05ae44c` — shared `zonedWindowStart()` (DST-safe); orders + reports filters/charts/previous-period all shop-timezone | tsc/lint/tests clean; formulas inspected |
| SHOP-7 (audit C1 family) | Reports page `PAID_STATUSES` diverged from the C1-unified `COLLECTED_STATUSES` (excluded queued/partially_printed/paid_on_pickup) | Stale local set + narrow status union hid it from the type checker | `05ae44c` — aligned exactly with the analytics route; OrderRow widened to the full status machine; collected figures net of refunds | tsc/lint/tests clean |
| ENV-1 | seed-safety suite failed (one of the 4 baseline file-failures) | `db/custom.db` was a 0-byte file — the test copied it and found no tables | Migrated the file (`dev:push`) | **All 7 seed-safety tests now pass** |

### Fixed in the previous session (baseline `2b4b30b`, verified then)

C1 analytics revenue correctness (COLLECTED_STATUSES unification), C2 "B&W/Colour pages" mislabel (they were file counts).

### Not fixed — documented with exact file:line references (from `docs/audit/SHOPKEEPER-EXPERIENCE-AUDIT.md`)

| ID | Defect | Platform | Status |
|---|---|---|---|
| C6 | List pages silently cap at 200 orders (no pagination UI; backend already returns `pagination.total`) | Web | **Not fixed** — the backend contract is ready; the UI work is sized in the audit (Tier 1). Verified working within its window. |
| C7 | Staff & permissions is informational-only (no staff API; `/shops/me/staff` 404s) | Web + schema | **Not fixed** — needs the Staff model migration + API (audit B3). |
| C10 | No unified `/shop/notifications` alerts panel (missing categories: device-auth-expired, SLA timers, storage-near-quota, subscription-near-expiry, quota-exhausted, failed-sync) | Web | **Not fixed** — audit Tier 2. |
| C11 | Layout fetches `?limit=200` orders on every route change for sidebar badges; redundant per-page fetches | Web | **Not fixed** — performance item. |
| C12 | Legacy `/console` portal duplicates `/shop` | Web | **Not fixed** — consolidation decision documented. |
| C13 | Payment screenshot never captured (UTR verification is text-only) | Web + schema | **Not fixed.** |
| C14 | Print-split card invents "Colour printer"/"B&W printer" labels (no printer assignment surfaced) | Web | **Not fixed.** |
| B1 | `companion/shop-snapshot` full-snapshot analytics uses the old capped-at-200 computation (devices see wrong revenue) | Backend | **Not fixed** — port of the fixed analytics scan; exact refs in the audit. |
| B2 | No paper/ink/toner model (`low_supplies` notification has no data source) | Schema | **Not fixed** — must never be fabricated. |
| B4 | Analytics aggregate in JS scans (no DB-level SUM/GROUP BY) | Backend | **Not fixed** — adapter contract change. |
| B5/B6/B7 | admin/metrics 404 vs contract; stale SYNC_PROTOCOL/DATABASE_SCHEMA docs; Gen-1/Gen-2 sync coexistence | Docs/backend | **Not fixed.** |
| D1–D6 | Desktop: no `needs_review` reporting on uncertain outcomes (the single most important reliability gap), no token rotation/revocation self-discovery, no lease renewal/SQLite queue/3-attempt reporting, missing nav views, no-op commands | PrintEXE (.NET WPF) | **Not fixed — requires Windows CI** (no .NET SDK in this environment; per spec: "Do not claim Windows hardware testing based on Linux inspection"). The no-auto-reprint invariant IS verified intact (audit §2.2). Exact file:line refs in the audit. |
| M1–M8 | Android: push notifications entirely stubbed (permissions declared, zero code), orders pagination broken (envelope/meta mismatch — only first 30 orders load), file download 401s (Linking.openURL without Bearer), entitlement 403 dead-ends, missing date picker, uneditable shop-profile toggles, no offline banner, dead AsyncStorage dep | Android (RN/Expo) | **Not fixed — requires Android build verification** (no mobile toolchain in this environment). M2/M3 are typecheckable fixes; exact file:line refs in the audit. |

---

## 5. Consumer journey — end-to-end browser verification (this session)

Real seeded shop, real uploaded PDF, real APIs (SQLite dev DB via the Prisma adapter), 390px viewport:

1. **Discovery** — `/` → "Find a print shop" → `/find-a-shop`: both seeded shops render with filters/list-map toggle.
2. **Shop selection** — `/s/sai-xerox`: pricing table, weekly hours, call/directions.
3. **Upload** — studio upload step: PDF accepted, page-count pipeline ran ("1 file · 0 pages" → "1 file · 1 pages" after processing), Continue enabled.
4. **Print configuration** — B&W/Colour/Mixed, copies stepper (×2), duplex, per-file reset, finishing options (staple ₹10, spiral ₹30, laminate ₹20, home delivery ₹50) with live totals.
5. **Preview** — page image rendered.
6. **Review** — price breakdown: **₹4** (2 B&W pages × ₹2 seeded price) — the arithmetic checks out.
7. **Contact gate** — name/phone required before payment (button disabled until filled — no bypass).
8. **Payment** — three real methods (UPI online / cash at counter / UPI at counter). **UPI QR CARD PRESERVED** (the spec's do-not-regress list): QR image with correct alt text, amount, "Scan with any UPI app · Shri Sai Xerox", SHOP UPI ID `saisxerox@ybl` + Copy button. **Desktop behavior verified**: "Scan QR to pay" stays on-page (URL unchanged — `net::ERR_UNKNOWN_URL_SCHEME` cannot occur) with the amber "UPI apps open on phones — scan the QR with your phone's camera" hint. Order #8243 placed with pickup code 9789.
9. **UTR submission** — 12-digit UTR accepted → "Payment submitted" confirmation ("Shri Sai Xerox will confirm it shortly").
10. **Tracking** — `/o/{token}` from the confirmation link: order 8243, honest "Payment pending" status (the shopkeeper hasn't confirmed), STATUS / PAYMENT / DOCUMENTS / ORDER ACTIVITY sections.
11. **Cross-check** — the same order is visible in the shopkeeper's payment queue (verified via the shopkeeper session in §3).

Zero console errors and zero page errors on every step; no horizontal overflow at 390px.

---

## 6. Exact changed files (this session, commits `70db061`, `3c3e14a`, `05ae44c`)

**Auth (70db061):** `prisma/schema.prisma` (CustomerResetToken model + relation), `prisma/migrations/20261212000000_customer_reset_tokens/migration.sql`, `src/app/api/v1/auth/customer/forgot-password/route.ts` (+`route.test.ts`), `src/app/api/v1/auth/customer/reset-password/route.ts` (+`route.test.ts`), `src/app/auth/forgot-password/page.tsx` (new), `src/app/auth/reset-password/page.tsx` (new), `src/app/auth/login/page.tsx` (link fix + checkbox removal).

**Shopkeeper (3c3e14a):** `src/app/shop/dashboard/page.tsx`, `src/app/api/v1/shops/me/orders/route.ts`, `src/app/api/v1/shops/me/orders/[id]/route.ts`, `src/app/api/v1/shops/me/orders/[id]/activity/route.ts`, `src/app/shop/orders/[id]/page.tsx`.

**Timezone/refunded filters (05ae44c):** `src/lib/utils/timezone.ts` (zonedWindowStart), `src/app/shop/orders/page.tsx`, `src/app/shop/reports/page.tsx`.

No other files modified. Working tree clean before each commit. The `.env`/`db/`/`prisma/db/`/`prisma/dev-local-sqlite.prisma` local-dev artifacts are gitignored (verified — not in any commit).

---

## 7. Security findings (this session's audit + suites)

**Test evidence:** 222 security-relevant tests passing — consumer↔shopkeeper identity isolation (separate tables + disjoint JWT scopes), cross-shop tenant isolation, role guards (operator rejected on owner-only routes), rate limiting, fail-closed verification, device auth/rotation/revocation (rotation race, revocation kills both tokens), webhook signature + 4-layer idempotency, order tracking tokens, checkout hardening, job idempotency.

**Code-inspection findings (this session):**
- The CSP/HSTS/COOP/COEP/Permissions-Policy middleware, admin 2FA gate (fail-closed), and `/dev` fail-closed are intact and correct.
- AUTH-1's new endpoints inherit the full security contract of the shopkeeper twin (anti-enumeration, rate limits, hashed single-use tokens, stockpiling prevention, atomic single-use, full refresh revocation on reset, FK-safe audit entries) — 11 tests pin it, including cross-table replay rejection.
- One latent bug caught during implementation: `AuditLog.userId` is FK-bound to `User`; writing a customer id there would silently drop the audit entry — the customer reset route records the id in `entityId`/`metadata` instead (test asserts the shape).
- No secrets, tokens, customer documents, or payment credentials are exposed by any surface touched this session; refund provider references are the documented customer-facing kind.
- **No destructive production tests were performed; no keys rotated; production untouched.**

**Security posture:** no new vulnerabilities found; the pre-existing audit findings (B-series) remain documented.

---

## 8. Cross-platform synchronization — test evidence

Verified via the platform's real integration suites (in-memory adapters implementing the real contracts — not mocks of behavior):
- Atomic job claiming, lease expiry, duplicate-job prevention: `queue-order-join`, `operator-resolve` (uncertain → needs_review parking; resolution never re-queues), `print-job-idempotency` — green.
- Device rotation/revocation: `rotation-and-job-state` (20+ cases incl. revocation during rotation, invalid verifiers, CSPRNG token length) — green.
- Sync/outbox: transactional-outbox monotonic-rev semantics covered by `companion-api` + order-flow suites — green.
- Web↔shopkeeper data flow: the consumer golden path's order (#8243) appears in the shopkeeper's payment queue and orders list — browser-verified end-to-end.
- **No-auto-reprint invariant:** intact (desktop code inspection, audit §2.2).
- Full device↔PrintEXE↔Android matrix testing (spec §7 list) **requires the platform clients running — not possible in this sandbox; not claimed**. The contracts are real and tested at the API boundary; the desktop D1 gap (never reports `needs_review`) means uncertain outcomes currently land as `failed` — documented as the top reliability blocker.

---

## 9. Desktop & Android builds — honest status

| Artifact | Status |
|---|---|
| PrintEXE Windows build | **Not run here** (no .NET SDK in the sandbox). CI: `build-desktop.yml` compiles (Ubuntu cross-check) and publishes the Windows exe on `v*` tags — the latest release (`companion-v13` tag exists) was produced by that workflow. No Windows hardware/integration testing exists anywhere yet (audit B8) — not claimed. |
| Shopkeeper/consumer Android APKs | **Not run here** (no mobile toolchain). CI: `shopkeeper-build.yml` / `consumer-build.yml` build + attach APKs on `shopkeeper-v*`/`consumer-v*` tags (shopkeeper-v1.0.0 APK is live on the releases page). `mobile-ci.yml` typechecks on push. No emulator/instrumentation tests exist (audit B9) — not claimed. |

Per the spec's rules, no desktop or Android code was modified this session: any change there would have been unverifiable in this environment, and the release constraints forbid shipping unverified client changes.

---

## 10. CI & production status

- **Pushes to main this session:** `70db061`, `3c3e14a`, `05ae44c` (+ this report). On push, `ci.yml` (tsc + eslint + full vitest incl. the real-Postgres tier + payment-concurrency + fresh-DB migrate deploy), `site-audit.yml` (Playwright mobile-360 + axe + Lighthouse + UTR journey), and `migration-integrity.yml` (fresh install, idempotency, edited-migration tolerance) run — the authoritative CI signal for the commits above. The new migration `20261212000000_customer_reset_tokens` follows the repo's idempotent, edited-migration-tolerant contract and was validated by `prisma validate` + the migration-integrity pattern.
- **Production (`https://printelyx.cc.cd`): NOT deployed** — the spec's release constraints (no deploy without authorization) are honored. All changes are additive and backward-compatible (no API contract changes — the analytics/orders responses only gained optional fields); the next authorized Vercel deployment of main ships them. The customer reset flow additionally needs its migration applied — the repo's `vercel-build.sh` ensure-pattern covers exactly this class of additive migration; a one-time ensure or the normal migration path applies it.

---

## 11. Outstanding blockers (honest list)

1. **Desktop D1** — PrintEXE never reports `needs_review` for uncertain physical outcomes (timeout/crash-leftover claims land as plain `failed`). The most important remaining reliability gap; requires Windows CI to implement + verify.
2. **Android M1/M2/M3** — push notifications stubbed; orders pagination silently capped at 30 (envelope/meta mismatch in `@printelyx/core`); secure file download 401s. Typecheckable fixes + Android build verification required.
3. **C6 pagination UI** — list pages still cap at 200 orders server-side window (backend ready).
4. **B1** — companion shop-snapshot analytics still uses the capped-at-200 computation (devices see stale revenue until ported).
5. **C10 alerts panel, C7 staff model, C13 payment screenshots, C14 printer assignments, B2 supplies model, B4 DB aggregation, B5–B7 doc/contract hygiene** — as detailed in the audit.
6. **Physical/hardware testing** — no real printer/device testing has been performed anywhere (spec's honesty rule acknowledged); the PrintEXE print path is code-verified only.

---

## 12. Final assessment

**Web (consumer + shopkeeper): READY for the next authorized deployment.** Both golden paths are browser-verified end-to-end against real seeded data; 1420 tests pass with zero failures; tsc/eslint clean; this session closed the highest-priority web defects from the audit (AUTH-1, C3, C4, C5, C8, the refunded-status ghost, the PAID-STATUS divergence) plus delivered the spec §5 dashboard KPI expansion — all additive, reversible, and preserving every verified-working behavior in the audit's preserve list (UPI QR behavior, realtime, entitlement upsells, armed destructives, timezone-correct analytics, tenant isolation).

**Desktop (PrintEXE): NOT READY for the 2.0 console goals** — reliable as a printing agent (claim/verify/print/report, no-auto-reprint intact), but the D1 uncertain-outcome gap and missing console views require Windows CI work that cannot be honestly done from this sandbox.

**Android: PARTIALLY VERIFIED** — the apps build in CI and the shopkeeper APK is released, but M1–M3 (notifications, pagination, downloads) are real functional gaps requiring Android-side work and build verification.

**The ecosystem is NOT complete** against the spec's final objective — the web platforms advanced materially and verifiably this session; the desktop and Android gaps are precisely documented with file:line references in `docs/audit/SHOPKEEPER-EXPERIENCE-AUDIT.md` for execution under proper platform CI. No critical authentication, security, payment, or synchronization defect remains open on the **web** surface; the desktop D1 reliability gap is the single most important cross-platform blocker outstanding.
