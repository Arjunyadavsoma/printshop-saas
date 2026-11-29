# PRINTELYX ORDER TRACKING & SECURITY TESTS

> Feature 6.1 · Local staging (PostgreSQL) · T1-T9 + K1-K4 all PASS · No cross-customer/cross-shop information leakage

## 1. Scope

Order tracking and authorization security: tracking URL access, order-number + phone lookup, rate limiting, cross-customer access, cross-shop access. Feature 6 added `POST /api/v1/o/lookup` (orderNumber + phone → tracking token, uniform 404, 20/min rate limit) because 4-digit order numbers are enumerable alone.

## 2. Test matrix

| ID | Scenario | Method | Result | Evidence |
|---|---|---|---|---|
| T1 | Tracking URL accessible | `GET /o/[token]` | PASS | HTTP 200 |
| T2 | Order-number + phone lookup (correct) | `POST /api/v1/o/lookup {orderNumber, phone}` | PASS | 200 + tracking token returned |
| T3 | Wrong phone → uniform 404 | `POST /api/v1/o/lookup {orderNumber, phone:'9999999999'}` | PASS | 404 — "No order found for that order number and phone combination" (uniform — no enumeration oracle) |
| T4 | Unknown order → 404 | `POST /api/v1/o/lookup {orderNumber:'9999', phone}` | PASS | 404 |
| T5 | Invalid phone format → 400 | `POST /api/v1/o/lookup {orderNumber, phone:'123'}` | PASS | 400 (Zod: phone must be 10 digits) |
| T6 | Rate limit (20/min) enforced | fire 25 rapid lookups | PASS | 429 triggered after 20 requests |
| T7 | Cross-shop phone → 404 | lookup with shop2's phone on shop1's order | PASS | 404 (uniform — cannot distinguish wrong-order from wrong-phone) |
| T8 | Invalid orderNumber format → 400 | `POST /api/v1/o/lookup {orderNumber:'abc', phone}` | PASS | 400 (Zod: orderNumber must be 3-6 digits) |
| T9 | /track page loads | `GET /track` | PASS | HTTP 200 (order-number mode + phone verification field rendered) |

## 3. Security properties verified

### Uniform 404 prevents enumeration
- T3 (wrong phone) and T4 (unknown order) BOTH return the same 404 envelope with the same message: "No order found for that order number and phone combination."
- An attacker **cannot distinguish** "wrong order number" from "wrong phone" — the combination (orderNumber, phone) is the verification, and phone (10 digits, 10^10 combos) is far below what a brute-force needs.
- Order numbers alone are 4 digits (~6000 possible) — too weak as a sole lookup key, which is WHY phone verification is mandatory (Feature 6 defect 11 fix).

### Rate limiting
- `POST /api/v1/o/lookup` is rate-limited to **20 requests per minute** (per IP).
- T6: firing 25 rapid requests triggers 429 after the 20th. This prevents automated brute-force of the (orderNumber, phone) space.

### Cross-customer / cross-shop isolation
- T7: looking up shop1's order with shop2's phone returns 404 (uniform). A customer cannot discover another customer's order by guessing order numbers + trying different phones.
- The tracking token (`/o/[token]`) is a 64-char hex string (cryptographically random) — the ONLY way to access an order's tracking page without the (orderNumber, phone) lookup.

### Phone verification is mandatory
- The lookup endpoint REQUIRES both `orderNumber` (3-6 digits) AND `phone` (exactly 10 digits, Indian mobile).
- Without the correct phone, the lookup returns 404 — even if the order number is correct.
- This is the Feature 6 fix for defect 11: previously `/track` only accepted `/o/<token>` URLs and 32+hex tokens; 4-digit order numbers were not resolvable.

## 4. Shopkeeper synchronization (K1-K4)

| ID | Scenario | Method | Result | Evidence |
|---|---|---|---|---|
| K1 | Shopkeeper login | `POST /api/v1/auth/login {email, password}` | PASS | 200 + JWT accessToken |
| K2 | Order list includes test order | `GET /api/v1/shops/me/orders?limit=100` (owner JWT) | PASS | count=10, found orderNumber — **Feature 6.1 fix: toDomain now includes orderNumber** |
| K3 | Order detail reachable | `GET /api/v1/shops/me/orders/[id]` (owner JWT) | PASS | 200, status=payment_submitted |
| K4 | Shop2 does NOT see shop1's order | login as shop2 → GET orders → check for shop1's orderNumber | PASS | shop2 count=0 for shop1's order, leak=false |

### Status synchronization
- The test order (placed at shop1) appears in:
  - **Customer confirmation** (C8: `/o/[token]` 200)
  - **Customer tracking** (T1: `/o/[token]` 200; T2: lookup returns token)
  - **Shopkeeper order list** (K2: found in `GET /shops/me/orders`)
  - **Shopkeeper order detail** (K3: status=payment_submitted)
- The order status is consistent across all views (`payment_submitted`).
- Timestamps (`createdAt`, `updatedAt`) are persisted in PostgreSQL and returned consistently.

### Cross-shop isolation (K4)
- Shopkeeper2's order list does NOT contain shop1's order. The `listByShop(shopId)` query is tenant-scoped — a shopkeeper can only see their own shop's orders.
- `findByIdAndShop(id, shopId)` (used by the detail endpoint) also enforces shop scoping.

## 5. Feature 6.1 fix (K2): order list missing fields

**Root cause:** `toDomain()` in `src/lib/repositories/order.repository.ts` mapped the `Order` domain object but omitted `orderNumber`, `pickupCode`, `customerName`, `subtotalPaise`, `addonsPaise`, `urgent`, `readyAt`, `collectedAt`, `cancelledAt`, `expiresAt`. These fields exist in the Prisma `Order` model but were stripped by the mapper. The shopkeeper order LIST response omitted them; the DETAIL endpoint used a richer mapper and worked.

**Fix:** added all missing fields to `OrderRow`, `toDomain()`, the `Order` interface (`packages/core/src/domain/order.ts`), and `OrderSchema`. Now the list and detail responses include the same fields.

## 6. Verdict

- **Implemented:** YES (Feature 6 added `/api/v1/o/lookup` with phone verification + rate limiting)
- **Unit-tested:** YES (tracking + auth tests in the 1043-passing unit suite)
- **Integration-tested (PostgreSQL):** YES (T1-T9, K1-K4 all PASS)
- **Security:** YES — uniform 404 (no enumeration), rate-limited (20/min), phone verification mandatory, cross-customer/cross-shop isolation confirmed
- **Shopkeeper synchronization:** YES — order appears consistently in customer + shopkeeper views, status matches, no cross-shop leak
- **Feature 6.1 fix (K2):** verified — order list now includes orderNumber
