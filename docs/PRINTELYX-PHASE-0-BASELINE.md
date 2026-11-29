# PRINTELYX — Phase 0 Repository & Release Baseline

Generated at the start of the Features 7–9 completion + main release operation.

## 1. Current Git State

| Ref | SHA | Notes |
|---|---|---|
| `origin/main` | `05952013` | Production — **unchanged** since last session. |
| `origin/feature/6-7-shopkeeper-revamp` | `0c276de` | 17 commits ahead, 0 behind origin/main. |
| `origin/feature/7-customer-order-timeline` | `12db4b5` | 18 commits ahead (6.7 + Feature 7). |
| `origin/feature/8-realtime-updates` | `0836f12` | 19 commits ahead (6.7 + 7 + 8/9) — **linear superset**. |
| `origin/staging-release` | `cfba789` | ahead 6 of origin/main (docs-only). |
| local `main` | `0ad8b6d` | 13 commits ahead of origin/main — **duplicate-SHA artifacts** from fresh-shell issue; NOT used as integration base. |
| `release/printelyx-7-8-9` (new) | tracks `origin/feature/8-realtime-updates` | Integration working branch. |

### Branch ancestry (verified)

The three feature branches are **stacked linearly** with 0 commits behind origin/main:

```
origin/main (0595201)
  └─ feature/6-7-shopkeeper-revamp (0c276de)  [+17 commits]
       └─ feature/7-customer-order-timeline (12db4b5)  [+1 = Feature 7]
            └─ feature/8-realtime-updates (0836f12)  [+1 = Features 8+9]
```

**Merge order**: `feature/8-realtime-updates` is the clean superset. Integration branch
is built directly on top of it — no cherry-picking needed.

### Cleanliness verification

- `feature/8-realtime-updates` does **NOT** contain the accidental screenshot commit `c977a7b`. ✅
- `feature/8-realtime-updates` does **NOT** contain the duplicate-OrderRow fix `0ad8b6d` (it never had the duplicate). ✅
- Working tree is clean (no uncommitted changes). ✅

## 2. Existing Implementation Gaps (verified by source inspection)

### Feature 7 — Customer Order Timeline

| Component | Status | Evidence |
|---|---|---|
| `GET /api/v1/o/[token]/timeline` | ✅ Exists | `src/app/api/v1/o/[token]/timeline/route.ts` — token-validated (128-bit token IS the credential), rate-limited, returns `repos.orderEvents.forOrder()`. |
| `OrderTimeline` component | ✅ Exists | `src/components/portal/order-timeline.tsx` — handles all 9 event types, loading/empty/error states, responsive. |
| **Integration into `/o/[token]`** | ❌ **MISSING** | `src/app/o/[token]/page.tsx` imports `buildTimeline` (5-step lifecycle) but does **NOT** import or render `OrderTimeline`. The dedicated timeline endpoint is unused. |

**Gap**: Render `OrderTimeline` on the tracking page (below or alongside the 5-step lifecycle view).

### Feature 8 — Realtime Shopkeeper Dashboard

| Component | Status | Evidence |
|---|---|---|
| `order:new` / `order:ready` publish | ✅ Exists | `src/lib/orders/order-flow.ts` lines 306–313 (order:new) + 705–707 (order:ready), best-effort `.catch()`. |
| `SocketIoRelayRealtimeAdapter` | ✅ Exists | `packages/adapters/src/realtime/socketio-relay.adapter.ts` — POSTs to `:3004/emit`. |
| Realtime mini-service | ✅ Exists (but BROKEN) | `mini-services/realtime-service/index.ts` — :3003 ws + :3004 emit relay. |
| Old `use-realtime.ts` hook | ⚠️ Exists in `phase5/` | Listens for `order.paid`, `order.ready`, etc. — **NOT** `order:new`; not used by current dashboard. |
| **Dashboard listener** | ❌ **MISSING** | `src/app/shop/dashboard/page.tsx` has zero socket.io code. |
| **Relay syntax bug** | ❌ **BLOCKER** | `mini-services/realtime-service/index.ts:63` — `const eaderB64, payloadB64, sigB64] = parts;` (missing `[` and `h`). Service cannot start. **Root cause of "publishes but nobody receives".** |

**Gaps**: (1) Fix relay syntax bug. (2) Add dashboard realtime hook listening for `order:new`/`order:ready`. (3) Wire into dashboard with connection status + data invalidation. (4) Cleanup on unmount.

### Feature 9 — Payment Event Audit Trail

| Component | Status | Evidence |
|---|---|---|
| `PaymentEvent` Prisma model | ✅ Exists | `prisma/schema.prisma:492` — `@@unique([provider, eventId])` for dedup, `processingStatus`, `signatureValid`. |
| Webhook persistence | ✅ Exists | `src/lib/payments/phonepe-v2-webhook.ts:178` — `db.insert('paymentEvent', {...})` for refund events; lifecycle service persists state-transition events. |
| **List-for-shop query** | ❌ MISSING | No `forShop`/`listForShop` method on any repository. |
| **Audit API endpoint** | ❌ MISSING | No `/api/v1/shops/me/payment-events` route. |
| **Audit UI section** | ❌ MISSING | `src/app/shop/payments/page.tsx` shows orders only — no PaymentEvent audit view. |

**Gaps**: (1) Add PaymentEvent list query (join PaymentAttempt→Order→Shop for tenant isolation). (2) Add audit API with pagination/filters. (3) Add audit UI section with search, filters, pagination, empty/loading/error states.

### Feature 6.7 — Shopkeeper Revamp

17 commits already landed. Remaining audit items deferred to Phase 4.

## 3. Pre-Existing Bugs Found (on origin/main, not introduced by feature branches)

| ID | File | Bug | Impact | Fix |
|---|---|---|---|---|
| **BASE-1** | `prisma/schema.prisma:509,540` | `@@index(erchantOrderId])` — missing `[` and `m` | None at build time (Prisma 6.19 generate passes despite it); malformed index never created in DB. | Fix to `@@index([merchantOrderId])` — safe schema-only fix. |
| **BASE-2** | `mini-services/realtime-service/index.ts:63` | `const eaderB64,` — missing `[` and `h` | **Realtime relay cannot start.** Blocks Feature 8 entirely. | Fix to `const [headerB64,` — one-character-class fix. |

Both are legitimate, safe, forward-compatible fixes.

## 4. Known Production Blockers (carried from prior release reports)

| ID | Severity | Blocker | Status |
|---|---|---|---|
| P1-14 | P1 | Migration `20251124000001` references `Printer` table created by later migration | Requires production DB inspection; **leave DB untouched**. |
| EXT-1 | P2 | Google OAuth full flow untested | Blocked by Clerk staging access. |
| EXT-2 | P2 | Real Supabase storage untested | Blocked by Supabase staging access. |
| EXT-3 | P2 | Payment sandbox untested | Blocked by provider sandbox credentials. |
| PRINT-1 | P2 | PrintEXE device untested | Blocked by physical printer. |
| SET-1 | P2 | Settings page 1697 lines | Deferred refactor. |

## 5. Proposed Merge Order

1. Build on `release/printelyx-7-8-9` (tracks `origin/feature/8-realtime-updates`).
2. Complete Feature 7 integration (wire `OrderTimeline` into `/o/[token]`).
3. Fix BASE-2 (relay syntax bug) + complete Feature 8 (dashboard listener).
4. Complete Feature 9 (audit query + API + UI) + fix BASE-1 (schema typo).
5. Audit/finish Feature 6.7 remaining items.
6. Run full test suite (tsc, eslint, unit tests, build, browser).
7. Merge `release/printelyx-7-8-9` into `main` (fast-forward or merge commit).
8. Push `main` to origin.
9. Verify remote SHA + Vercel deployment status.

**No destructive operations. No force-push. No production DB changes.**
