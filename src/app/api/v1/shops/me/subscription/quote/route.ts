import { type NextRequest } from 'next/server';
import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { resolvePrice, persistPriceSnapshot } from '@/lib/subscriptions/resolve-price';
import { QuoteQuerySchema } from '@/lib/subscriptions/promotions-schemas';

/**
 * GET /api/v1/shops/me/subscription/quote?plan=&period=&coupon=
 * (Phase F.3 — shopkeeper price quote, withAuth owner.)
 *
 * The ONLY price surface the shopkeeper ever sees: runs the deterministic
 * resolver (contract > auto-campaign > coupon, non-stacking, integer paise),
 * PERSISTS the result as a PriceQuoteSnapshot (the price of record — Phase G
 * checkout requires the snapshot id and never recomputes at charge time),
 * and returns the full breakdown.
 *
 * Eligibility is computed ENTIRELY server-side: the region comes from the
 * shop's verified address (state, uppercased — never client-submitted
 * location), and hasPriorSubscription is derived from the shop's current
 * subscription columns (Phase G replaces this with real subscription
 * history). Invalid coupon codes return the SAME error as expired/paused
 * ones (enumeration-safe).
 *
 * Why persist on GET: a quote CONSUMES coupon redemption budget (the
 * snapshot-time redemption model — see promotions.repository.ts), so this
 * is a commercial mutation, not a read; owner-only by design (staff see
 * offers via the read-only /offers route).
 *
 * Gated on SUBSCRIPTIONS_ENABLED (503 SUBSCRIPTIONS_DISABLED when false —
 * the Phase-E rollback switch; entitlement resolution itself is unaffected).
 */
export const GET = withAuth(async (req: NextRequest, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  const url = req.nextUrl;
  const parsed = QuoteQuerySchema.safeParse({
    plan: url.searchParams.get('plan') ?? undefined,
    period: url.searchParams.get('period') ?? undefined,
    coupon: url.searchParams.get('coupon') ?? undefined,
  });
  if (!parsed.success) {
    throw new AppError(
      'Query must be ?plan=<plan-key>&period=<monthly|quarterly|half_yearly|yearly>&coupon=<optional-code>.',
      'VALIDATION_ERROR',
      400,
      { issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) },
    );
  }

  const shop = await repos.shops.findById(principal.shopId!);
  if (!shop) {
    throw new AppError('Shop not found for this account.', 'NOT_FOUND', 404);
  }

  // Region: the shop's VERIFIED state, uppercased (the v1 regionCode
  // convention — seeded PlanPrice/coupon/campaign regionCode follows the
  // same rule). No state on file → null = default-region pricing only.
  const regionCode = shop.state?.trim() ? shop.state.trim().toUpperCase() : null;

  // Prior-subscription derivation (Phase-G seam): a shop on a non-free tier
  // (or with an unexpired subscription column) counts as an existing
  // subscriber for new-subscriber-only promotions. Phase G swaps this for
  // real ShopSubscription history.
  const hasPriorSubscription =
    (shop.subscriptionTier ?? 'free') !== 'free' ||
    (shop.subscriptionExpiresAt != null && shop.subscriptionExpiresAt.getTime() > Date.now());

  const quote = await resolvePrice({
    shopId: shop.id,
    planKey: parsed.data.plan,
    billingPeriod: parsed.data.period,
    couponCode: parsed.data.coupon ?? null,
    regionCode,
    hasPriorSubscription,
  });

  // Persist the price of record — this also performs the coupon redemption
  // (guarded counter bumps + the per-shop slot) when a coupon applied.
  const snapshot = await persistPriceSnapshot(shop.id, quote);

  return ok({
    snapshotId: snapshot.id,
    expiresAt: snapshot.expiresAt,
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
  });
}, ['owner']);
