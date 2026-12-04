-- Pricing & promotions (Phase F) — the promotions engine + deterministic
-- price resolver from docs/ecosystem/04-SUBSCRIPTION-ARCHITECTURE.md §4–§5
-- (Deliverable 8 §2 is the model superset; this migration carries the
-- Phase-F task brief's delta). Purely ADDITIVE: no existing table is
-- touched, so a code rollback can leave these tables in place safely
-- (forward-recovery strategy, same as the Phase-E catalogue migration).
--
--   PromotionCampaign — automatic (auto_discount) or code-based
--       (coupon_campaign) promotion window. LOWER priority number = HIGHER
--       precedence among active auto campaigns. status 'ended' is terminal;
--       'paused' is the instant-kill rollback switch.
--   Coupon — redeemable code (UPPERCASE UNIQUE; lookups normalize the same
--       way so case can never create a second coupon). appliesToPlanKeys /
--       appliesToPeriods are JSON TEXT arrays; NULL = all.
--   CouponRedemption — one row per LIVE redemption slot, created at QUOTE-
--       SNAPSHOT time (not checkout). UNIQUE(couponId, shopId) is the hard
--       single-live-redemption-per-shop floor AND the double-redemption race
--       guard: two concurrent quotes for the same coupon+shop are arbitrated
--       by the database — exactly one insert wins, the loser is rejected
--       with the eligibility error. perShopLimit > 1 is additionally checked
--       with a counting query before insert; under the UNIQUE floor a shop
--       holds at most one live slot at a time, so perShopLimit > 1 in
--       practice means "may redeem again once the previous slot is released
--       by the expiry sweep". (Deliberately no FK constraints to Coupon —
--       plain-string references, same decoupling choice as the Phase-E
--       catalogue block.)
--   ShopContract — negotiated shop-specific price. ONE ACTIVE contract per
--       shop at a time. A partial UNIQUE("shopId") WHERE status='active' is
--       NOT expressible in the Prisma schema (would show as unresolvable
--       drift on every migrate diff), so the invariant is enforced
--       transactionally in promotions.repository.ts (conditionally end the
--       previous active row, then insert) — see the repository's residual
--       concurrent-create race note.
--   PriceQuoteSnapshot — the persisted price of record (resolver output).
--       Phase G checkout REQUIRES a snapshot id and never recomputes at
--       charge time. expiresAt = createdAt + 24h; the cleanup cron sweeps
--       expired rows and releases the redemption slots + counter budget
--       they hold (unconsumed quotes must not permanently burn coupon caps).

-- CreateTable
CREATE TABLE "PromotionCampaign" (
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

-- CreateTable
CREATE TABLE "Coupon" (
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

-- CreateTable
CREATE TABLE "CouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "orderId" TEXT,
    "redeemedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CouponRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShopContract" (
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

-- CreateTable
CREATE TABLE "PriceQuoteSnapshot" (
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

-- CreateIndex
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

CREATE INDEX "PromotionCampaign_status_type_priority_idx" ON "PromotionCampaign"("status", "type", "priority");

CREATE INDEX "PromotionCampaign_regionCode_idx" ON "PromotionCampaign"("regionCode");

CREATE INDEX "Coupon_status_validUntil_idx" ON "Coupon"("status", "validUntil");

CREATE INDEX "Coupon_campaignId_idx" ON "Coupon"("campaignId");

-- The hard per-shop floor + race guard (see header).
CREATE UNIQUE INDEX "CouponRedemption_couponId_shopId_key" ON "CouponRedemption"("couponId", "shopId");

CREATE INDEX "CouponRedemption_couponId_redeemedAt_idx" ON "CouponRedemption"("couponId", "redeemedAt");

CREATE INDEX "ShopContract_shopId_status_idx" ON "ShopContract"("shopId", "status");

CREATE INDEX "ShopContract_planKey_status_idx" ON "ShopContract"("planKey", "status");

CREATE INDEX "PriceQuoteSnapshot_shopId_createdAt_idx" ON "PriceQuoteSnapshot"("shopId", "createdAt");

CREATE INDEX "PriceQuoteSnapshot_expiresAt_idx" ON "PriceQuoteSnapshot"("expiresAt");

CREATE INDEX "PriceQuoteSnapshot_couponId_idx" ON "PriceQuoteSnapshot"("couponId");
