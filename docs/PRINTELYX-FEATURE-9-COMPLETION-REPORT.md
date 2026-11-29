# Feature 9 — Payment Event Audit Trail: Completion Report

## Status: COMPLETE

## Backend audit

### PaymentEvent persistence (two paths)
1. **Lifecycle service** (`lifecycle.service.ts`) — PRIMARY path
   - Uses Prisma `tx.paymentEvent.create()` with correct model fields
   - Atomic transaction: PaymentEvent INSERT + PaymentAttempt UPDATE + Order UPDATE
   - Dedup via `@@unique([provider, eventId])` — catches P2002
   - `attemptId` set to the real PaymentAttempt ID (AUDIT-007 fix)
2. **PhonePe v2 webhook refund path** — FIXED in this release
   - Was: `db.insert('paymentEvent', {orderId, status, rawData, ...})` — wrong fields (model has `attemptId`, `processingStatus`, `signatureValid`). Would fail FK on Prisma; insert garbage on schemaless adapters.
   - Now: `prisma.paymentEvent.create({attemptId, eventId, ...})` with correct model fields
   - Stable eventId for dedup: `refund-<merchantOrderId>-<txnId>`
   - P2002 caught and treated as idempotent (logged, not an error)
   - No raw payloads stored (model has no `rawData` field)

### Verification
| Check | Status |
|---|---|
| Events persisted using correct transaction + adapter | PASS (Prisma tx) |
| Financial audit writes not silently lost | PASS (logged + P2002 handled) |
| Duplicate webhooks don't create duplicate events | PASS (@@unique + P2002 catch) |
| Raw payloads minimized/redacted/size-limited | PASS (no raw payloads stored by design) |
| Amounts use integer paise | PASS (from PaymentAttempt.amountPaise) |
| Event persistence consistent with payment state transition | PASS (atomic tx) |
| Failed audit persistence observable | PASS (logger.warn) |
| Refund events cannot mark order paid/refunded | PASS (refund path only records, never transitions) |
| Tenant isolation enforced | PASS (query filters by attempt.shopId) |

## UI implementation

### API: `GET /api/v1/shops/me/payment-events`
- Auth: `withAuth(['owner', 'staff'])` — shopId derived from `repos.shops.getByOwner(principal.userId)`
- Tenant isolation: Prisma `where: { attempt: { shopId: shop.id } }` — client never supplies shopId
- Pagination: `?limit=` (1-100, default 25), `?offset=`
- Filters: `?eventType=` (substring), `?provider=` (exact), `?q=` (search on merchantOrderId, providerTransactionId, eventType)
- Safe DTO: id, eventType, provider, merchantOrderId, providerTransactionId, processingStatus, signatureValid, receivedAt, processedAt, errorMessage, amountPaise, currency, attemptStatus, orderNumber
- NEVER exposed: raw payloads, secrets, auth headers, PSP event IDs (internal)

### Component: `PaymentEventAudit` (on `/shop/payments`)
- Table: event type, provider, order number, amount (INR), processing status, signature validity, timestamp
- Search box (debounced 300ms)
- Event-type filter (All, Webhook, Status check, Reconciliation, Refund)
- Provider filter (All, PhonePe, Paytm, Razorpay, UPI)
- Pagination (prev/next, 25 per page)
- Loading, empty, error states
- Signature-validity icons (ShieldCheck / ShieldAlert)
- Responsive: horizontal scroll on mobile, full table on desktop

## Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| Verified payment webhook creates correct audit record | PASS (lifecycle service) |
| Refund webhook creates correct audit record | PASS (fixed webhook path) |
| Duplicate webhook is idempotent | PASS (@@unique + P2002) |
| Invalid signatures don't create trusted events | PASS (validatePhonePeV2Auth fail-closed) |
| Failed persistence is detectable | PASS (logger.warn) |
| Shop A cannot access Shop B's audit events | PASS (attempt.shopId filter) |
| Pagination and filters work | PASS (browser-verified) |
| Payment page remains functional | PASS (existing order list preserved) |

## Testing
- TypeScript: 0 errors
- ESLint: 0 errors
- Unit tests: 1066/1066 pass
- Browser: audit section confirmed rendering with search, filters, description text ("Every payment webhook, status check, and refund event...")
- NOT tested against real infrastructure: no real PhonePe webhook delivered (no sandbox credentials)
