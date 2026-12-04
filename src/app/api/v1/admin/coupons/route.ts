import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { CreateCouponSchema } from '@/lib/subscriptions/promotions-schemas';
import { serializeCoupon } from '@/lib/subscriptions/promotions-serialize';

/**
 * Admin coupons (Phase F.4).
 *
 * GET  (permission `coupons.read`): every coupon with parsed eligibility
 * fields + redemption stats. Campaign names are attached for the table.
 *
 * POST (permission `coupons.write`): create a coupon. The code is
 * normalized to UPPERCASE here and uniqueness is surfaced as a clean 409
 * (the DB unique is the race backstop). When campaignId is set the campaign
 * must exist and be type=coupon_campaign (repo-enforced).
 *
 * Both routes are gated on SUBSCRIPTIONS_ENABLED (the Phase-E rollback
 * switch — promotions ride the same flag: disabling the catalogue disables
 * the whole commercial surface, and pausing a coupon/campaign is the
 * promotion-level kill switch on top).
 */

export const GET = withAdminPermission('coupons.read', async () => {
  await assertSubscriptionsCatalogueEnabled();

  const [coupons, campaigns] = await Promise.all([
    repos.promotions.listCoupons(),
    repos.promotions.listCampaigns(),
  ]);
  const campaignNames = new Map(campaigns.map((c) => [c.id, c.name]));

  return ok({
    coupons: coupons.map((c) => ({
      ...serializeCoupon(c),
      campaignName: c.campaignId ? campaignNames.get(c.campaignId) ?? null : null,
    })),
    total: coupons.length,
  });
});

export const POST = withAdminPermission('coupons.write', async (req: NextRequest, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "code", "discountType", "discountValue", … }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = CreateCouponSchema.parse(raw);

  // Clean 409 on code collision (the DB unique is the race backstop).
  const existing = await repos.promotions.findCouponByCode(body.code);
  if (existing) {
    throw new AppError(
      `A coupon with code '${body.code}' already exists.`,
      'COUPON_CODE_CONFLICT',
      409,
    );
  }

  const coupon = await repos.promotions.createCoupon({
    code: body.code,
    description: body.description ?? null,
    campaignId: body.campaignId ?? null,
    discountType: body.discountType,
    discountValue: body.discountValue,
    maxRedemptions: body.maxRedemptions ?? null,
    perShopLimit: body.perShopLimit,
    appliesToPlanKeys: body.appliesToPlanKeys ?? null,
    appliesToPeriods: body.appliesToPeriods ?? null,
    regionCode: body.regionCode ?? null,
    validFrom: body.validFrom ?? null,
    validUntil: body.validUntil ?? null,
    minAmountPaise: body.minAmountPaise ?? null,
    status: body.status ?? 'active',
  });

  await repos.audit.log({
    shopId: null,
    userId: principal.userId,
    action: 'admin.coupons.create',
    entityType: 'coupon',
    entityId: coupon.id,
    metadata: {
      code: coupon.code,
      before: null,
      after: serializeCoupon(coupon),
    },
    ip: req.headers.get('x-forwarded-for') ?? null,
  });

  return created({ coupon: serializeCoupon(coupon) });
});
