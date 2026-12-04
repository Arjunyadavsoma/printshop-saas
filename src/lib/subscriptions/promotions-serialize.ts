import type {
  CampaignRow,
  CouponRow,
  ShopContractRow,
} from './promotions.repository';

/**
 * Admin-API serializers for the Phase-F promotions surface. Paise pass
 * through verbatim (never formatted, never floated); JSON eligibility
 * columns are parsed defensively (corrupt storage surfaces as null = all,
 * never as a 500); Date fields ride as ISO strings.
 */

function parseArrayOrAll(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const items = v.filter((x): x is string => typeof x === 'string');
    return items.length > 0 ? items : null;
  } catch {
    return null;
  }
}

export function serializeCoupon(c: CouponRow) {
  return {
    id: c.id,
    campaignId: c.campaignId,
    code: c.code,
    description: c.description,
    status: c.status,
    discountType: c.discountType,
    discountValue: c.discountValue,
    maxRedemptions: c.maxRedemptions,
    redemptionsCount: c.redemptionsCount,
    perShopLimit: c.perShopLimit,
    appliesToPlanKeys: parseArrayOrAll(c.appliesToPlanKeys),
    appliesToPeriods: parseArrayOrAll(c.appliesToPeriods),
    regionCode: c.regionCode,
    validFrom: c.validFrom,
    validUntil: c.validUntil,
    minAmountPaise: c.minAmountPaise,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function serializeCampaign(c: CampaignRow) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    type: c.type,
    status: c.status,
    priority: c.priority,
    discountType: c.discountType,
    discountValue: c.discountValue,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    regionCode: c.regionCode,
    appliesToNewSubscribersOnly: c.appliesToNewSubscribersOnly,
    maxRedemptions: c.maxRedemptions,
    redemptionsCount: c.redemptionsCount,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function serializeContract(
  c: ShopContractRow,
  shop: { id: string; name: string; slug: string } | null,
) {
  return {
    id: c.id,
    shopId: c.shopId,
    shopName: shop?.name ?? null,
    shopSlug: shop?.slug ?? null,
    planKey: c.planKey,
    billingPeriod: c.billingPeriod,
    customPricePaise: c.customPricePaise,
    currency: c.currency,
    status: c.status,
    startsAt: c.startsAt,
    endsAt: c.endsAt,
    note: c.note,
    createdByUserId: c.createdByUserId,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}
