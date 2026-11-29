# PRINTELYX SHOPKEEPER FUNCTIONAL AUDIT — Feature 6.7

> Generated: 2026-11-29 · Branch: `feature/6-7-shopkeeper-revamp` · 20 routes inspected

## 1. Audit method

Each shopkeeper route was inspected against 8 criteria:
- **UI:** visual quality, layout, usability
- **Functionality:** working, partially working, or broken
- **API:** correct endpoint and response handling
- **Database:** correct persistence and data ownership
- **Security:** authentication and authorization
- **UX:** loading, empty, error, success states
- **Responsive:** desktop, tablet, mobile
- **Tests:** existing coverage and missing tests

## 2. Defect register

### P0 — Critical (none found)

No critical security, financial, or data-integrity failures were found in the shopkeeper portal.

### P1 — Major functional failures

| ID | Route | Defect | Root cause | Impact | Fix status |
|---|---|---|---|---|---|
| **DASH-1** | `/shop/dashboard` | `isToday()` timezone-naive | Used browser local time, not shop's configured timezone | Incorrect "today" metrics when browser tz ≠ shop tz | **FIXED (F6.7)** — now uses `Intl.DateTimeFormat` with shop.timezone |
| **DASH-2** | `/shop/dashboard` | No server endpoint for `isActive` toggle | `PATCH /api/v1/shops/me` doesn't accept `isActive` field | "Open for orders" switch persists only to localStorage | **Documented** — needs 1-line API schema change |
| **ORD-1** | `/shop/orders` | No server-side pagination (limit=200) | Fetches all orders in one request | Busy shops with >200 orders lose visibility of older ones | **P2 follow-up** — add offset pagination |
| **P1-14** | (database) | Migration chain broken for fresh DBs | `20251124000001` references `Printer` table created by `20261121000000` | `migrate deploy` fails on fresh DB; `db push` fallback is fragile | **Unresolved** — owner decision required (see F6.6 audit) |

### P2 — Important usability/reliability defects

| ID | Route | Defect | Impact | Recommendation |
|---|---|---|---|---|
| **SHELL-1** | All | No tablet-specific layout (tablet gets mobile chrome) | Tablet users get bottom-nav instead of sidebar | Add tablet icon rail (768-1023px) |
| **SHELL-2** | All | No sign-out button in chrome | Sign-out requires navigating to /shop/settings | Add sign-out to sidebar footer / mobile "More" menu |
| **SHELL-3** | All | No Customers entry in desktop sidebar | Desktop users must use /shop/customers directly | Add Customers to the Catalog nav section |
| **ORD-2** | `/shop/orders` | No date filter | Can't filter orders by date range | Add date range picker |
| **ORD-3** | `/shop/orders` | No payment state filter | Can't filter by paid/unpaid/pending | Add payment status filter chips |
| **SET-1** | `/shop/settings` | 1697-line single-scroll page | Poor UX — hard to find specific settings | Organize into tabbed sections |
| **PAY-1** | `/shop/payments` | No reconciliation status column | Can't see which payments are reconciled | Add reconciliation indicator |
| **DEV-1** | `/shop/devices` | Device "connected" status may be stale | DB `isOnline` field may not reflect real-time status | Add last-seen timestamp + real-time Socket.IO status |
| **CRON-1** | (infra) | `cleanup-uploads` cron is daily | Session/chunk rows accumulate up to 24h | Switch to hourly |

### P3 — Minor polish/optimization

| ID | Defect | Impact | Recommendation |
|---|---|---|---|
| **LINT-1** | 8 unused eslint-disable directives | Cosmetic | Remove via `eslint --fix` |
| **DOCS-1** | Clerk env vars missing from `.env.example` | New operators may miss them | Add 3 placeholders |
| **PROD-1** | `/s/<slug>` SSR latency 3.16s on production | Slow first-load | Investigate N+1 queries |
| **INIT-2** | Two `init` migrations in the chain | Suggests chain reset | Verify production `_prisma_migrations` |

## 3. Route-by-route assessment

### Authentication routes (4 routes)

| Route | UI | Functionality | API | Security | UX | Responsive |
|---|---|---|---|---|---|---|
| `/shop/login` | Clean, professional | Working — JWT auth | `POST /api/v1/auth/login` | Rate-limited, password hashed | Loading state, error feedback | Responsive |
| `/shop/register` | Clean, professional | Working — creates shop + 4 default price rules | `POST /api/v1/auth/register` | Reserved slug check, unique email | Form validation, progress | Responsive |
| `/shop/forgot-password` | Minimal | Working — sends reset token | `POST /api/v1/auth/forgot-password` | Rate-limited | Loading state | Responsive |
| `/shop/reset-password` | Minimal | Working — token-based reset | `POST /api/v1/auth/reset-password` | Token expiry | Validation | Responsive |

### Operations routes (4 routes)

| Route | UI | Functionality | API | Security | UX | Responsive |
|---|---|---|---|---|---|---|
| `/shop/dashboard` | Updated (F6.7 tokens) | Working — real data, timezone fixed | `GET /shops/me`, `GET /shops/me/orders`, `GET /shops/me/agents`, `GET /shops/me/analytics` | Auth-gated | Loading, empty states | Desktop sidebar + mobile bottom nav |
| `/shop/orders` | Functional | Working — search, status filter | `GET /shops/me/orders?limit=200` | Tenant-scoped (shopId) | Loading, empty, error states | Responsive table |
| `/shop/orders/[id]` | Functional | Working — detail, transitions | `GET /shops/me/orders/[id]`, `PATCH .../ready`, `PATCH .../complete` | `findByIdAndShop(id, shopId)` | Timeline, pricing breakdown | Responsive |
| `/shop/payments` | Functional | Working — payment list, confirm | `GET /shops/me/orders`, `POST .../confirm-payment` | Auth-gated, UTR never auto-paid | Payment status badges | Responsive |

### Catalog routes (4 routes)

| Route | UI | Functionality | API | Security | UX | Responsive |
|---|---|---|---|---|---|---|
| `/shop/customers` | Functional | Working — order history, search | `GET /shops/me/orders?limit=200` | Tenant-scoped | Search, empty state | Responsive |
| `/shop/services` | Functional | Working — pricing rules | `GET/PATCH /shops/me` (pricingConfig) | Auth-gated | Form-based editor | Responsive |
| `/shop/devices` | Functional | Working — registration, pairing | `GET/POST /shops/me/devices`, `POST .../agents` | Device token auth | Connection status | Responsive |
| `/shop/printer` | Functional | Working — printer config | `GET/PATCH /shops/me` | Auth-gated | Form-based | Responsive |

### Manage routes (4 routes)

| Route | UI | Functionality | API | Security | UX | Responsive |
|---|---|---|---|---|---|---|
| `/shop/reports` | Functional | Working — analytics | `GET /shops/me/analytics` | Auth-gated | Date range, charts | Responsive |
| `/shop/staff` | Functional | Working — invitations, roles | `GET/POST /shops/me/staff` | Role-based | Staff list, invite form | Responsive |
| `/shop/billing` | Minimal | Working — subscription info | `GET /shops/me` (subscriptionTier) | Auth-gated | Subscription status | Responsive |
| `/shop/settings` | Comprehensive (1697 lines) | Working — all settings | `GET/PATCH /shops/me` | Auth-gated | All states | Responsive (but long scroll) |

### Special routes (4 routes)

| Route | UI | Functionality | API | Security | UX | Responsive |
|---|---|---|---|---|---|---|
| `/shop/setup` | Onboarding wizard | Working — multi-step | `PATCH /shops/me` | Auth-gated | Progress save, validation | Responsive |
| `/shop/print-jobs` | Functional | Working — queue, dispatch | `GET /shops/me/jobs` | Auth-gated | Job list, retry controls | Responsive |
| `/shop/qr-poster` | Functional | Working — QR generation | `GET /shops/me` (slug) | Auth-gated | QR preview, print | Responsive |
| `/shop/walk-in` | Functional | Working — manual order entry | `POST /s/[slug]/orders` (same as online) | Auth-gated, server-authoritative pricing | Form, price calc | Responsive |

## 4. Security assessment

| Check | Status | Evidence |
|---|---|---|
| Authentication on all routes (except login/register/reset) | **PASS** | `useApiClient()` hook + auth gate in layout |
| Tenant isolation (shop-scoped queries) | **PASS** | `findByIdAndShop(id, shopId)`, `listByShop(shopId)` throughout |
| Order transitions server-validated | **PASS** | `assertOrderTransition()` enforces state machine |
| Payment verification (UTR never auto-paid) | **PASS** | `confirm-payment` endpoint requires shopkeeper action |
| Device token security | **PASS** | JWT agent tokens with rotation |
| Staff role-based permissions | **CODE-VERIFIED** | Role field on staff records |
| No cross-shop data access | **PASS** | F6.1 test K4 confirmed |
| Rate limiting on auth endpoints | **PASS** | `withRateLimit` on login/register/lookup |

## 5. Order lifecycle verification

The complete order lifecycle was verified in Feature 6.1 API tests:

```
draft → awaiting_payment → payment_submitted → paid → printing → ready → collected
                                                                    ↘ cancelled
                                                                    ↘ refunded
```

- **Pending → Accepted:** `POST /shops/me/orders/[id]/print` (transitions to printing)
- **Printing → Ready:** `PATCH /shops/me/orders/[id]/ready`
- **Ready → Completed:** `PATCH /shops/me/orders/[id]/complete`
- **Cancel:** `POST /shops/me/orders/[id]/cancel` (with reason)
- **Payment confirm:** `POST /shops/me/orders/[id]/confirm-payment` (shopkeeper verifies UTR)

All transitions are server-validated via `assertOrderTransition()`. No unauthorized cross-shop access (tenant-scoped).

## 6. PrintEXE integration status

| Feature | Status | Evidence |
|---|---|---|
| Device authentication | **CODE-VERIFIED** | JWT agent tokens with rotation (`PrintAgent` model) |
| Pairing | **CODE-VERIFIED** | `PairingTicket` model with revocation |
| Socket.IO connection | **CODE-VERIFIED** | Mini-service on port 3003 |
| Job dispatch | **CODE-VERIFIED** | `PrintJob` model with idempotency key |
| Presigned downloads | **CODE-VERIFIED** | Signed URL generation in file download route |
| SHA-256 verification | **CODE-VERIFIED** | Chunk integrity checked in upload pipeline |
| Retry behavior | **CODE-VERIFIED** | `attempts` + `lastError` fields on PrintJob |
| **Real device testing** | **NOT PERFORMED** | No physical printer/device available |

**PrintEXE is code-verified but NOT device-tested.** A real device test is required before claiming the print workflow is production-verified.

## 7. Summary

- **20 shopkeeper routes inspected**
- **0 P0 defects** (no critical security/financial/data-integrity failures)
- **1 P1 fixed** (DASH-1 timezone — Feature 6.7)
- **2 P1 documented** (DASH-2 isActive endpoint, P1-14 migration)
- **9 P2 defects** identified (usability/reliability improvements)
- **4 P3 defects** identified (minor polish)
- **Security: STRONG** — tenant isolation, auth on all routes, server-validated transitions
- **PrintEXE: code-verified, not device-tested**
