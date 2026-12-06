# PRINTELYX — Shopkeeper Dashboard Revamp (Complete)

**Status: COMPLETE** · All 21 routes redesigned, verified responsive (desktop 1440 / tablet 834 / mobile 390), all features preserved.

**Design system:** canonical steel-blue `#334E68` + violet `#5B4BC4` identity (DESIGN.md + docs/PRINTELYX-SHOPKEEPER-VISUAL-IDENTITY.md, now in sync). Applied via `--shop-*` tokens + extended `.shop-surface` scope so both Clear-token pages AND legacy Square-utility pages render one identity: white content surfaces, violet accents, one ink scale. New shared components: `ShopPageHeader`, `ShopSelect`, `NumberStepper` (disabled support).

## Route inventory (21/21 complete)

| Route | Batch | Key changes |
|---|---|---|
| /shop/dashboard | A | 2-col desktop ops layout, KPI row w/ icons, skeletons, violet primary CTA, right-rail controls |
| /shop/orders | A | FIX dead Sort on desktop, kanban loading, Held dead tab removed, mobile All tab, dead columns removed, unified toolbar |
| /shop/orders/[id] | A | Skeleton loading, UTR truncation, ShopSelect, rejectArmed reset, KB-scale file sizes |
| /shop/print-jobs | A | FIX P0 crash ({data:{jobs}} shape), skeletons, 401 redirect, humanized statuses |
| /shop/walk-in | A | NumberStepper + ShopSelect, busy-locks; FIX NaN crash (pricing defaults) |
| /shop/payments | A | StatusPill Paid, skeletons, confirm-all progress, 401 redirect |
| /shop/customers | B | ShopPageHeader, dedup row links, search clear, skeleton cols |
| /shop/services | B | FIX silent reload failure, soft-error retry, table scopes |
| /shop/staff | B | FIX duplicated owner email |
| /shop/devices | B | On-scale badges, CommandsPanel roles, rename input fix |
| /shop/reports | B | ShopPageHeader, soft-error retry, CSV injection hardening |
| /shop/settings | B | Tab scroll affordance + aria, error roles; NEW /test endpoint |
| /shop/billing | C | Skeleton loading, plan-key leak fix, Razorpay modal violet |
| /shop/payment-verification | C | FIX dead-end error, skeleton keeps header, violet glow, --on-accent |
| /shop/setup | C | Checklist skeletons, header |
| /shop/qr-poster | C | Header, error role |
| /shop/printer | C | Spinner during redirect |
| /shop/login | D | aria-disabled fix; clerk-signin contrast FIX (halo→shop tokens) |
| /shop/register | D | FIX finish-mode Back no-op, real <form> (Enter works), --on-accent |
| /shop/forgot-password | D | dvh consistency |
| /shop/reset-password | D | dvh consistency |
| error.tsx / loading.tsx | C | role=alert / role=status |

## Functional defects fixed (beyond restyling)

1. **P0** print-jobs crashed for any shop with jobs (`jobs.filter is not a function` — response shape `{data:{jobs}}`).
2. **P0** walk-in crashed on file select for a shop without custom rates (`formatINRFromPaise(NaN)`) — shop repository now merges `createDefaultPricingConfig()`; seed writes real rates; estimate has a finite guard.
3. **P1** Orders "Sort by" was dead on desktop (table/kanban re-sorted newest-first, discarding the control).
4. **P1** Settings "Test connection" hit a nonexistent route (404). Now `POST /payment-credentials/test` performs a REAL Razorpay API probe (Basic-auth, latency, 8s timeout, owner-only, rate-limited, secrets never logged); PhonePe/Paytm answer honest 422; the button only renders where a real probe exists.
5. **P1** SQLite `sanitizeFilter` destroyed Date objects → offers endpoint 500 (every date-filtered query on the dev DB).
6. Register finish-mode Back was enabled but no-op'd.
7. Clerk sign-in error text ≈1.9:1 contrast (halo palette on white card).

## Verification

- ESLint: 0 errors (22 pre-existing warnings in untouched files)
- tsc --noEmit: clean
- Tests: 1386 passed, 0 assertion failures; 3 files fail on `ECONNREFUSED 127.0.0.1:5433` (test-Postgres integration tests, documented `TEST_DATABASE_URL`, no PG server in this sandbox — pre-existing, unrelated)
- Browser (agent-browser): all 21 routes render; zero horizontal scroll at 1440/834/390; golden paths exercised — walk-in 7-step pipeline end-to-end (upload → 2-page count → ₹4.00 quote → counter-cash confirm → paid order detail), order navigation, payment confirm, tab switching
- VLM design review: identity consistent across pages ("a real design system, not three one-offs")

## Known remaining (documented, not blocking)

- Tablet 768–1023px uses the mobile chrome (top bar + bottom tabs) by design — layouts verified unbroken
- Sidebar badge counts derive client-side from the last 200 orders (layout-level fetch)
- Reports/customers aggregate from `?limit=200` (server cap; no pagination surface yet)
