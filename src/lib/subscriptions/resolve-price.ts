import { repos } from '@/lib/repositories';
import { AppError } from '@platform/core/errors';
import type { PlanPriceRow } from './catalogue.repository';
import type {
  CampaignRow,
  CouponRow,
  PriceQuoteSnapshotRow,
  ShopContractRow,
} from './promotions.repository';
import { asTime } from './promotions.repository';
import { normalizeCouponCode, normalizeRegionCode } from './promotions-schemas';
import type { BillingPeriod } from './plan-schemas';

/**
 * The deterministic price resolver (Phase F.2) — Deliverable 5 §5, the
 * load-bearing pricing algorithm of the platform. Everything it returns is
 * INTEGER PAISE (percent math rounds DOWN with Math.floor; final prices
 * floor at 0) and every decision is recorded as a human-readable breakdown
 * line so a persisted snapshot is a complete, auditable trace.
 *
 * ── PRECEDENCE CONTRACT (v1: NON-STACKING — exactly ONE discount) ───────
 *
 *   a. ACTIVE ShopContract (shop + planKey + billingPeriod, window-valid)
 *        → customPricePaise is FINAL. Coupons and campaigns NEVER combine
 *          with a contract price: a negotiated contract already encodes the
 *          shop's commercial relationship, so stacking a marketing discount
 *          on top would double-discount. A supplied coupon is still
 *          VALIDATED (the shopkeeper gets feedback for a bad code) but is
 *          never applied.
 *   b. Highest-precedence ACTIVE auto_discount campaign matching the region
 *        + window + new-subscriber rule → its percent/flat discount applies
 *        to the list price. (Priority: LOWER number wins; ties break by
 *        createdAt asc — deterministic.)
 *   c. Valid coupon (status, window, region, plan/period eligibility,
 *      minAmount, campaign caps, per-shop limit, redemption caps — see
 *      validateCoupon) → its discount applies.
 *
 * First match wins; the losers are recorded in the breakdown, never summed.
 * A contract priced ABOVE list records a NEGATIVE discountPaise (an honest
 * record of a premium contract) — the invariant `finalPaise = listPaise -
 * discountPaise` holds in every case.
 *
 * ── DETERMINISM ─────────────────────────────────────────────────────────
 * Identical inputs (DB state + now) ⇒ identical outputs. `now` is injectable
 * so tests pin it; production passes nothing (Date.now at resolution). The
 * resolver performs NO writes — side effects live in persistPriceSnapshot
 * (the quote API calls resolve → persist; Phase G checkout consumes the
 * persisted snapshot and NEVER recomputes at charge time).
 *
 * ── REGION SEMANTICS (v1) ───────────────────────────────────────────────
 * regionCode is derived from the shop's VERIFIED address (state, uppercased
 * — e.g. 'KARNATAKA'; admins seed PlanPrice/Coupon/campaign regionCode with
 * the same convention). Client-submitted location is never a billing input.
 * Null regionCode on a price/coupon/campaign = all regions. Price lookup
 * prefers an exact region match and falls back to the null-region row.
 */

/** The resolver's output — everything a persisted snapshot needs. */
export interface PriceQuote {
  /** Echo of the inputs the snapshot persists (the quote's identity). */
  planKey: string;
  billingPeriod: BillingPeriod;
  /** List price = saleAmountPaise ?? amountPaise of the matched PlanPrice. */
  listPaise: number;
  /** listPaise - finalPaise (signed — negative for premium contracts). */
  discountPaise: number;
  /** The price of record. */
  finalPaise: number;
  /** Exactly one of contract | campaign | coupon | none (non-stacking). */
  applied: 'contract' | 'campaign' | 'coupon' | 'none';
  couponId?: string;
  campaignId?: string;
  contractId?: string;
  /** Human-readable explanation lines (persisted verbatim). */
  breakdown: string[];
  /** The published version the quote resolved against (grandfathering pin). */
  planVersionId: string;
  currency: string;
  /** The region code used for matching (null when the shop has no state). */
  regionCode: string | null;
}

export interface ResolvePriceInput {
  shopId: string;
  planKey: string;
  billingPeriod: BillingPeriod;
  /** Raw (un-normalized) coupon code — normalized here. */
  couponCode?: string | null;
  regionCode?: string | null;
  now?: Date;
  /**
   * Does the shop already have (or had) a subscription? Gates campaigns and
   * coupons configured appliesToNewSubscribersOnly. Phase G owns the real
   * history (ShopSubscription); today the caller derives it server-side
   * (e.g. the quote route reads Shop.subscriptionTier/expiresAt) — the
   * default false matches a fresh shop.
   */
  hasPriorSubscription?: boolean;
}

/** Format paise for breakdown lines (₹ display; math stays integer). */
function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Discount amount for a percent/flat pair (integer paise; percent floors). */
function discountAmount(
  type: string,
  value: number,
  base: number,
): number {
  if (type === 'percent') {
    // Math.floor — round DOWN, never up (a 10% discount on ₹299 is ₹29.90 =
    // 2990 paise; on ₹99.50 it is 995 paise exactly — any fractional paise
    // belongs to the platform, never billed to the shop).
    return Math.floor((base * value) / 100);
  }
  // flat_paise — capped at the base so the final price floors at 0.
  return Math.min(value, base);
}

// ── Price lookup ─────────────────────────────────────────────────────────

/**
 * Resolve the PlanPrice for (version, period, region): exact regionCode
 * match first, then the null-region fallback; active rows inside their
 * effective window only. Throws PRICE_NOT_AVAILABLE when nothing matches
 * (the roadmap's free-plan rule guarantees a default-region monthly row on
 * every published version, so this only fires for exotic period/region
 * combinations).
 *
 * Exported (Phase I.1): the shopkeeper plans route lists the per-period
 * prices a card can offer using the SAME matching rule the resolver will
 * apply at quote time — one source of truth for "which price row wins".
 */
export function pickPrice(
  prices: PlanPriceRow[],
  billingPeriod: string,
  regionCode: string | null,
  now: Date,
): PlanPriceRow {
  const nowMs = now.getTime();
  const inWindow = (p: PlanPriceRow): boolean => {
    const from = asTime(p.effectiveFrom);
    const to = asTime(p.effectiveTo);
    return (from === null || from <= nowMs) && (to === null || to >= nowMs);
  };
  const candidates = prices.filter(
    (p) =>
      p.active &&
      p.billingPeriod === billingPeriod &&
      p.currency === 'INR' &&
      inWindow(p),
  );
  const regional =
    regionCode !== null
      ? candidates.find((p) => (p.regionCode ?? '').toUpperCase() === regionCode)
      : undefined;
  const fallback = candidates.find((p) => p.regionCode === null);
  const chosen = regional ?? fallback;
  if (!chosen) {
    throw new AppError(
      `No active price for billing period '${billingPeriod}'${regionCode ? ` in region '${regionCode}'` : ''} on this plan version.`,
      'PRICE_NOT_AVAILABLE',
      404,
    );
  }
  return chosen;
}

// ── Campaign / coupon candidate evaluation ───────────────────────────────

interface CampaignEligibility {
  ok: boolean;
  reason?: string;
}

function campaignEligible(
  campaign: CampaignRow,
  input: ResolvePriceInput,
  nowMs: number,
): CampaignEligibility {
  const startsAt = asTime(campaign.startsAt);
  const endsAt = asTime(campaign.endsAt);
  if (startsAt !== null && startsAt > nowMs) return { ok: false, reason: 'campaign has not started' };
  if (endsAt !== null && endsAt < nowMs) return { ok: false, reason: 'campaign window ended' };
  if (
    campaign.regionCode !== null &&
    campaign.regionCode !== '' &&
    (input.regionCode === null || campaign.regionCode !== input.regionCode)
  ) {
    return { ok: false, reason: `campaign is region-scoped to '${campaign.regionCode}'` };
  }
  if (
    campaign.appliesToNewSubscribersOnly &&
    (input.hasPriorSubscription ?? false)
  ) {
    return { ok: false, reason: 'campaign applies to new subscribers only' };
  }
  if (
    campaign.maxRedemptions !== null &&
    campaign.redemptionsCount >= campaign.maxRedemptions
  ) {
    return { ok: false, reason: 'campaign redemption cap reached' };
  }
  return { ok: true };
}

/**
 * Validate a coupon for this quote. ENUMERATION-SAFE split:
 *   - unknown code / paused / outside its validity window → COUPON_INVALID
 *     (indistinguishable — probing codes cannot learn which exist);
 *   - a code the shop legitimately holds but cannot use HERE (plan, period,
 *     region, minimum amount, new-subscriber rule, caps, per-shop limit)
 *     → COUPON_NOT_ELIGIBLE with the specific reason (the holder already
 *     knows the code; the reason is actionable support information).
 */
async function validateCoupon(
  coupon: CouponRow,
  input: ResolvePriceInput,
  listPaise: number,
  nowMs: number,
): Promise<void> {
  // ── Generic bucket: existence + status + window (enumeration-safe). ──
  if (coupon.status !== 'active') {
    throw new AppError('This coupon code is not valid.', 'COUPON_INVALID', 422);
  }
  const validFrom = asTime(coupon.validFrom);
  const validUntil = asTime(coupon.validUntil);
  if (validFrom !== null && validFrom > nowMs) {
    throw new AppError('This coupon code is not valid.', 'COUPON_INVALID', 422);
  }
  if (validUntil !== null && validUntil < nowMs) {
    throw new AppError('This coupon code is not valid.', 'COUPON_INVALID', 422);
  }
  // An owning campaign that is not live invalidates the coupon the same way
  // (still no information leak: the campaign's state is not the prober's).
  if (coupon.campaignId) {
    const campaign = await repos.promotions.findCampaignById(coupon.campaignId);
    if (!campaign || campaign.status !== 'active') {
      throw new AppError('This coupon code is not valid.', 'COUPON_INVALID', 422);
    }
    const cStart = asTime(campaign.startsAt);
    const cEnd = asTime(campaign.endsAt);
    if ((cStart !== null && cStart > nowMs) || (cEnd !== null && cEnd < nowMs)) {
      throw new AppError('This coupon code is not valid.', 'COUPON_INVALID', 422);
    }
    if (
      campaign.maxRedemptions !== null &&
      campaign.redemptionsCount >= campaign.maxRedemptions
    ) {
      throw new AppError(
        'The promotion behind this coupon has reached its redemption limit.',
        'COUPON_LIMIT_REACHED',
        422,
      );
    }
  }

  // ── Holder-specific bucket: eligibility for THIS quote. ──
  const planKeys = repos.promotions.couponPlanKeys(coupon);
  if (planKeys !== null && !planKeys.includes(input.planKey)) {
    throw new AppError(
      `This coupon does not apply to the '${input.planKey}' plan.`,
      'COUPON_NOT_ELIGIBLE',
      422,
    );
  }
  const periods = repos.promotions.couponPeriods(coupon);
  if (periods !== null && !periods.includes(input.billingPeriod)) {
    throw new AppError(
      `This coupon does not apply to the '${input.billingPeriod}' billing period.`,
      'COUPON_NOT_ELIGIBLE',
      422,
    );
  }
  if (
    coupon.regionCode !== null &&
    coupon.regionCode !== '' &&
    (input.regionCode === null || coupon.regionCode !== input.regionCode)
  ) {
    throw new AppError(
      `This coupon is not available in your region.`,
      'COUPON_NOT_ELIGIBLE',
      422,
    );
  }
  if (coupon.minAmountPaise !== null && listPaise < coupon.minAmountPaise) {
    throw new AppError(
      `This coupon requires a minimum of ${rupees(coupon.minAmountPaise)}.`,
      'COUPON_NOT_ELIGIBLE',
      422,
    );
  }
  if (coupon.maxRedemptions !== null && coupon.redemptionsCount >= coupon.maxRedemptions) {
    throw new AppError(
      'This coupon has reached its redemption limit.',
      'COUPON_LIMIT_REACHED',
      422,
    );
  }
  const live = await repos.promotions.countShopRedemptions(coupon.id, input.shopId);
  if (live >= coupon.perShopLimit) {
    throw new AppError(
      `This coupon has already been redeemed by this shop.`,
      'COUPON_NOT_ELIGIBLE',
      422,
    );
  }
}

// ── The resolver ─────────────────────────────────────────────────────────

export async function resolvePrice(input: ResolvePriceInput): Promise<PriceQuote> {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const quoteIdentity = { planKey: input.planKey, billingPeriod: input.billingPeriod };
  const regionCode =
    input.regionCode != null && input.regionCode !== ''
      ? normalizeRegionCode(input.regionCode)
      : null;

  // 1. The plan's latest PUBLISHED version (grandfathering base — Phase G
  //    subscribers pin a specific version; quotes always sell the latest).
  const found = await repos.plans.findLatestPublishedVersionByKey(input.planKey);
  if (!found) {
    throw new AppError(
      `Plan '${input.planKey}' does not exist or has no published version.`,
      'PLAN_NOT_FOUND',
      404,
    );
  }

  // 2. The price book row for the period + region.
  const prices = await repos.plans.listPrices(found.version.id);
  const price = pickPrice(prices, input.billingPeriod, regionCode, now);

  // 3. List price = sale ?? list (sale ≤ list is enforced at write time).
  const listPaise = price.saleAmountPaise ?? price.amountPaise;
  const breakdown: string[] = [
    `Plan '${found.plan.key}' v${found.version.version} (${input.billingPeriod}) — ${price.regionCode ? `regional price (${price.regionCode})` : 'default-region price'}.`,
  ];
  if (price.saleAmountPaise !== null) {
    breakdown.push(
      `Sale price applied: list ${rupees(price.amountPaise)} → sale ${rupees(price.saleAmountPaise)}.`,
    );
  }

  // Coupon validation happens UP FRONT (whenever a code was supplied) so a
  // bad code gives feedback even when a contract/campaign outranks it.
  let coupon: CouponRow | null = null;
  if (input.couponCode) {
    const code = normalizeCouponCode(input.couponCode);
    const row = await repos.promotions.findCouponByCode(code);
    if (!row) {
      // Same error as expired/paused — enumeration-safe.
      throw new AppError('This coupon code is not valid.', 'COUPON_INVALID', 422);
    }
    await validateCoupon(row, input, listPaise, nowMs);
    coupon = row;
  }

  // (a) Contract — precedence tier 1; FINAL price, nothing combines.
  const contract: ShopContractRow | null = await repos.promotions.findActiveContract(
    input.shopId,
    input.planKey,
    input.billingPeriod,
    now,
  );
  if (contract) {
    const finalPaise = contract.customPricePaise;
    const discountPaise = listPaise - finalPaise;
    breakdown.push(
      `Active shop contract applied: ${rupees(finalPaise)} (custom negotiated price).`,
    );
    breakdown.push(
      discountPaise >= 0
        ? `Contract discount versus list: ${rupees(discountPaise)}.`
        : `Contract is priced ${rupees(-discountPaise)} ABOVE the list price (premium contract — recorded honestly).`,
    );
    if (coupon) {
      breakdown.push(
        `Coupon ${coupon.code} is valid but NOT applied — contract prices never combine with coupons or campaigns (non-stacking precedence).`,
      );
    }
    return {
      ...quoteIdentity,
      listPaise,
      discountPaise,
      finalPaise,
      applied: 'contract',
      contractId: contract.id,
      couponId: undefined,
      campaignId: undefined,
      breakdown,
      planVersionId: found.version.id,
      currency: price.currency,
      regionCode,
    };
  }

  // (b) Auto campaign — precedence tier 2 (lowest priority number wins;
  // ties break by createdAt asc — the list query is priority-asc and the
  // repo's ordering is deterministic).
  const campaigns = await repos.promotions.listActiveAutoCampaigns(now);
  const matching = campaigns
    .map((c) => ({ c, e: campaignEligible(c, input, nowMs) }))
    .filter((x) => x.e.ok)
    .sort((x, y) =>
      x.c.priority !== y.c.priority
        ? x.c.priority - y.c.priority
        : asTime(x.c.createdAt)! - asTime(y.c.createdAt)!,
    );
  const bestCampaign = matching[0]?.c ?? null;

  if (bestCampaign && bestCampaign.discountType && bestCampaign.discountValue != null) {
    const discount = discountAmount(
      bestCampaign.discountType,
      bestCampaign.discountValue,
      listPaise,
    );
    const finalPaise = Math.max(0, listPaise - discount);
    breakdown.push(
      `Automatic campaign '${bestCampaign.name}' applied (priority ${bestCampaign.priority}): ${
        bestCampaign.discountType === 'percent'
          ? `${bestCampaign.discountValue}% off`
          : `${rupees(bestCampaign.discountValue)} off`
      } → ${rupees(discount)} discount.`,
    );
    if (matching.length > 1) {
      breakdown.push(
        `Non-stacking: ${matching.length - 1} other eligible campaign(s) skipped (one discount per quote).`,
      );
    }
    if (coupon) {
      breakdown.push(
        `Coupon ${coupon.code} is valid but NOT applied — the automatic campaign outranks coupons (non-stacking precedence).`,
      );
    }
    return {
      ...quoteIdentity,
      listPaise,
      discountPaise: listPaise - finalPaise,
      finalPaise,
      applied: 'campaign',
      campaignId: bestCampaign.id,
      couponId: undefined,
      contractId: undefined,
      breakdown,
      planVersionId: found.version.id,
      currency: price.currency,
      regionCode,
    };
  }

  // (c) Coupon — precedence tier 3.
  if (coupon) {
    const discount = discountAmount(coupon.discountType, coupon.discountValue, listPaise);
    const finalPaise = Math.max(0, listPaise - discount);
    breakdown.push(
      `Coupon ${coupon.code} applied: ${
        coupon.discountType === 'percent'
          ? `${coupon.discountValue}% off`
          : `${rupees(coupon.discountValue)} off`
      } → ${rupees(discount)} discount.`,
    );
    return {
      ...quoteIdentity,
      listPaise,
      discountPaise: listPaise - finalPaise,
      finalPaise,
      applied: 'coupon',
      couponId: coupon.id,
      campaignId: coupon.campaignId ?? undefined,
      contractId: undefined,
      breakdown,
      planVersionId: found.version.id,
      currency: price.currency,
      regionCode,
    };
  }

  // (none) Full list price.
  breakdown.push('No discount applied — full list price.');
  return {
    ...quoteIdentity,
    listPaise,
    discountPaise: 0,
    finalPaise: listPaise,
    applied: 'none',
    couponId: undefined,
    campaignId: undefined,
    contractId: undefined,
    breakdown,
    planVersionId: found.version.id,
    currency: price.currency,
    regionCode,
  };
}

// ── Snapshot persistence ─────────────────────────────────────────────────

/**
 * Persist a resolved quote as the immutable PRICE OF RECORD
 * (PriceQuoteSnapshot, 24h TTL). When the quote applied a coupon this ALSO
 * performs the redemption (counter bumps under conditional-update caps +
 * the per-shop redemption row) — see promotions.repository.ts for the
 * transaction ordering and the race analysis. Phase G checkout REQUIRES the
 * returned snapshot id and never recomputes the price at charge time.
 */
export async function persistPriceSnapshot(
  shopId: string,
  quote: PriceQuote,
  opts?: { now?: Date; ttlMs?: number },
): Promise<PriceQuoteSnapshotRow> {
  return repos.promotions.persistQuoteSnapshot({
    shopId,
    planKey: quote.planKey,
    billingPeriod: quote.billingPeriod,
    planVersionId: quote.planVersionId,
    currency: quote.currency,
    regionCode: quote.regionCode,
    listPaise: quote.listPaise,
    discountPaise: quote.discountPaise,
    finalPaise: quote.finalPaise,
    applied: quote.applied,
    couponId: quote.couponId ?? null,
    campaignId: quote.campaignId ?? null,
    contractId: quote.contractId ?? null,
    breakdown: quote.breakdown,
    now: opts?.now,
    ttlMs: opts?.ttlMs,
  });
}
