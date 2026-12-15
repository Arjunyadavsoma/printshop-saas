# Deliverable 8 — Database and API Design

**Conventions (inherited from the audited schema):** no Prisma enums (plain strings with documented value sets, enforced by zod + state machines); integer paise for money; `@@index` on every hot lookup; unique constraints as replay guards; additive-only migrations for the installed base; FKs explicit; shop-level tenant isolation on every subscription table.

---

## 1. Entity relationship overview (subscription domain)

```
ProductFamily 1─* SubscriptionPlan 1─* PlanVersion 1─* PlanPrice (freq × currency × regionScope × sale)
                                    PlanVersion 1─* PlanEntitlement *─1 FeatureDefinition
SubscriptionPlan *─1 ShopContract *─1 Shop            (custom prices; optional window; approval)
PromotionCampaign 1─* PromotionEligibilityRule        (plans/frequencies/shops/regions/new-vs-existing)
PromotionCampaign 1─1 Coupon (nullable code → automatic campaign)
Coupon 1─* CouponRedemption *─1 Shop (constraints: per-shop, global counters)
Shop 1─1 ShopSubscription 1─* SubscriptionItem (PLAN | ADDON)
        ShopSubscription 1─1 SubscriptionPriceSnapshot (immutable breakdown)
        ShopSubscription 1─* SubscriptionPayment 1─* SubscriptionWebhookEvent
        ShopSubscription 1─* SubscriptionInvoice
        Shop 1─* SubscriptionEntitlementOverride (time-windowed, reason, admin)
User(admin) ── AuditLog (all commercial mutations, before/after)
```

Device domain (existing, with additions): `Shop 1─* PrintAgent 1─* PrinterPath *─1 Printer`; `Shop 1─* DeviceCommand`; `Shop 1─* SyncEvent (rev unique per shop)`; `DeviceSyncState` (repurposed as integer outbox cursor); NEW: `Printer.desiredConfig/configRev/configAckRev` (or child table).

## 2. Proposed Prisma models (subscription domain — additive migration)

```prisma
model ProductFamily {
  id String @id @default(uuid())
  key String @unique                       // "shops-core"
  name String
  createdAt DateTime @default(now())
  plans SubscriptionPlan[]
}

model SubscriptionPlan {
  id String @id @default(uuid())
  familyId String
  family ProductFamily @relation(fields: [familyId], references: [id])
  slug String @unique                      // "pro"
  internalName String
  publicName String
  description String?
  benefitsJson Json @default("[]")         // ordered public benefit strings
  displayOrder Int @default(0)
  recommended Boolean @default(false)
  status String @default("draft")          // draft|published|archived
  providerPlanRefs Json @default("{}")     // razorpay plan ids per (versionId,frequency) — cache
  versions PlanVersion[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  @@index([familyId, status, displayOrder])
}

model PlanVersion {
  id String @id @default(uuid())
  planId String
  plan SubscriptionPlan @relation(fields: [planId], references: [id])
  versionNumber Int                        // per-plan, 1..n
  status String @default("draft")          // draft|published|archived |scheduled
  effectiveFrom DateTime?                  // scheduled publishing/renewal pricing
  trialDays Int?                           // null = no trial
  trialRequiresPaymentMethod Boolean @default(true)
  renewalPolicy String @default("grandfather") // grandfather|current_published
  upgradePolicy String @default("immediate_with_proration")  // immediate|at_period_end
  downgradePolicy String @default("at_period_end")
  deviceLimit Int?  printerLimit Int?  staffLimit Int?   // null = unlimited (feature gates still apply)
  entitlements PlanEntitlement[]
  prices PlanPrice[]
  publishedAt DateTime?
  publishedBy String?                      // admin userId
  createdAt DateTime @default(now())
  @@unique([planId, versionNumber])
  @@index([status, effectiveFrom])
}

model PlanPrice {
  id String @id @default(uuid())
  versionId String
  version PlanVersion @relation(fields: [versionId], references: [id])
  frequency String                          // monthly|quarterly|half_yearly|yearly|prepaid_term|free
  prepaidMonths Int?                        // for prepaid_term
  currency String @default("INR")
  regionScope Json?                         // null=global | {country|state|city|pincode[]}
  listAmountPaise Int                       // 0 allowed (free plan)
  saleAmountPaise Int?
  saleStartsAt DateTime?  saleEndsAt DateTime?
  createdAt DateTime @default(now())
  @@unique([versionId, frequency, currency, regionScopeHash])   // regionScopeHash = canonical hash
  @@index([versionId, frequency])
}

model FeatureDefinition {
  key String @id                            // "analytics" | "multi_device" | "printer_quota"...
  kind String                               // boolean|numeric|tier
  description String
  entitlements PlanEntitlement[]
}

model PlanEntitlement {
  id String @id @default(uuid())
  versionId String
  version PlanVersion @relation(fields: [versionId], references: [id])
  featureKey String
  valueJson Json                            // true | 5 | "unlimited" | tier name
  @@unique([versionId, featureKey])
}

model ShopSubscription {                    // replaces orphaned Subscription (drop old table in migration)
  id String @id @default(uuid())
  shopId String @unique                     // one live subscription per shop (v1)
  shop Shop @relation(fields: [shopId], references: [id])
  status String @default("incomplete")      // incomplete|trialing|active|pending|halted|suspended|
                                            // cancellation_scheduled|cancelled|expired|completed
  planVersionId String
  planVersion PlanVersion @relation(fields: [planVersionId], references: [id])
  frequency String
  currentPeriodStart DateTime  currentPeriodEnd DateTime
  trialEndsAt DateTime?
  cancelAt DateTime?  cancelledAt DateTime?  cancellationReason String?
  provider String?                          // razorpay | null (manual/complimentary)
  providerSubscriptionId String?  providerCustomerId String?
  providerMandateId String?                 // UPI AutoPay / eMandate ref
  paymentMethodKind String?                 // upi_autopay|card|emandate|prepaid|manual
  graceUntil DateTime?
  entitlementsRev Int @default(0)           // bumped on any entitlement-affecting change
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  items SubscriptionItem[]
  payments SubscriptionPayment[]
  invoices SubscriptionInvoice[]
  @@unique([provider, providerSubscriptionId])
  @@index([status, currentPeriodEnd])
  @@index([shopId])
}

model SubscriptionItem {
  id String @id @default(uuid())
  subscriptionId String
  subscription ShopSubscription @relation(fields: [subscriptionId], references: [id])
  kind String @default("PLAN")              // PLAN|ADDON
  catalogueItemId String                    // planVersionId or addon catalogue id
  snapshotId String
  snapshot SubscriptionPriceSnapshot @relation(fields: [snapshotId], references: [id])
  @@unique([subscriptionId, kind, catalogueItemId])
}

model SubscriptionPriceSnapshot {           // immutable — the purchased terms
  id String @id @default(uuid())
  shopId String
  planVersionId String  frequency String  currency String @default("INR")
  cataloguePaise Int  publishedPaise Int  salePaise Int?
  couponId String?  campaignId String?  contractId String?
  discountPaise Int @default(0)  discountKind String?      // percent|fixed|contract
  taxPaise Int @default(0)  taxBreakdown Json?
  finalPaise Int
  breakdownJson Json                        // full resolver trace (auditable pricing)
  createdAt DateTime @default(now())
  @@index([shopId, createdAt])
}

model ShopContract {                        // shop-specific custom prices
  id String @id @default(uuid())
  shopId String
  planId String                             // applies to a plan (any published version unless versionId set)
  planVersionId String?
  frequency String
  amountPaise Int
  startsAt DateTime  endsAt DateTime?
  reason String                             // mandatory
  approvedBy String                         // admin userId
  status String @default("active")          // active|expired|revoked
  createdAt DateTime @default(now())
  @@index([shopId, status])
  @@index([planId, status])
}

model PromotionCampaign {
  id String @id @default(uuid())
  name String
  kind String @default("coupon")            // coupon|automatic|private|regional
  discountKind String                       // percent|fixed
  discountValue Int                         // percent (1-100) or paise
  minInvoicePaise Int @default(0)
  maxDiscountPaise Int?
  durationKind String @default("once")      // once|n_cycles|until_date|lifetime
  durationCycles Int?  untilDate DateTime?
  startsAt DateTime  endsAt DateTime
  priority Int @default(0)
  newSubscribersOnly Boolean @default(false)
  existingSubscribersOnly Boolean @default(false)
  status String @default("active")          // active|paused|revoked
  code String? @unique                      // null → automatic; high-entropy when set
  redemptions CouponRedemption[]
  rules PromotionEligibilityRule[]
  createdBy String  createdAt DateTime @default(now())
  @@index([status, startsAt, endsAt])
}

model PromotionEligibilityRule {
  id String @id @default(uuid())
  campaignId String
  campaign PromotionCampaign @relation(fields: [campaignId], references: [id])
  ruleKind String         // plan|frequency|shop|region
  valueJson Json          // planIds[] | frequencies[] | shopIds[] | {country|state|city|pincode[]}
  @@unique([campaignId, ruleKind])
}

model CouponRedemption {
  id String @id @default(uuid())
  campaignId String
  campaign PromotionCampaign @relation(fields: [campaignId], references: [id])
  shopId String
  subscriptionId String
  invoiceId String?
  discountPaise Int
  redeemedAt DateTime @default(now())
  @@unique([campaignId, shopId])            // per-shop-once (primary abuse guard)
  @@index([campaignId, redeemedAt])
}

model SubscriptionEntitlementOverride {
  id String @id @default(uuid())
  shopId String
  featureKey String
  valueJson Json                           // true|5|"unlimited"|null(remove)
  startsAt DateTime  endsAt DateTime?      // time-limited or permanent
  reason String                             // mandatory
  grantedBy String                          // admin userId
  createdAt DateTime @default(now())
  @@index([shopId, featureKey, endsAt])
}

model SubscriptionPayment {
  id String @id @default(uuid())
  subscriptionId String
  subscription ShopSubscription @relation(fields: [subscriptionId], references: [id])
  shopId String
  provider String?
  providerInvoiceId String?  providerPaymentId String?
  attemptNumber Int @default(1)             // retry T+1/T+2/T+3
  amountPaise Int
  status String @default("created")         // created|pending|paid|failed|refunded
  method String?
  invoice SubscriptionInvoice?  paidAt DateTime?  failedAt DateTime?
  createdAt DateTime @default(now())
  @@unique([provider, providerPaymentId])
  @@index([subscriptionId, status])
  @@index([shopId, createdAt])
}

model SubscriptionInvoice {
  id String @id @default(uuid())
  subscriptionId String
  subscription ShopSubscription @relation(fields: [subscriptionId], references: [id])
  shopId String
  number String @unique                     // INV-YYYY-NNNNN sequence
  periodStart DateTime  periodEnd DateTime
  snapshotId String
  amountPaise Int  taxPaise Int  totalPaise Int
  status String @default("open")            // open|paid|void|uncollectible
  issuedAt DateTime @default(now())
  gstin String?  placeOfSupply String?      // Open Decision #2
  pdfStorageKey String?
  @@index([shopId, issuedAt])
}

model SubscriptionWebhookEvent {            // mirrors PaymentEvent discipline
  id String @id @default(uuid())
  provider String
  eventId String                            // provider's event id
  eventType String                          // subscription.activated|charged|halted|cancelled...
  subscriptionId String?  providerSubscriptionId String?
  signatureValid Boolean @default(false)
  processingStatus String @default("received")  // received|processed|skipped|failed|dead
  receivedAt DateTime @default(now())  processedAt DateTime?
  retryCount Int @default(0)  nextRetryAt DateTime?
  errorMessage String?
  @@unique([provider, eventId])
  @@index([processingStatus, nextRetryAt])
}
```

**Device-domain additions (additive):** `Printer.desiredConfig Json?`, `Printer.configRev Int @default(0)`, `Printer.configAckRev Int?`, `Printer.configAckError String?`; `DeviceSyncState.syncCursor` re-typed semantically to the integer outbox rev (store as string for compat, document as integer); `PrintAgent.connectionState String?`, `PrintAgent.updateState String?` (additive heartbeat-reported); new `SyncEvent` kinds: `subscription.updated`, `printer.config_changed`.

**Drop/migrate:** orphaned `Subscription` table → replaced by `ShopSubscription` (data migration: production has zero rows — VERIFIED no call sites; seeds write 'pro' for demo — update seeds).

## 3. Migration & rollback strategy

1. **Pre-flight:** production schema compatibility check (never assume local = prod; migration-integrity CI workflow — currently dead, fix first) against a disposable PostgreSQL (the CI already provisions tier DBs).
2. **Order:** (a) add subscription tables (pure additive, no FK from existing tables); (b) add Printer config columns + agent state columns; (c) seed `FeatureDefinition` + four plans + `free` published version price 0; (d) data-migrate `Shop.subscriptionTier` → nothing (free tier maps to the free plan by absence of a `ShopSubscription` row; non-free values, if any appear in prod, map to matching published plan versions with grandfathered snapshots); (e) drop orphaned `Subscription` only after zero-dependency verification.
3. **Backward compatibility:** every new column nullable/defaulted; existing routes untouched until their replacement ships; devices ignore unknown SyncEvent kinds (additive protocol, same as previous phases).
4. **Rollback:** forward-recovery strategy (additive migrations are safe to leave in place while code rolls back; the only destructive step is (e) — deferred until Stage-2 acceptance). Documented per-migration rollback notes, same pattern as the existing migration chain.
5. **Index strategy:** listed per model above — every admin list filter (status+period, shopId+createdAt), every enforcement lookup (shopId+featureKey), every replay guard (uniques).
6. **Tenant isolation:** shopId FK on all subscription-domain rows; every query path goes through shop-scoped repositories (existing pattern); admin routes explicitly cross-shop with permission checks (never accidental).

## 4. API contracts (new routes — existing audited inventory is the base; no duplicates)

### 4.1 Shopkeeper subscription API (account JWT, `withAuth(['owner','staff'])` — staff read-only)

| Route | Method | Purpose | Notes |
|---|---|---|---|
| `/api/v1/subscriptions/me` | GET | status, plan, entitlements, renewal, usage | one source for web+Windows |
| `/api/v1/subscriptions/plans` | GET | catalogue + eligibility-filtered offers | server applies region/shop/new-vs-existing; includes nextOfferPromptAt |
| `/api/v1/subscriptions/quote` | POST | price for {planVersionId, frequency, couponCode?} | deterministic resolver (Deliverable 5 §5); rate 20/min; invalid coupon → typed error, no enumeration |
| `/api/v1/subscriptions/checkout` | POST | initiate checkout → provider URL or test-mode stub | creates incomplete ShopSubscription + snapshot; idempotency-Key required |
| `/api/v1/subscriptions/cancel` | POST | {reason?} → cancel at period end (default) or immediate | state-machine guarded |
| `/api/v1/subscriptions/resume` | POST | undo cancellation_scheduled | guarded |
| `/api/v1/subscriptions/invoices` | GET | list + download link | |
| `/api/v1/subscriptions/webhook/razorpay` | POST | provider webhook | raw-body signature; SubscriptionWebhookEvent dedup; **unauthenticated by design (signature is the auth)**; rate 60/min |

Error codes (stable, following the existing envelope): `PLAN_NOT_FOUND`, `PLAN_NOT_PUBLISHED`, `PRICE_NOT_AVAILABLE` (frequency/region), `COUPON_INVALID`, `COUPON_EXPIRED`, `COUPON_LIMIT_REACHED`, `COUPON_NOT_ELIGIBLE`, `ALREADY_SUBSCRIBED`, `SUBSCRIPTION_STATE_CONFLICT`, `PROVIDER_ERROR`, `ENTITLEMENT_REQUIRED` (existing).

### 4.2 Management API (platform team; re-auth header for high-risk)

> Historical note: the `/api/v1/admin/subscription/*` management surface was
> built as designed below and has since been REMOVED together with the admin
> panel (see CHANGELOG). Catalogue/promotions management now runs as direct
> platform-team operations against the database.

As originally designed — plans CRUD + `publish`/`archive`/`duplicate`; coupons CRUD + `disable`; campaigns CRUD; regional-rules CRUD; `shops/[id]/offers` GET/POST (grant shop offer — reason mandatory); `subscribers` GET + `[id]/{suspend,resume,cancel,extend}`; `payments` GET; `invoices` GET; `refunds` POST; `price-history` GET; audit actions on every mutation with before/after.

### 4.3 Device API additions (device token, `withDeviceAuth`)

| Route | Method | Purpose |
|---|---|---|
| `POST /api/v1/agents/config/ack` | POST | acknowledge applied printer configRev (+error) — idempotent per (printerId, configRev) |
| heartbeat (existing) | POST | additive fields: connectionState, updateState (ignored by old servers; old clients simply don't send) |
| `companion/shop-snapshot` (existing) | GET | additive `subscription` block + `entitlementsRev` |
| `POST /api/v1/agents/register` (existing) | POST | **fix null-serialization** (client-side serializer change) |

### 4.4 Shared contract & stability

All responses use the existing `ok()`/error envelope + `x-request-id`; zod-validated inputs; stable error codes (above); idempotency keys on checkout and command issuance (existing pattern); no secrets or provider credentials in any response; OpenAPI-style schemas documented in `docs/ecosystem/07-DATABASE-API-DESIGN.md` companion JSON at implementation time (Stage 2 deliverable).
