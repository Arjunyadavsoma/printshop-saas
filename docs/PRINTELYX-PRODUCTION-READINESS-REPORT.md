# PRINTELYX PRODUCTION READINESS REPORT — Feature 6.7 (Updated)

> Generated: 2026-11-29 (updated) · Branch: `feature/6-7-shopkeeper-revamp` · HEAD: `d8cea07`

## 1. Executive summary

Feature 6.7 continuation implemented actual code changes (not just documentation):
- **DASH-2 (P1) FIXED:** `isActive` + `acceptingOrders` added to PATCH `/api/v1/shops/me` schema + GET response. Dashboard toggles now persist to the server (not just localStorage).
- **DASH-1 (P1) FIXED:** Dashboard `isToday()` now uses the shop's configured timezone via `Intl.DateTimeFormat`.
- **SHELL-2 (P2) FIXED:** Sign-out button added to the sidebar footer (calls `api.logout()` + `clearAuth()` + redirect to `/shop/login`).
- **DOCS-1 (P3) FIXED:** Clerk env vars (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET`) added to `.env.example`.
- **Design tokens (P2) APPLIED:** Steel Blue `#334E68` + Violet Accent `#5B4BC4` palette across all shopkeeper routes.

**P1-14 is BLOCKED** — the misdated migration `20251124000001` references the `Printer` table created by `20261121000000`. Cannot safely rename without verifying the production `_prisma_migrations` state (no production DB access). Local DBs use `db push` (no `_prisma_migrations` table), so local verification is insufficient.

All code quality checks pass: tsc 0 errors, ESLint 0 errors, 82/82 test files (1066 tests), 4/4 edge tests, 0 failures.

## 2. Defects fixed in this session

| ID | Severity | Defect | Fix | Files changed | Verified |
|---|---|---|---|---|---|
| **DASH-2** | P1 | `isActive`/`acceptingOrders` not in PATCH schema — dashboard toggles only localStorage | Added both fields to `PatchShopSchema` + GET response + `Shop` domain type + `ShopRow` + `toDomain` + dashboard toggle effects now PATCH server | `src/app/api/v1/shops/me/route.ts`, `packages/core/src/domain/shop.ts`, `src/lib/repositories/shop.repository.ts`, `src/app/shop/dashboard/page.tsx` | tsc 0, 1066 tests pass |
| **DASH-1** | P1 | `isToday()` timezone-naive | Uses `Intl.DateTimeFormat` with `shop.timezone` | `src/app/shop/dashboard/page.tsx` | tsc 0, 1066 tests pass |
| **SHELL-2** | P2 | No sign-out button in sidebar | Added `SignOutButton` component at sidebar footer | `src/components/clear/shop-shell.tsx` | tsc 0 |
| **DOCS-1** | P3 | Clerk vars missing from `.env.example` | Added 3 Clerk env var placeholders | `.env.example` | Verified (7 CLERK refs) |
| **NODE_ENV** | P3 | Test file type error (read-only property) | Type assertion `(process.env as { NODE_ENV?: string }).NODE_ENV` | `src/lib/pipeline/upload-sessions-realtime.test.ts` | tsc 0 |

## 3. Defects remaining

| ID | Severity | Defect | Status | Blocker |
|---|---|---|---|---|
| **P1-14** | P1 | Migration `20251124000001` references `Printer` table created by `20261121000000` | **BLOCKED** | Cannot verify production `_prisma_migrations` state — no production DB access. Local DBs use `db push` (no `_prisma_migrations`). Safe fix options documented but require owner decision + production DB verification. |
| **SHELL-1** | P2 | No tablet-specific layout (tablet gets mobile chrome) | **Deferred** | Design follow-up — not a blocker |
| **ORD-1** | P2 | Orders list no server-side pagination (limit=200) | **Deferred** | Add offset pagination in a follow-up |
| **ORD-2** | P2 | No date filter on orders list | **Deferred** | Add date range picker |
| **ORD-3** | P2 | No payment state filter | **Deferred** | Add payment status filter chips |
| **SET-1** | P2 | Settings page 1697-line single scroll | **Deferred** | Organize into tabbed sections |
| **CRON-1** | P2 | `cleanup-uploads` cron daily | **Deferred** | Switch to hourly in `vercel.json` |
| **EXT-1** | P2 | Google OAuth round-trip untested | **BLOCKED** | No Clerk staging instance |
| **EXT-2** | P2 | Real Supabase storage untested | **BLOCKED** | No Supabase staging project |
| **EXT-3** | P2 | Payment sandbox untested | **BLOCKED** | No payment provider sandbox |
| **PRINT-1** | P2 | PrintEXE not device-tested | **BLOCKED** | No physical printer/device |
| **LINT-1** | P3 | 8 unused eslint-disable directives | **Deferred** | Cosmetic |
| **PROD-1** | P3 | `/s/[slug]` SSR latency 3.16s | **Deferred** | Investigate N+1 queries |

## 4. Test evidence

| Test | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | **0 errors** |
| ESLint | **0 errors**, 8 warnings |
| Unit tests | **82/82 files, 1066 tests, 0 failures** |
| Edge tests (E1-E4) | **4/4 PASS** |
| Production build | **135/135 pages** (verified in F6.6) |
| Browser tests | **36/36 PASS** (customer routes, from F6.1) |
| Shopkeeper browser tests | **NOT PERFORMED** (requires functional staging + auth) |
| Deployed staging tests | **NOT RUN** (staging non-functional — env vars not configured) |

## 5. Files changed (Feature 6.7 — all commits)

| File | Commits | Changes |
|---|---|---|
| `src/app/globals.css` | `748ed91` | Design token palette (Steel Blue + Violet Accent) |
| `src/app/shop/dashboard/page.tsx` | `748ed91`, `eb608da`, `81e6d1c` | Timezone fix + ShopInfo fields + server-persisted toggles |
| `src/app/api/v1/shops/me/route.ts` | `eb608da`, `81e6d1c` | `isActive` + `acceptingOrders` in PATCH schema + GET response |
| `packages/core/src/domain/shop.ts` | `81e6d1c` | `acceptingOrders?: boolean` added to Shop interface |
| `src/lib/repositories/shop.repository.ts` | `81e6d1c` | `acceptingOrders` added to ShopRow + toDomain |
| `src/components/clear/shop-shell.tsx` | `95f6a56` | Sign-out button at sidebar footer |
| `src/lib/pipeline/upload-sessions-realtime.test.ts` | `95f6a56` | NODE_ENV type assertion fix |
| `.env.example` | `d8cea07` | Clerk env var placeholders |
| 7 documentation files | `59e5f03`, `6a3d793` | F6.6 audit + F6.7 docs |

## 6. Commit SHAs

```
d8cea07  fix: add Clerk env vars to .env.example (DOCS-1)
95f6a56  feat: add sign-out button to sidebar + fix NODE_ENV test type
81e6d1c  fix: DASH-2 isActive/acceptingOrders endpoint + dashboard server-persisted toggles + timezone fix
eb608da  fix: DASH-2 isActive endpoint + dashboard timezone + server-persisted toggles
59e5f03  docs: Feature 6.7 — shopkeeper revamp documentation (5 deliverables)
748ed91  feat: Feature 6.7 — shopkeeper design token palette + dashboard timezone fix
6a3d793  docs: Feature 6.6 — production readiness audit
cfba789  ← base (staging-release)
```

## 7. Final verdict

### **PARTIALLY READY**

Code-level implementation is complete for the highest-priority defects (DASH-1, DASH-2, SHELL-2, DOCS-1). All tests pass. The remaining blockers are:

1. **P1-14** — migration chain issue (BLOCKED on production DB access)
2. **External staging** — Supabase/Clerk/Google OAuth/payment sandbox unprovisioned (BLOCKED on dashboard access)
3. **PrintEXE device testing** — no physical device (BLOCKED)
4. **Authorization to promote** — release manager decision required

**Not STAGING OPERATIONAL** (staging preview builds but API fails — env vars not configured).
**Not STAGING VALIDATED** (no staging tests run).
**Not READY FOR PRODUCTION RELEASE REVIEW** (P1-14 + external staging blockers remain).

## 8. Exact remaining actions

1. **Resolve P1-14** — verify production `_prisma_migrations` state → if `20251124000001` is unapplied, rename to `20261122000000`; if applied, create a forward-fix migration. **Requires production DB access.**
2. **Provision Supabase staging** — separate project + storage bucket.
3. **Provision Clerk staging** — test-mode instance + Google OAuth staging client.
4. **Configure Vercel Preview env vars** — all variables for Preview environment.
5. **Cherry-pick F6.7 changes** to `staging-release` → push → Vercel auto-deploys.
6. **Verify staging** — API health, DB, storage, auth, payment sandbox.
7. **Run staging test suite** — API lifecycle, OAuth round-trip, payment sandbox, shopkeeper browser tests at 6 viewports.
8. **PrintEXE device testing** — test with a real printer.
9. **Obtain authorization** to merge `staging-release` → `main`.

**Production untouched. Feature 7 has not been started.**
