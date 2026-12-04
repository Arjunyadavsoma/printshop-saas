import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { asTime } from '@/lib/subscriptions/promotions.repository';
import { normalizeRegionCode } from '@/lib/subscriptions/promotions-schemas';

/**
 * GET /api/v1/shops/me/subscription/offers (Phase F.3 — the shopkeeper's
 * read-only "what deals exist" surface, withAuth owner+staff).
 *
 * Returns ONLY server-computed eligibility — the client never computes a
 * discount or a price:
 *   - automaticCampaigns: active auto_discount campaigns that apply to THIS
 *     shop right now (window + region + new-subscriber rule evaluated
 *     server-side; discount values included so the UI can SHOW them — the
 *     authoritative number still comes only from the quote endpoint);
 *   - couponOffers: active, window-valid coupons visible as offers, with
 *     the discount but NEVER the code (codes are entered by the shopkeeper
 *     from marketing material — this surface must not enumerate them);
 *   - contract: the shop's active custom-price contract, when one exists.
 *
 * Gated on SUBSCRIPTIONS_ENABLED like the rest of the catalogue surface.
 */
export const GET = withAuth(async (_req, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  const shop = await repos.shops.findById(principal.shopId!);
  if (!shop) {
    return ok({ automaticCampaigns: [], couponOffers: [], contract: null });
  }

  const now = new Date();
  const nowMs = now.getTime();
  const regionCode = shop.state?.trim() ? normalizeRegionCode(shop.state) : null;
  // Same prior-subscription derivation as the quote route (Phase-G seam).
  const hasPriorSubscription =
    (shop.subscriptionTier ?? 'free') !== 'free' ||
    (shop.subscriptionExpiresAt != null && shop.subscriptionExpiresAt.getTime() > nowMs);

  // Auto campaigns: region + window + new-subscriber + cap filtered HERE.
  const autoCampaigns = (await repos.promotions.listActiveAutoCampaigns(now))
    .filter((c) => {
      if (c.regionCode != null && c.regionCode !== '' && c.regionCode !== regionCode) {
        return false;
      }
      if (c.appliesToNewSubscribersOnly && hasPriorSubscription) return false;
      if (c.maxRedemptions !== null && c.redemptionsCount >= c.maxRedemptions) {
        return false;
      }
      return true;
    })
    .map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      discountType: c.discountType,
      discountValue: c.discountValue,
      endsAt: c.endsAt,
      appliesToNewSubscribersOnly: c.appliesToNewSubscribersOnly,
    }));

  // Coupon offers: marketing presence without codes. Region + window
  // filtered server-side; plan/period eligibility is enforced at QUOTE time
  // (it depends on the quoted plan/period).
  const couponOffers = (await repos.promotions.listVisibleCoupons(now))
    .filter((c) => {
      if (c.regionCode != null && c.regionCode !== '' && c.regionCode !== regionCode) {
        return false;
      }
      return true;
    })
    .map((c) => ({
      id: c.id,
      description: c.description,
      discountType: c.discountType,
      discountValue: c.discountValue,
      // NO code field — codes are never enumerated to clients.
      requiresCode: true,
      validUntil: c.validUntil,
      minAmountPaise: c.minAmountPaise,
    }));

  // The shop's active contract (any plan/period — the UI shows what exists;
  // the resolver matches plan+period at quote time).
  const contracts = await repos.promotions.listContracts();
  const contract = contracts.find(
    (c) =>
      c.shopId === shop.id &&
      c.status === 'active' &&
      (asTime(c.startsAt) ?? 0) <= nowMs &&
      (asTime(c.endsAt) === null || asTime(c.endsAt)! >= nowMs),
  );

  return ok({
    automaticCampaigns: autoCampaigns,
    couponOffers,
    contract: contract
      ? {
          id: contract.id,
          planKey: contract.planKey,
          billingPeriod: contract.billingPeriod,
          customPricePaise: contract.customPricePaise,
          currency: contract.currency,
          startsAt: contract.startsAt,
          endsAt: contract.endsAt,
        }
      : null,
  });
}, ['owner', 'staff']);
