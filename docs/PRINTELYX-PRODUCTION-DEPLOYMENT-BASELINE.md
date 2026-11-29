# PRINTELYX — Production Deployment Baseline

Verified at the start of the production-deployment + PrintEXE-handoff operation.

## 1. Verified release state

| Ref | SHA | Verified |
|---|---|---|
| `origin/main` (HEAD) | `2e18ca8adf375e04bab6ad8cf0cf64665c48c6bc` | Yes — `git fetch --all` + `git rev-parse` + GitHub API |
| Previous release SHA | `2e18ca8adf375e04bab6ad8cf0cf64665c48c6bc` | Yes — identical; main has NOT moved since the previous release push |
| `origin/staging-release` | `cfba7890e0c1e583cb6e6bbffe227abacaf4a41b` | Yes — unchanged (docs-only branch, 6 ahead of old main) |
| Local branch | `main` | Clean working tree; zero uncommitted changes |

The previously reported release SHA is **current and accurate**: `origin/main` HEAD equals
`2e18ca8adf375e04bab6ad8cf0cf64665c48c6bc` ("release: Features 7, 8, 9 + 6.7 completion -> main").
No commits were added to main after the previous release push.

## 2. Feature presence verification (source-verified, not report-verified)

| Feature | Evidence | Status |
|---|---|---|
| 7 — Customer order timeline | `src/app/api/v1/o/[token]/timeline/route.ts` exists; `src/components/portal/order-timeline.tsx` exists; `/o/[token]/page.tsx` contains 2 `OrderTimeline` references (import + render) | PRESENT |
| 8 — Realtime shopkeeper dashboard | `src/lib/hooks/use-shop-realtime.ts` exists; `/shop/dashboard/page.tsx` contains 4 `useShopRealtime`/`realtimeBadge` references; `order-flow.ts` publishes `order:new`/`order:ready` | PRESENT |
| 9 — Payment event audit trail | `src/app/api/v1/shops/me/payment-events/route.ts` exists; `src/components/portal/payment-event-audit.tsx` exists; `/shop/payments/page.tsx` renders `PaymentEventAudit` (2 refs); webhook contains the Prisma fix (`paymentAttempt.findUnique` + `prisma.paymentEvent.create`) | PRESENT |
| 6.7 — Shopkeeper revamp | Orders page contains 26 filter markers (Date/Payment/Sort comboboxes, orderNumber search); dashboard design tokens; sidebar sign-out; analytics 403 upgrade UX | PRESENT |

## 3. Release reports on origin/main (all verified present)

- `docs/PRINTELYX-PHASE-0-BASELINE.md`
- `docs/PRINTELYX-FEATURE-7-COMPLETION-REPORT.md`
- `docs/PRINTELYX-FEATURE-8-COMPLETION-REPORT.md`
- `docs/PRINTELYX-FEATURE-9-COMPLETION-REPORT.md`
- `docs/PRINTELYX-CROSS-FEATURE-INTEGRATION-REPORT.md`
- `docs/PRINTELYX-PRODUCTION-READINESS-REPORT.md`
- `docs/PRINTELYX-RELEASE-REPORT.md`

## 4. Hygiene verification

| Check | Result |
|---|---|
| Uncommitted work | None (clean working tree) |
| Secrets in tree | None — `.env` is untracked; `.env.example` contains placeholders only |
| Tracked screenshots/binaries | None — only legitimate Android app launcher icons under `android-app/` |
| Untracked local artifacts | `upload/` screenshots + build info (`next-env.d.ts`, `tsconfig.tsbuildinfo`) — ignored, not in git |
| Force-push history | None |

## 5. Changes since previous release

None. `origin/main` HEAD equals the previously reported release SHA.
