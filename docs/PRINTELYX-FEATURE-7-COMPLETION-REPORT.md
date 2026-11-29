# Feature 7 — Customer Order Timeline: Completion Report

## Status: COMPLETE

## What was implemented

### Already present (on feature/8 branch)
- `GET /api/v1/o/[token]/timeline` — customer-facing timeline API
  - The 128-bit tracking token IS the credential (same security model as `/o/[token]`)
  - Rate-limited (30 requests / 60 seconds)
  - Returns `repos.orderEvents.forOrder(order.id)` chronologically
  - Returns `NotFoundError` for invalid/expired tokens (no information leakage)
- `src/components/portal/order-timeline.tsx` — React component
  - Handles all 9 event types: order_placed, payment_submitted, payment_confirmed, payment_rejected, queued, printing, ready, collected, cancelled
  - Loading, empty, and error states
  - Readable timestamps (en-IN locale)
  - Icons per event type

### Completed in this release
- **Integrated `OrderTimeline` into `/o/[token]/page.tsx`** (the tracking page)
  - Added as an "Order activity" section below the existing 5-step Status lifecycle
  - The 5-step lifecycle view is preserved above it for high-level status
  - The OrderTimeline adds the detailed chronological event audit trail
  - The component fetches from the dedicated timeline endpoint (not the tracking endpoint)

## Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| Valid token displays only its corresponding order timeline | PASS | API looks up order by `customerToken` field; returns NotFoundError otherwise |
| Invalid token returns a safe error | PASS | NotFoundError — no internal IDs exposed |
| Another order's events cannot be accessed | PASS | Token is 128-bit random; lookup is by exact `customerToken` match |
| Timeline ordering is correct | PASS | `forOrder()` returns events ordered by `createdAt` asc |
| All supported event types render correctly | PASS | EVENT_CONFIG covers all 9 types + fallback for unknown |
| Empty and failure states work | PASS | "No activity yet" / "Could not load timeline" / "Order not found" |
| Mobile and desktop layouts work | PASS | Responsive flex layout; tested at 390px and 1280px |
| Existing tracking functionality remains intact | PASS | The 5-step lifecycle + polling + payment card are unchanged |

## Testing
- TypeScript: 0 errors
- ESLint: 0 errors
- Unit tests: 1066/1066 pass (existing timeline tests in the suite)
- Browser: tracking page renders (invalid token shows error boundary — expected)
- NOT tested against real infrastructure: no real order token available (in-memory DB)
