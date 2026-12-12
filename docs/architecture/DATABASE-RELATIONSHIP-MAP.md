# Printelyx — Database Relationship Map & Full Model Audit

**Repository:** `Arjunyadavsoma/printshop-saas` · **Audited HEAD:** `ba30b6c` (clean tree)
**Date:** 2026-12-12 · **Method:** read-only inspection of `prisma/schema.prisma` (1,674 lines), all 42 migrations, `prisma/pg-constraints.sql`, 12 `scripts/ensure-*.sql`; code-usage greps against `src/` to confirm every model's live call sites. No source code was modified.

**Correction to the Phase 0 baseline:** `docs/audit/COMPLETE-PAGE-INVENTORY.md` reported "55 Prisma models". The actual count is **54** (`grep -c '^model ' prisma/schema.prisma` = 54). The inventory overcounted by one; this document uses the verified number with per-model evidence.

---

## 1. Conventions (verified, schema-wide)

| Convention | Evidence |
|---|---|
| PostgreSQL only; `provider = "postgresql"` locked with an inline warning against the SQLite regression (`f963026`) | `prisma/schema.prisma:5-16` |
| **Zero Prisma enums by design** — plain strings with documented value sets, enforced by zod + repository/state-machine layers (comment: "the schema has zero enums by convention") | `prisma/schema.prisma:1061`, `:1163-1167` |
| Money is **integer paise, never floats**; percent discounts round DOWN (`Math.floor`) | `prisma/schema.prisma:1279-1280`, `:1372-1373` |
| JSON payloads stored as TEXT, parsed defensively at the repository boundary | `prisma/schema.prisma:1164-1167` |
| Partial unique indexes (PostgreSQL-specific) live in migration SQL + `prisma/pg-constraints.sql`, NOT in the schema declaration — `prisma validate` cannot see them | `prisma/schema.prisma:686-695`, `pg-constraints.sql` header |
| Plain-string references (no `@relation`) for the subscription/commercial block — "the AuditLog is the authoritative actor trail" | `prisma/schema.prisma:1228-1230`, `:1483-1485` |
| Only ONE explicit `onDelete` in the whole schema: `UploadChunk.session … onDelete: Cascade` | `prisma/schema.prisma:1151` |

---

## 2. Model → migration map (table creation history)

Created table (grep of all 42 `migration.sql` files):

| Migration | Tables created / dropped |
|---|---|
| `20251107000000_init` | Shop, User, Order, PrintFile, PrintJob, PrintAgent, **legacy `Subscription` (dropped later)**, AuditLog |
| `20251107000002_add_webhook_inbox` | WebhookInbox |
| `20251108000000_add_delivery_and_sync` | DeviceSyncState, Customer, PrintDeliveryAttempt, FileCleanupTask |
| `20251110000000_add_active_attempt_unique_index` | PaymentAttempt, PaymentEvent (+ partial unique index) |
| `20251116000001_add_pairing_tickets_and_device_commands` | PairingTicket, DeviceCommand |
| `20251118000001_add_password_reset_tokens` | PasswordResetToken |
| `20251124000001_mobile_executor_queue_v2` | PrinterPath (+ PrintJob v2 columns) |
| `20261015172034_init` | **NO-OP by design** — documented duplicate of the real init in SQLite dialect; kept so databases that recorded it stay consistent (`prisma/migrations/20261015172034_init/migration.sql:1-15`) |
| `20261121000000_product_phase1_models` | Printer, PrintSpec, PriceRule, Addon, Payment, OrderEvent, Notification |
| `20261126130000_customer_accounts` | CustomerAccount |
| `20261127000000_add_refund_model` | Refund |
| `20261128000000_add_gmail_reconciliation` | ShopGmailConnection, **PaymentEvidence (never used — §8.6)** |
| `20261130130000_chain_schema_convergence` | UploadSession, UploadChunk |
| `20261201120000_refresh_token_store` | RefreshToken |
| `20261201140000_sync_event_outbox` | SyncEvent |
| `20261203000000_admin_permission_model` | PlatformSetting (+ User.isAdmin/adminPermissions/isSuperAdmin columns) |
| `20261204000000_phase_e_subscription_catalogue` | Plan, PlanVersion, PlanPrice, **DROP legacy `Subscription`** (zero-call-site verified first) |
| `20261205000000_phase_f_pricing_promotions` | PromotionCampaign, Coupon, CouponRedemption, ShopContract, PriceQuoteSnapshot |
| `20261206000000_phase_g_billing` | ShopSubscription, SubscriptionPayment, SubscriptionWebhookEvent, SubscriptionInvoice, InvoiceNumberSequence, RazorpayPlanMap |
| `20261208000000_admin_auth_and_support_ticket_tables` | AdminMfa, AdminBackupCode, AdminAuthChallenge, AdminSession, SupportTicket |
| `20261212000000_customer_reset_tokens` | CustomerResetToken (**verified missing in production** — P0, `docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md` §3) |

Column-only migrations (no tables): `20251107000001` (missing columns), `20251114000000` (pageCountSource), `20251117000001` (Order token unique), `20251118000002` (agent token rotation), `20251118000003` (pairing FK alignment), `20251119000000` (PrintJob active-file partial unique → migration form), `20261015172035` (payment FK constraints), `20261120093000` (PrintFile.sha256), `20261121010000` (order customer name), `20261121020000`/`20261121030000` (multi-task/copies), `20261124120000` (shop location), `20261126000000` (User.clerkId), `20261129120000` (taskPdfSha256), `20261130120000` (PrinterPath forward compat), `20261201160000` (machineId), `20261202000000` (printer desired config), `20261207000000` (presence diagnostics), `20261207180000` (CustomerAccount.passwordHash), `20261209000000`/`20261209000001` (storage telemetry + precision).

---

## 3. Identity, roles & authentication (11 models)

### Shop — `prisma/schema.prisma:18-115`
- **Purpose:** the tenant root. Every business model hangs off `shopId`.
- **PK** `id` uuid · **Uniques** `slug` · **Indexes** `@@index([slug])`
- **FKs:** `ownerUserId String` — **plain string, NO `@relation` and NO DB FK** (the relation lives on `User.shopId` → Shop). Nothing in the database enforces that `ownerUserId` references an existing `User`, that the user still exists, or that the user belongs to *this* shop (§8.2).
- **Tenant ownership:** IS the tenant. **Sensitive:** `paymentCredentials` (encrypted blob), `upiId`, `pricingConfig` (JSON), `upiQrStorageKey`.
- **APIs:** `/api/v1/shops/me/**` (owner session), `/api/v1/s/[slug]/**` (public reads), `/api/shops/nearby`, admin shops.
- **Retention:** permanent (no deletion path; deactivation via `isActive`).
- Key columns: `syncRev` (monotonic outbox counter, §7), `retentionHours` default 24 (drives file cleanup), `subscriptionTier/subscriptionExpiresAt` (legacy commercial state, resolved through Phase-E entitlements).

### User — `:117-146`
- **Purpose:** shopkeeper account (owner/staff) + platform admins (`isAdmin`, `isSuperAdmin`, `adminPermissions` JSON of registry keys).
- **PK** uuid · **Uniques** `email`, `clerkId` · **Indexes** `@@index([shopId])`
- **FKs:** `shopId` → Shop (optional; admins have null).
- **Sensitive:** `passwordHash` (pbkdf2). `adminPermissions` is JSON — never stores secrets (comment `:133-135`).
- **APIs:** `/api/v1/auth/{register,login,refresh,logout,forgot-password,reset-password}`, `/api/v1/shops/me`, admin users (read-only).
- **Role validation:** role NEVER client-supplied — register hardcodes `role:'owner'` (`src/app/api/v1/auth/register/route.ts:356`); no route writes `User.role` from request input.

### CustomerAccount — `:279-292`
- **Purpose:** consumer identity — deliberately a SEPARATE table from User (same Google account can hold a shopkeeper AND a customer account independently; comment `:249-278`).
- **PK** uuid · **Uniques** `email`, `clerkId` · **Indexes** `@@index([clerkId])` (redundant with the unique constraint — harmless duplicate index).
- **Sensitive:** `passwordHash` (null = Google-only).
- **APIs:** `/api/v1/auth/customer/{login,register,forgot-password,reset-password}`, `/api/v1/customer/me`, `/api/v1/customer/orders`, Clerk customer exchange.

### CustomerResetToken — `:306-317`
- **Purpose:** customer password reset. Single-use, 15-min TTL, SHA-256 hash only. Reset revokes customer refresh tokens; can never touch a shopkeeper row (comment `:294-305`).
- **PK** uuid · **Uniques** `tokenHash` · **Indexes** `([customerId])`, `([expiresAt])` · **FKs:** `customer` → CustomerAccount (`ON DELETE RESTRICT ON UPDATE CASCADE` — aligned in `e418942` after the CASCADE incident).
- **Migration:** `20261212000000` — **missing in production (P0-1)**: customer forgot-password silently broken (API answers `sent:true`, no email can be sent).

### RefreshToken — `:339-346`
- **Purpose:** single-use refresh-token rotation state (jwt jti) — DB-shared across serverless instances (comment `:334-338`).
- **PK** `jti` · **FKs:** `userId` plain string, NO relation (rows survive user deletion; swept by TTL — acceptable by design, noted §8.5).
- **APIs:** `/api/v1/auth/refresh` (rotation mints new access tokens from refresh claims WITHOUT a DB user read — interacts with the inline-auth bypass, SECURITY-REVIEW §2).

### PasswordResetToken — `:348-360`
- Shopkeeper twin of CustomerResetToken. Same single-use/15-min/SHA-256 contract; `user` → User relation.

### AdminMfa / AdminBackupCode / AdminAuthChallenge / AdminSession — `:179-247`
- **Purpose:** the dedicated admin auth chain: TOTP (RFC 6238) with AES-256-GCM-encrypted secret, replay prevention via `lastTotpCounter`, hashed single-use backup codes (`@@unique([userId, codeHash])`), short-lived pending-2FA challenges (`tokenHash` unique), DB-backed revocable sessions (jti = row id; the signed cookie dies with the row).
- **Tenant:** platform-level (no shopId). **Sensitive:** `totpSecretEnc` (encrypted), `codeHash`, `tokenHash` (all hashed/encrypted — never plaintext).
- **Migration:** `20261208000000`. **APIs:** `/api/admin/auth/**`, gated by Edge middleware HMAC (`src/middleware.ts:51-72`) + in-route `resolveAdminSession` re-validation (layered, both confirmed).

### PlatformSetting — `:156-160`
- **Purpose:** key-value platform config (feature flags). Value is schemaless TEXT; **never stores secrets** (world-readable to permissioned admins; comment `:154-155`).
- **PK** `key`. **Migration** `20261203000000`. APIs: admin platform-settings.

### Customer (shop directory) — `:790-806`
- **Purpose:** per-shop customer directory the desktop companion syncs (soft-deleted via `deletedAt`; bidirectional — desktop can create customers offline, `src/lib/repositories/sync.repository.ts:156-168`).
- **PK** uuid · **FKs:** `shopId` plain string — **NO relation to Shop** (no DB FK; §8.2). **Indexes** `([shopId, updatedAt])`, `([shopId, deletedAt])`.
- **APIs:** `/api/console/customers`, `/api/v1/sync/push`, companion shop-snapshot.

---

## 4. Orders, files & uploads (6 models)

### Order — `:362-422`
- **Purpose:** the commercial order. `customerToken` (6-char for shop-created, 128-bit for upload-init — `packages/utils/src/ids.ts:7-23` vs `uploads/init/route.ts:64-73`) IS the customer's bearer credential.
- **PK** uuid · **Uniques** `paymentTxnId` (nullable), `([shopId, tokenNumber])`, `([shopId, customerToken])` (H9 fix, comment `:411-418`) · **Indexes** `([customerId])`, `([shopId, status])`, `([customerToken])`.
- **FKs:** `shop` → Shop (required, Restrict); `customerAccount` → CustomerAccount (optional — guest orders null; `customerId` set only by `placeOrder` from a valid customer JWT, "never trusted from the request body", comment `:375-380`).
- **Sensitive:** `customerToken` (credential), `customerPhone`, `priceSnapshot` (audit trail of pricing).
- **Status set:** 14 lowercase states (awaiting_payment…), `paymentModeAtOrder` freezes the mode.
- **APIs:** `/api/v1/o/[token]/**` (token IS the credential — tracking/timeline/cancel/payment/reorder), `/api/v1/customer/orders`, `/api/v1/shops/me/orders/**`, `/api/v1/s/[slug]/orders`, admin orders.
- **Retention:** collected/cancelled orders purge cloud files (`shops/me/orders/[id]/files/[fileId]/download/route.ts:35-39`); order rows permanent (financial record).

### PrintFile — `:424-462`
- **Purpose:** uploaded document per order. `pageCount` nullable with `pageCountSource` (placeholder|engine|manual); `sha256` for agent download verification; `pdfStorageKey` normalized PDF; `spec` 1:1 PrintSpec.
- **PK** uuid · **Indexes** `([orderId])`. **FKs:** `order` → Order (Restrict).
- **Sensitive:** the document itself (storage key + checksum); `colorSuggestion`.
- **APIs:** upload init/chunk/status/complete, files listing, presigned URLs (900s), checkout re-prices server-side.
- **Retention:** `FileCleanupTask` after_receipt (15 min grace) / after_collect; shop `retentionHours` default 24; `docs/security/FILE_RETENTION_POLICY.md`.

### PrintSpec — `:931-949`
- **Purpose:** print settings snapshot per file (copies/paper/sides/pageModes JSON — "source of truth for per-page modes", comment `:944`). 1:1 with PrintFile (`orderFileId @unique`).

### UploadSession / UploadChunk — `:1124-1155`
- **Purpose:** DB-backed resumable uploads (multi-lambda safe; comment `:1117-1122`).
- **PK** UploadSession `uploadId` (crypto.randomUUID, 122-bit); UploadChunk uuid. **Uniques** `([uploadId, idx])` — hole-detection. **FKs:** chunk → session **onDelete: Cascade** (the only explicit cascade in the schema — appropriate: chunks are meaningless without the session).
- **Session stores `orderToken`** (`:1128`) but chunk/status/complete never re-verify it (SECURITY-REVIEW §6, uploadId-capability model).
- **Retention:** janitor sweeps by `lastChunkAt` (`@@index([lastChunkAt])`); `/api/v1/cron/cleanup-uploads`.

---

## 5. Print execution & devices (8 models)

### PrintJob — `:464-518`
- **Purpose:** durable print queue row — the durable-queue machinery (v1 legacy `/status` claim + v2 lease/claim).
- **PK** uuid · **Uniques** `idempotencyKey @unique`; partial unique "one active job per file" lives in `pg-constraints.sql` + migration (reprint allowed after completed/needs_review — comment in `pg-constraints.sql:14-17`).
- **Indexes** `([shopId, status])`, `([agentId])`, `([printerId])`, `([shopId, isHeld, priority, position])`, `([claimedByAgentId])` — comprehensive.
- **FKs:** `file` → PrintFile, `shop` → Shop (Restrict), `printer` → Printer (optional). `agentId` plain string, no relation (optional column; agent deletion leaves the id string — attribution preserved as data).
- **Optimistic concurrency:** `version` column (v2 claim guards); `pagesPerSheet`, `sourcePages` JSON, `taskPdfStorageKey`+`taskPdfSha256` (v1.2 task-aware payload).
- **APIs:** `/api/v1/agents/jobs/**` (device-auth), `/api/v1/shops/me/jobs/**` (the two inline-auth exceptions), `/api/v1/shop/queue/**`.
- **Retention:** permanent (execution history); `recoverStaleJobs` flips stuck `printing` → `needs_review` (never auto-requeues; `src/lib/services/durable-queue.ts:33`).

### PrintAgent — `:520-577`
- **Purpose:** registered device. `tokenHash` (v2 HMAC+pepper), `prevTokenHash` 10-min rotation grace, `machineId` (NON-SECRET dedupe hint, comment `:557-560`), presence + storage telemetry (nullable = "not reported, never zero", comment `:565-566`).
- **PK** uuid · **Indexes** `([shopId, isOnline])`, `([shopId, isEnabled])`, `([shopId, kind])`, `([shopId, machineId])` — all composite with shopId.
- **Sensitive:** `tokenHash`/`prevTokenHash` (hashed only).
- **APIs:** pairing begin/consume, `/api/v1/agents/**` (withDeviceAuth), `/api/v1/shops/me/devices/**`.

### PairingTicket — `:582-599`
- Single-use, 5-min expiry, SHA-256 `ticketHash` unique, atomic consume; minting is owner-authed. Status set active|consumed|expired|revoked.

### DeviceCommand — `:604-630`
- **Purpose:** website→device commands, validated against `src/lib/commands/catalogue.ts` allowlist.
- **Uniques** `idempotencyKey`; **Indexes** `([shopId, agentId, status])`, `([agentId, status])`. Status 9 states incl. `outcome_unknown` (honest uncertainty).
- **Tenant:** `shopId` FK + `agent` FK; `initiatedBy` plain string (audit trail).

### Printer — `:863-907`
- **Uniques** `([shopId, systemName])`; **Indexes** `([shopId, enabled])`, `([printerUuid])` (mDNS/IPP merge key). Desired-config ack protocol (`desiredConfigRev` vs `configAckRev`) — "a server-accepted command never implies applied configuration" (comment `:887-898`).

### PrinterPath — `:912-929`
- One physical printer via multiple routes (Windows queue + LAN IPP). **Uniques** `([printerId, agentId, kind])`.

### PrintDeliveryAttempt — `:814-834`
- **Purpose:** document DELIVERY state (separate from PrintJob printing state).
- **FKs:** `printJobId`/`agentId` **logical only — no relations** (comment `:816` "no Prisma relation to avoid migration"). **Indexes** `([shopId, status])`, `([agentId])`, `([printJobId])`.
- **APIs:** `/api/v1/shops/me/deliveries`, `/api/v1/agents/jobs/[id]/received` (receipt + checksum trust-on-first-use).

### FileCleanupTask — `:841-859`
- **Purpose:** scheduled cloud-file deletion after receipt (15-min grace) / collect / forced. `attempts` capped by `maxAttempts` 5. **Indexes** `([shopId, status])`, `([scheduledAt])`, `([printFileId])`.
- **APIs:** `/api/v1/cron/cleanup`, order complete route.

---

## 6. Payments & reconciliation (7 models)

### PaymentAttempt — `:663-695`
- **Purpose:** gateway flow (PhonePe/Paytm/GPay deep-link). Durable merchantOrderId→orderId mapping (Phase 4 fix for >10-min PSPs).
- **Uniques** `merchantOrderId`; partial unique "at most one 'created' attempt per order" in migration SQL only (comment `:686-695`). **Indexes** `([shopId, status])`, `([orderId])`, `([orderId, status])`, `([providerTransactionId])`.
- **APIs:** checkout, webhooks, `/api/v1/cron/reconcile-payments`.

### PaymentEvent — `:697-715`
- **Dedup wall:** `@@unique([provider, eventId])`. eventType webhook|status_check|reconciliation; `signatureValid` recorded. **Indexes** `([attemptId])`, `([merchantOrderId])`.

### WebhookInbox — `:728-747`
- **Purpose:** verified callbacks that raced ahead of checkout persistence. Only signature-VERIFIED events stored (comment `:722-726`); replayed by the reconciliation cron. **Uniques** `([provider, providerEventId])`; **Indexes** `([merchantOrderId])`, `([processingStatus, nextRetryAt])`.

### Payment — `:985-1002`
- **Purpose:** direct-UPI/counter flow (separate from PaymentAttempt by design — comment `:983-984`).
- **Status set UPPERCASE** (PENDING|SUBMITTED|CONFIRMED|REJECTED|REFUNDED_NOTE) — diverges from Order's lowercase convention (§8.4).
- **Sensitive:** `screenshotStorageKey` (payment proof), `utr`. **Indexes** `([orderId, status])`.

### PaymentEvidence — `:1030-1053`
- **Purpose (as documented):** payment evidence from ToroPay/Gmail/provider/manual sources for the reconciliation engine.
- **UNUSED MODEL — §8.6:** zero code references anywhere in `src/` (only a doc comment at `gmail/disconnect/route.ts:14`). The Gmail payment-matching engine that would write it was never implemented (`ShopGmailConnection` exists, the consumer does not).
- **Uniques** `([sourceType, externalId])`, `([transactionRef])` ("one transaction reference can only pay one order"); **Indexes** `([shopId, processingStatus])`, `([matchedOrderId])`, `([amountPaise])`.

### Refund — `:1062-1084`
- **Uniques** `([provider, providerRefundId])` — the replay guard. `paymentId`/`paymentAttemptId` plain strings (no relations). Owner-only initiation (`refund/route.ts:59`); amount invariant `> 0 && <= order.totalAmountPaise` (comment `:1069`).
- **Partial-unique divergence:** schema-unique vs partial-unique documented as P3-10 in Phase 0 (Refund, ShopContract, ShopSubscription).

### ShopGmailConnection — `:1007-1025`
- **Purpose:** shopkeeper Gmail OAuth for payment reconciliation. **Sensitive:** `encryptedRefreshToken` (AES-256-GCM, PAYMENT_ENCRYPTION_KEY), scope gmail.readonly ("never sends email on the shopkeeper's behalf"). `shopId @unique` (max one per shop).
- **APIs:** `/api/v1/shops/me/gmail/{connect,callback,status,disconnect}` — the callback trusts `shopId` from OAuth state (SECURITY-REVIEW §3b).

---

## 7. Sync, ops & audit (6 models)

### DeviceSyncState — `:753-765`
- **Purpose:** bidirectional sync cursor per (shop, device). **Uniques** `([shopId, deviceId])`; syncCursor ISO timestamp — superseded by the rev-based outbox for orders/jobs but retained for the Customer/legacy pull path (`sync.repository.ts:22-35`).

### SyncEvent — `:775-788`
- **Purpose:** transactional outbox. Appended IN THE SAME TRANSACTION as the order/job mutation; `rev` from `Shop.syncRev` optimistic increment (atomic `UPDATE … RETURNING`; concurrent transactions serialize on the Shop row lock — `src/lib/sync/outbox.ts:14-25`). **Uniques** `([shopId, rev])` — the DB-level monotonicity guarantee.
- **Retention:** pruned by daily cleanup; a cursor older than the retained window gets `deltaSafe:false` → full snapshot instead (comment `:30-35` in outbox.ts).

### AuditLog — `:641-655`
- **Purpose:** per-shop/user action audit. `shopId`/`userId` optional relations. **Indexes** `([shopId, createdAt])`.
- **Retention:** none documented — grows indefinitely (§8.9).

### Notification — `:1102-1115`
- **Purpose:** in-app shopkeeper notifications (MessageChannel adapters can add WhatsApp/SMS later; comment `:1100-1101`). **Indexes** `([shopId, readAt, createdAt])`. **Retention:** none documented (§8.9).

### OrderEvent — `:1087-1098`
- **Purpose:** append-only timeline for the tracking UI + dispute log. **Indexes** `([orderId, createdAt])`. Retention: permanent (dispute log).

### RazorpayPlanMap / InvoiceNumberSequence — `:1619-1641`
- Platform-level caches. InvoiceNumberSequence: monthKey PK, atomic increment inside the invoice-insert transaction ("concurrent allocations never share a number", comment `:1619-1624`).

---

## 8. Database health findings

### 8.1 Migration drift & dual convergence paths (P2 — carried from Phase 0 P2-12)
- 42 migrations + **12 `scripts/ensure-*.sql`** must stay textually in sync. The CASCADE/RESTRICT incident (`e418942`) is the proven failure mode: `CustomerResetToken_customerId_fkey` was created `ON DELETE CASCADE` in `20261212000000` while the datamodel expects RESTRICT; CI Migration Integrity caught it.
- The stale schema header still says "32 historical migrations" (actual 42) — `prisma/schema.prisma:7` (P3-1).
- **Production reality:** `_prisma_migrations` does not describe the real production database (migrations were applied via ensure scripts; `migrate deploy` never got past P1001). The reconciliation runbook is P0-1 (`docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md` §11.A).

### 8.2 Missing FK enforcement on tenant/ownership columns (P2)
| Column | Evidence | Risk |
|---|---|---|
| `Shop.ownerUserId` | `schema.prisma:22` — plain string, no relation | Nothing enforces the owner exists / belongs to this shop. A User can be deleted (or moved to another shop) leaving a dangling owner reference; the app resolves ownership via `User.shopId → Shop` instead. Divergent ownership paths in one schema. |
| `Customer.shopId` | `:792` — plain string, no relation | Orphaned directory rows possible if a shop is ever hard-deleted (today shops are never deleted — mitigation, not guarantee). |
| `PrintDeliveryAttempt.printJobId/agentId`, `FileCleanupTask.printFileId`, `Refund.paymentId/paymentAttemptId`, `PaymentEvidence.matchedOrderId`, `SyncEvent.shopId`, `DeviceSyncState` | logical-only FKs (documented per-model comments) | Consistent deliberate pattern ("no Prisma relation to avoid migration") — acceptable, but relies on application discipline; no DB backstop for typos/orphans. |
| `RefreshToken.userId` | `:341` — no relation | Rows survive user deletion until TTL sweep (auth tokens for a deleted user remain usable up to 30 days — intersects the inline-auth bypass finding). |

### 8.3 Cascade-delete risk assessment — LOW by design
- Only ONE explicit cascade (`UploadChunk → UploadSession`). All required relations default to **Restrict** (delete blocked); optional relations default **SetNull** (e.g., `PrintJob.agentId` — deleting an agent nulls the column but PRESERVES the job and its history string... note: `agentId` is a plain column without relation, so agent deletion actually leaves the string — attribution preserved as data; see §5 PrintJob).
- Shops are never hard-deleted in the application (deactivation only) — the Restrict default on Order/PrintJob/… → Shop is therefore never exercised in practice.
- The dropped legacy `Subscription` model was verified zero-call-site before `DROP TABLE` (`schema.prisma:632-639`) — the correct removal discipline.

### 8.4 Inconsistent status-enum conventions (P3)
- Zero Prisma enums is a documented convention (zod + state machines enforce values). But the CASING conventions diverge across models:
  - lowercase: Order (`awaiting_payment`), PrintJob (`queued`), PaymentAttempt (`created`), Refund (`pending`), DeviceCommand (`requested`), SupportTicket (`open`), ShopSubscription (`paused`)…
  - UPPERCASE: Payment (`PENDING|SUBMITTED|CONFIRMED…`), Printer (`ONLINE|OFFLINE|PAUSED|ERROR`).
- Also mixed separator styles within one family: `Payment.status=REFUNDED_NOTE` vs Refund model `refunded`. No functional impact (each is enforced per-model); a normalization pass is cosmetic P3.

### 8.5 Nullable fields with unsafe assumptions (P2/P3 mixed)
| Field | Assumption in code | Risk |
|---|---|---|
| `PrintFile.pageCount Int?` + `pageCountSource='placeholder'` | Pricing engine treats null as estimate; quote/checkout re-price server-side | Placeholder-priced files must be blocked at verify-payment (verified: `verify-payment/route.ts:105-117` blocks unpriced files) — enforced, but fragile coupling |
| `Order.orderNumber` (nullable, 3-6 digits) | `/o/lookup` does `db.findOne('order', { orderNumber })` — **cross-shop, first-match, NO index** | `/api/v1/o/lookup/route.ts:39-43`: full-table scan on a public rate-limited endpoint (20/min); orderNumber is NOT globally unique — only `(shopId, tokenNumber)` is; cross-shop collisions resolve arbitrarily. Add an index + scope or document (P3; table sizes currently small) |
| `PrintJob.copies/sheetCount/colorMode…` (v1.2 additive, nullable) | Queue v2 planner sets them; legacy jobs null | Old agents ignore; planner must null-check — verified in `JobOrchestrator.cs` handling |
| `Shop.subscriptionExpiresAt` nullable | Free tier = null; entitlements resolver handles | Safe (documented) |
| `PrintAgent.storage*` nullable | "null = not reported (never zero)" comment `:565-566` | Safe (documented) |
| `PaymentAttempt.providerTransactionId` nullable + indexed | Webhook matching by txn id | Multiple NULLs allowed by PG unique semantics — correct |

### 8.6 Unused model — PaymentEvidence (P3)
- Zero code references (verified by grep across `src/`, `scripts/`, `mini-services/`; only a doc comment at `src/app/api/v1/shops/me/gmail/disconnect/route.ts:14`). The Gmail reconciliation engine that would consume it was never implemented. **Do not drop in this phase** (no destructive migrations rule); mark as reserved-for-feature and revisit when the Gmail payment-matching engine ships (the `/shop/payments` amount-differs detection, Phase 0 P2-11, is the same missing feature family).

### 8.7 Duplicate-record guards — comprehensive
Verified unique walls: `(shopId, customerToken)` (H9), `PaymentEvent(provider, eventId)`, `WebhookInbox(provider, providerEventId)`, `SubscriptionWebhookEvent(provider, eventId)` ("THE DEDUP WALL", `:1592-1594`), `CouponRedemption(couponId, shopId)` (double-redemption race guard, `:1408-1410`), `PaymentEvidence(transactionRef)` (unused but constrained), `Refund(provider, providerRefundId)`, `SubscriptionPayment.idempotencyKey` ("a double-click checkout cannot create two pending payments for one quote", `:1565-1567`), `Printer(shopId, systemName)`, `PrinterPath(printerId, agentId, kind)`, partial uniques (PaymentAttempt created-per-order; PrintJob active-per-file; Order tokenNumber-per-shop) in `pg-constraints.sql`.

### 8.8 Transaction boundaries — strong, verified in code
| Boundary | Enforcement |
|---|---|
| SyncEvent outbox append | SAME transaction as the order/job mutation; optimistic `syncRev` increment with retry (`src/lib/sync/outbox.ts:14-25`) |
| Invoice number allocation | Same transaction as invoice insert (`schema.prisma:1619-1624`) |
| Queue v2 claim | Optimistic concurrency `version` guard; atomic `UPDATE … WHERE version = expected` (`src/lib/queue/claim-service.ts:49-99`) |
| Payment state transitions | Conditional updates (race-safe); `verify-payment/route.ts:128-139` |
| Webhook crediting | Signature-verified, amount-checked vs server-computed total, fail-closed re-verification (PAY-003) |
| Checkout | Server-side re-pricing — "NO client-supplied amount is accepted (the request body is not even read)" (`orders/[id]/checkout/route.ts:23-28`) |
| Coupon redemption | DB arbitration via UNIQUE; loser rejected (`schema.prisma:1295-1299`) |
| One-subscription-per-shop / one-active-contract | Repo-layer conditional END-then-INSERT inside the transaction (partial UNIQUE not expressible in Prisma; documented `:1487-1494`, `:1310-1315`) — residual concurrent-create race noted in the repository header |

### 8.9 Retention implications — partial coverage
| Data | Retention | Sweep |
|---|---|---|
| Cloud files | after_receipt 15 min / after_collect / shop retentionHours 24h | FileCleanupTask + `/api/v1/cron/cleanup` |
| UploadSession/Chunk | janitor (lastChunkAt) | `/api/v1/cron/cleanup-uploads` |
| RefreshToken | TTL sweep | `/api/v1/cron/cleanup` |
| SyncEvent | retention window (deltaSafe:false → full snapshot) | `/api/v1/cron/cleanup` |
| PriceQuoteSnapshot | 24h + releases redemption slots | `/api/v1/cron/cleanup` (Phase F sweep) |
| **AuditLog / Notification / OrderEvent** | **NONE documented — indefinite growth** | none |
| Order/PrintJob/Payment rows | permanent (financial/execution record) | none (correct) |

**Finding (P3):** AuditLog, Notification and OrderEvent have no retention or archiving policy. At current scale this is harmless; document a policy before it becomes an operational issue.

### 8.10 Orphaned records
- No hard-delete paths for shops/orders/jobs in the application → classic orphans cannot arise from app flows.
- `Customer.deletedAt` soft-delete is the sync-visible deletion path — correct.
- The dangling-owner risk (§8.2) is the only structural orphan exposure; no production incident evidenced.

---

## 9. Index coverage summary

- **Well-indexed hot paths:** PrintJob (5 composite), PrintAgent (4, all shopId-prefixed), Order (4 + 2 unique), PaymentAttempt (4), SyncEvent (unique+index), Notification, AuditLog, SupportTicket `(status, createdAt)`, `(email, createdAt)`.
- **Missing index candidates:**
  1. `Order.orderNumber` — used by the public `/o/lookup` (`findOne` by orderNumber, cross-shop) — P3.
  2. `Order.paymentUtr` — no index; grep shows no lookup-by-UTR query path today (grep `paymentUtr` — read in reconciliation views only) — informational.
  3. `CustomerAccount.clerkId` — `@@index([clerkId])` duplicates the `@unique` constraint's implicit index — harmless redundancy (P4-cosmetic).
- **Redundant `@@index([slug])` on Shop** (`schema.prisma:114`) duplicates the `@unique` implicit index — harmless, cosmetic.

---

## 10. Cross-model relationship diagram (textual)

```
Shop (tenant root)
 ├─ User (shopId FK; role owner/staff; isAdmin → admin console)
 │   ├─ PasswordResetToken, AuditLog(userId)
 │   └─ RefreshToken (logical userId, TTL-swept)
 ├─ Order (shopId FK, Restrict)
 │   ├─ customerToken ── customer bearer credential (/api/v1/o/[token]/*)
 │   ├─ customerId → CustomerAccount (optional; guest orders null)
 │   ├─ PrintFile* ── PrintSpec (1:1) ── UploadSession → UploadChunk (Cascade)
 │   ├─ PaymentAttempt → PaymentEvent (dedup wall)
 │   ├─ Payment (direct-UPI/counter) ── screenshotStorageKey
 │   ├─ Refund (provider replay guard)
 │   ├─ OrderEvent (append-only timeline)
 │   └─ Notification (in-app)
 ├─ PrintJob (fileId FK; queue v1 status-claim + v2 lease/claim)
 │   ├─ partial unique: one ACTIVE job per file (pg-constraints.sql)
 │   └─ PrintDeliveryAttempt (logical FKs) ── FileCleanupTask (logical)
 ├─ PrintAgent (tokenHash credential)
 │   ├─ PairingTicket (single-use, hashed)
 │   ├─ DeviceCommand (catalogue-validated)
 │   └─ PrinterPath → Printer (desired-config ack protocol)
 ├─ PriceRule / Addon (pricing)
 ├─ ShopGmailConnection (1:1, encrypted refresh token) ┄ PaymentEvidence (UNUSED)
 ├─ SyncEvent (outbox; rev from Shop.syncRev) / DeviceSyncState / Customer (directory)
 └─ AuditLog

Platform-level (no tenant): PlatformSetting · Admin{Mfa,BackupCode,AuthChallenge,Session}
 · CustomerAccount (consumer identity — separate from User BY DESIGN)
 · Plan → PlanVersion → PlanPrice · PromotionCampaign → Coupon → CouponRedemption
 · ShopContract · PriceQuoteSnapshot · ShopSubscription → SubscriptionPayment
   / SubscriptionWebhookEvent (dedup wall) / SubscriptionInvoice → InvoiceNumberSequence
 · RazorpayPlanMap · SupportTicket (accessToken credential)
```

---

## 11. Recommendations (database)

1. **P0:** Execute the production migration reconciliation runbook (`docs/testing/PRODUCTION-DEPLOYMENT-RECOVERY.md` §11.A) — `CustomerResetToken` is still missing in production; `_prisma_migrations` does not describe the real database.
2. **P2:** Add DB FK (or at minimum an app-level invariant + test) for `Shop.ownerUserId`; align the two ownership paths (`User.shopId` vs `Shop.ownerUserId`) or document why both exist.
3. **P2:** Fold the inline-auth job endpoints back under `withAuth` (see SECURITY-REVIEW) — the `RefreshToken` no-user-read rotation amplifies it.
4. **P3:** Index `Order.orderNumber` (public lookup path) or scope the lookup; drop the duplicate `CustomerAccount.clerkId` index and Shop `slug` index in a additive migration when convenient.
5. **P3:** Decide PaymentEvidence's fate when the Gmail reconciliation engine ships (it is the schema for a feature that does not exist yet; do not drop now).
6. **P3:** Document retention policy for AuditLog/Notification/OrderEvent.
7. **P3:** Normalize status-enum casing in a future additive pass (never a destructive change).
