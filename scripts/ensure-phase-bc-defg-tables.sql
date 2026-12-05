-- PHASE B–G SCHEMA ENSURE (2026-12-05 production incident fix)
--
-- Same incident as ensure-auth-critical.sql: the Phase B–J deploys (Dec 4-5)
-- shipped code whose Prisma client expects the Phase B/C/D/E/F/G schema
-- (Shop.syncRev + SyncEvent outbox, PrintAgent presence diagnostics,
-- Printer desired-config, PlatformSetting, the subscription catalogue,
-- promotions, and billing tables) — but the production schema-sync steps
-- failed silently on every deploy (migrate deploy: instant failure on the
-- empty _prisma_migrations chain; db push: refusal on the unrelated
-- Order.[shopId, customerToken] drift). Every one of those routes would
-- 500 in production until this schema exists.
--
-- This script converges the database to prisma/schema.prisma for ALL
-- post-2026-12-02 objects, using the exact DDL of the corresponding
-- migrations (20261201140000 → 20261206000000) — every statement is
-- IF NOT EXISTS-guarded (or pg_constraint/pg_indexes-guarded), additive
-- only, and a no-op on objects that already exist. Safe on every deploy.
--
-- Objects covered, in order:
--   Phase 6/B : Shop.syncRev, SyncEvent (+3 indexes), PrintAgent
--               connectionState/updateState, machineId (+index)
--   Phase C.2 : Printer desiredConfig / desiredConfigRev / configAckRev /
--               configAckAt
--   Phase D.5 : PlatformSetting
--   Phase E   : Plan, PlanVersion, PlanPrice (+ indexes + FKs), legacy
--               Subscription table drop (ONLY if empty — see guard)
--   Phase F   : PromotionCampaign, Coupon, CouponRedemption, ShopContract,
--               PriceQuoteSnapshot (+ indexes)
--   Phase G   : ShopSubscription, SubscriptionPayment,
--               SubscriptionWebhookEvent, SubscriptionInvoice,
--               InvoiceNumberSequence, RazorpayPlanMap (+ indexes)
--
-- After this script, `prisma migrate diff --from-url --to-schema-datamodel`
-- must be empty for these objects (verified on PostgreSQL 17 locally) —
-- i.e. prisma db push becomes a no-op again and future additive changes
-- stop being blocked by this backlog.

-- ── Phase 6/B: per-shop monotonic sync revision counter ────────────────
ALTER TABLE "Shop" ADD COLUMN IF NOT EXISTS "syncRev" INTEGER NOT NULL DEFAULT 0;

-- ── Phase 6/B: transactional outbox ────────────────────────────────────
CREATE TABLE IF NOT EXISTS "SyncEvent" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "rev" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncEvent_pkey" PRIMARY KEY ("id")
);

-- One rev per shop per event (the monotonicity guarantee at the DB level).
CREATE UNIQUE INDEX IF NOT EXISTS "SyncEvent_shopId_rev_key" ON "SyncEvent"("shopId", "rev");
-- The delta-pull scan: WHERE "shopId" = ? AND "rev" > ? ORDER BY "rev".
CREATE INDEX IF NOT EXISTS "SyncEvent_shopId_rev_idx" ON "SyncEvent"("shopId", "rev");
-- Retention sweep (daily cleanup cron prunes events older than the window).
CREATE INDEX IF NOT EXISTS "SyncEvent_createdAt_idx" ON "SyncEvent"("createdAt");

-- ── Phase B.1: PrintAgent presence diagnostics (nullable, additive) ────
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "connectionState" TEXT;
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "updateState" TEXT;

-- ── Device linking Phase 2: PrintAgent.machineId (non-secret dedupe hint)
ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "machineId" TEXT;
CREATE INDEX IF NOT EXISTS "PrintAgent_shopId_machineId_idx" ON "PrintAgent"("shopId", "machineId");

-- ── Phase C.2: Printer desired/reported configuration ──────────────────
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "desiredConfig" TEXT;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "desiredConfigRev" INTEGER;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "configAckRev" INTEGER;
ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "configAckAt" TIMESTAMP(3);

-- ── Phase D.5: PlatformSetting (key-value platform configuration) ──────
CREATE TABLE IF NOT EXISTS "PlatformSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

-- ── Phase E: subscription catalogue ────────────────────────────────────
CREATE TABLE IF NOT EXISTS "Plan" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PlanVersion" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "entitlementsJson" TEXT NOT NULL DEFAULT '{}',
    "publishedAt" TIMESTAMP(3),
    "publishedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PlanPrice" (
    "id" TEXT NOT NULL,
    "planVersionId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "billingPeriod" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "saleAmountPaise" INTEGER,
    "regionCode" TEXT,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanPrice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Plan_key_key" ON "Plan"("key");
CREATE INDEX IF NOT EXISTS "Plan_status_sortOrder_idx" ON "Plan"("status", "sortOrder");
CREATE UNIQUE INDEX IF NOT EXISTS "PlanVersion_planId_version_key" ON "PlanVersion"("planId", "version");
CREATE INDEX IF NOT EXISTS "PlanVersion_planId_version_idx" ON "PlanVersion"("planId", "version");
CREATE INDEX IF NOT EXISTS "PlanPrice_planVersionId_billingPeriod_idx" ON "PlanPrice"("planVersionId", "billingPeriod");

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PlanVersion_planId_fkey') THEN
        ALTER TABLE "PlanVersion"
            ADD CONSTRAINT "PlanVersion_planId_fkey"
            FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PlanPrice_planVersionId_fkey') THEN
        ALTER TABLE "PlanPrice"
            ADD CONSTRAINT "PlanPrice_planVersionId_fkey"
            FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;

-- ── Phase F: pricing & promotions ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS "PromotionCampaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" TEXT NOT NULL DEFAULT 'auto_discount',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "priority" INTEGER NOT NULL DEFAULT 100,
    "discountType" TEXT,
    "discountValue" INTEGER,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "regionCode" TEXT,
    "appliesToNewSubscribersOnly" BOOLEAN NOT NULL DEFAULT false,
    "maxRedemptions" INTEGER,
    "redemptionsCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PromotionCampaign_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "Coupon" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "discountType" TEXT NOT NULL,
    "discountValue" INTEGER NOT NULL,
    "maxRedemptions" INTEGER,
    "redemptionsCount" INTEGER NOT NULL DEFAULT 0,
    "perShopLimit" INTEGER NOT NULL DEFAULT 1,
    "appliesToPlanKeys" TEXT,
    "appliesToPeriods" TEXT,
    "regionCode" TEXT,
    "validFrom" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "minAmountPaise" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "CouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "orderId" TEXT,
    "redeemedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CouponRedemption_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ShopContract" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "billingPeriod" TEXT NOT NULL,
    "customPricePaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'active',
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3),
    "note" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShopContract_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PriceQuoteSnapshot" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "planKey" TEXT NOT NULL,
    "billingPeriod" TEXT NOT NULL,
    "planVersionId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "regionCode" TEXT,
    "listPaise" INTEGER NOT NULL,
    "discountPaise" INTEGER NOT NULL,
    "finalPaise" INTEGER NOT NULL,
    "applied" TEXT NOT NULL,
    "couponId" TEXT,
    "campaignId" TEXT,
    "contractId" TEXT,
    "breakdownJson" TEXT NOT NULL DEFAULT '[]',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceQuoteSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Coupon_code_key" ON "Coupon"("code");
CREATE INDEX IF NOT EXISTS "PromotionCampaign_status_type_priority_idx" ON "PromotionCampaign"("status", "type", "priority");
CREATE INDEX IF NOT EXISTS "PromotionCampaign_regionCode_idx" ON "PromotionCampaign"("regionCode");
CREATE INDEX IF NOT EXISTS "Coupon_status_validUntil_idx" ON "Coupon"("status", "validUntil");
CREATE INDEX IF NOT EXISTS "Coupon_campaignId_idx" ON "Coupon"("campaignId");
-- The hard per-shop single-live-redemption floor + race guard.
CREATE UNIQUE INDEX IF NOT EXISTS "CouponRedemption_couponId_shopId_key" ON "CouponRedemption"("couponId", "shopId");
CREATE INDEX IF NOT EXISTS "CouponRedemption_couponId_redeemedAt_idx" ON "CouponRedemption"("couponId", "redeemedAt");
CREATE INDEX IF NOT EXISTS "ShopContract_shopId_status_idx" ON "ShopContract"("shopId", "status");
CREATE INDEX IF NOT EXISTS "ShopContract_planKey_status_idx" ON "ShopContract"("planKey", "status");
CREATE INDEX IF NOT EXISTS "PriceQuoteSnapshot_shopId_createdAt_idx" ON "PriceQuoteSnapshot"("shopId", "createdAt");
CREATE INDEX IF NOT EXISTS "PriceQuoteSnapshot_expiresAt_idx" ON "PriceQuoteSnapshot"("expiresAt");
CREATE INDEX IF NOT EXISTS "PriceQuoteSnapshot_couponId_idx" ON "PriceQuoteSnapshot"("couponId");

-- ── Phase G: billing lifecycle ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ShopSubscription" (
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

CREATE TABLE IF NOT EXISTS "SubscriptionPayment" (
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

CREATE TABLE IF NOT EXISTS "SubscriptionWebhookEvent" (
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

CREATE TABLE IF NOT EXISTS "SubscriptionInvoice" (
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

CREATE TABLE IF NOT EXISTS "InvoiceNumberSequence" (
    "monthKey" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceNumberSequence_pkey" PRIMARY KEY ("monthKey")
);

CREATE TABLE IF NOT EXISTS "RazorpayPlanMap" (
    "compositeKey" TEXT NOT NULL,
    "razorpayPlanId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RazorpayPlanMap_pkey" PRIMARY KEY ("compositeKey")
);

CREATE INDEX IF NOT EXISTS "ShopSubscription_shopId_idx" ON "ShopSubscription"("shopId");
CREATE INDEX IF NOT EXISTS "ShopSubscription_shopId_status_idx" ON "ShopSubscription"("shopId", "status");
CREATE INDEX IF NOT EXISTS "ShopSubscription_providerSubscriptionId_idx" ON "ShopSubscription"("providerSubscriptionId");
CREATE INDEX IF NOT EXISTS "ShopSubscription_status_currentPeriodEnd_idx" ON "ShopSubscription"("status", "currentPeriodEnd");
CREATE INDEX IF NOT EXISTS "ShopSubscription_priceSnapshotId_idx" ON "ShopSubscription"("priceSnapshotId");
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionPayment_idempotencyKey_key" ON "SubscriptionPayment"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_shopSubscriptionId_status_idx" ON "SubscriptionPayment"("shopSubscriptionId", "status");
CREATE INDEX IF NOT EXISTS "SubscriptionPayment_provider_providerPaymentId_idx" ON "SubscriptionPayment"("provider", "providerPaymentId");
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionWebhookEvent_provider_eventId_key" ON "SubscriptionWebhookEvent"("provider", "eventId");
CREATE INDEX IF NOT EXISTS "SubscriptionWebhookEvent_provider_receivedAt_idx" ON "SubscriptionWebhookEvent"("provider", "receivedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionInvoice_invoiceNumber_key" ON "SubscriptionInvoice"("invoiceNumber");
CREATE INDEX IF NOT EXISTS "SubscriptionInvoice_shopSubscriptionId_issuedAt_idx" ON "SubscriptionInvoice"("shopSubscriptionId", "issuedAt");
CREATE INDEX IF NOT EXISTS "SubscriptionInvoice_issuedAt_idx" ON "SubscriptionInvoice"("issuedAt");

-- ── Phase E: drop the orphaned legacy "Subscription" table ─────────────
-- Zero call sites (verified twice — see migration 20261204000000 header).
-- NEVER drop data blindly: only drop when the table is EMPTY; if rows are
-- present (unexpected — no code path ever wrote it), keep the table and
-- warn loudly so the owner can inspect. Until it is dropped, prisma db
-- push keeps reporting it as drift — harmless (ensure scripts carry the
-- schema), but noisy.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'Subscription') THEN
        IF EXISTS (SELECT 1 FROM "Subscription" LIMIT 1) THEN
            RAISE WARNING 'legacy "Subscription" table has rows — NOT dropping (unexpected; no code path writes it). Inspect and drop manually.';
        ELSE
            DROP TABLE "Subscription";
        END IF;
    END IF;
END $$;
