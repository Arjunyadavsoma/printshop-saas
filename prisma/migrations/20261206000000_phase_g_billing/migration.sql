-- Billing integration (Phase G) — the subscription lifecycle rails from
-- docs/ecosystem/04-SUBSCRIPTION-ARCHITECTURE.md (§ subscription lifecycle,
-- prepaid terms, webhook idempotency) + Deliverable 7 §2 model shapes.
-- Purely ADDITIVE: no existing table is touched (the Shop legacy columns
-- Shop.subscriptionTier / subscriptionExpiresAt are MIRRORED by the
-- lifecycle service, not migrated), so a code rollback can leave these
-- tables in place safely — subscriptions created pre-rollback remain valid
-- records (forward-compatible schema, the roadmap's rollback contract).
--
--   ShopSubscription — the billing lifecycle state machine row.
--       status: trialing|active|past_due|grace|paused|canceled|expired.
--       'paused' doubles as the PRE-ACTIVATION holding state (checkout
--       created, first provider confirmation not yet received — webhooks
--       are the ONLY activation path). 'canceled'/'expired' are TERMINAL
--       (monotonic state machine). ONE occupying subscription per shop
--       (trialing/active/past_due/grace) is enforced transactionally in
--       subscription.repository.ts (a partial UNIQUE index is not
--       expressible in the Prisma schema without migrate-diff drift —
--       same finding as the Phase-F one-active-contract invariant).
--       planVersionId is the GRANDFATHERING PIN (pinned at checkout from
--       the Phase-F PriceQuoteSnapshot — priceSnapshotId — the price of
--       record; checkout NEVER recomputes at charge time).
--   SubscriptionPayment — one row per checkout/renewal charge attempt.
--       idempotencyKey UNIQUE (snapshotId+shopId) — the double-click
--       checkout guard. status: created|authorized|captured|failed|refunded.
--   SubscriptionWebhookEvent — THE DEDUP WALL (PaymentEvent discipline):
--       UNIQUE(provider, eventId). For Razorpay (whose subscription webhook
--       bodies carry no top-level event id) eventId is the deterministic
--       composition `${event}:${subscriptionId}:${paymentId|invoiceId}`.
--   SubscriptionInvoice — PRN-SUB-YYYYMM-XXXX, sequential per month.
--       pdfStorageKey NULL = not yet rendered (PDF rendering is Phase J
--       polish; the row is the honest record until then).
--   InvoiceNumberSequence — per-month counter, allocated INSERT-then-
--       increment (primary-key arbitration; Prisma atomic `increment`).
--   RazorpayPlanMap — Razorpay Plans are immutable, so each commercial
--       tuple (planVersionId|billingPeriod|amountPaise|currency) maps to
--       ONE created-on-miss plan id; the UNIQUE id is the concurrency
--       arbiter for simultaneous checkouts of the same tuple.

-- CreateTable
CREATE TABLE "ShopSubscription" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "planVersionId" TEXT NOT NULL,
    "billingPeriod" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'paused',
    "currentPeriodStart" TIMESTAMP(3) NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
    "canceledAt" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT NOT NULL,
    "providerSubscriptionId" TEXT,
    "providerCustomerId" TEXT,
    "priceSnapshotId" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionPayment" (
    "id" TEXT NOT NULL,
    "shopSubscriptionId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerPaymentId" TEXT,
    "providerInvoiceId" TEXT,
    "amountPaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'created',
    "method" TEXT,
    "paidAt" TIMESTAMP(3),
    "idempotencyKey" TEXT NOT NULL,
    "rawEventJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "signatureValid" BOOLEAN NOT NULL DEFAULT false,
    "processedAt" TIMESTAMP(3),
    "processingError" TEXT,
    "payloadJson" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionInvoice" (
    "id" TEXT NOT NULL,
    "shopSubscriptionId" TEXT NOT NULL,
    "subscriptionPaymentId" TEXT NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'issued',
    "pdfStorageKey" TEXT,

    CONSTRAINT "SubscriptionInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvoiceNumberSequence" (
    "monthKey" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceNumberSequence_pkey" PRIMARY KEY ("monthKey")
);

-- CreateTable
CREATE TABLE "RazorpayPlanMap" (
    "compositeKey" TEXT NOT NULL,
    "razorpayPlanId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RazorpayPlanMap_pkey" PRIMARY KEY ("compositeKey")
);

-- CreateIndex
CREATE INDEX "ShopSubscription_shopId_idx" ON "ShopSubscription"("shopId");

-- CreateIndex
CREATE INDEX "ShopSubscription_shopId_status_idx" ON "ShopSubscription"("shopId", "status");

-- CreateIndex
CREATE INDEX "ShopSubscription_providerSubscriptionId_idx" ON "ShopSubscription"("providerSubscriptionId");

-- CreateIndex
CREATE INDEX "ShopSubscription_status_currentPeriodEnd_idx" ON "ShopSubscription"("status", "currentPeriodEnd");

-- CreateIndex
CREATE INDEX "ShopSubscription_priceSnapshotId_idx" ON "ShopSubscription"("priceSnapshotId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionPayment_idempotencyKey_key" ON "SubscriptionPayment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SubscriptionPayment_shopSubscriptionId_status_idx" ON "SubscriptionPayment"("shopSubscriptionId", "status");

-- CreateIndex
CREATE INDEX "SubscriptionPayment_provider_providerPaymentId_idx" ON "SubscriptionPayment"("provider", "providerPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionWebhookEvent_provider_eventId_key" ON "SubscriptionWebhookEvent"("provider", "eventId");

-- CreateIndex
CREATE INDEX "SubscriptionWebhookEvent_provider_receivedAt_idx" ON "SubscriptionWebhookEvent"("provider", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionInvoice_invoiceNumber_key" ON "SubscriptionInvoice"("invoiceNumber");

-- CreateIndex
CREATE INDEX "SubscriptionInvoice_shopSubscriptionId_issuedAt_idx" ON "SubscriptionInvoice"("shopSubscriptionId", "issuedAt");

-- CreateIndex
CREATE INDEX "SubscriptionInvoice_issuedAt_idx" ON "SubscriptionInvoice"("issuedAt");
