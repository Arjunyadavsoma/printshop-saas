import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { FEATURE_REGISTRY, parseEntitlements, totalQuotas } from '@/lib/subscriptions/features';
import { BILLING_PERIODS } from '@/lib/subscriptions/plan-schemas';
import { pickPrice } from '@/lib/subscriptions/resolve-price';
import { subscriptionPaymentProviders } from '@/lib/subscriptions/billing/provider';

/**
 * GET /api/v1/shops/me/subscription/plans (Phase I.1) — the shopkeeper's
 * PUBLIC plan list: what /shop/billing renders as the "Available plans"
 * cards. withAuth owner+staff (read-only view of the shop's own commercial
 * surface — the same audience as /offers and /invoices; QUOTING and
 * CHECKOUT stay owner-only).
 *
 * Deliberately NOT the admin route: /api/v1/admin/plans is permission-
 * gated and returns the full version history + working prices + cohort
 * counts (admin-editor data). Shopkeepers must never call it. This route
 * returns ONLY what a buyer needs to choose a plan:
 *
 *   - PUBLISHED plans (draft/archived plans are not sellable), ordered by
 *     sortOrder;
 *   - each plan's LATEST PUBLISHED version (the terms a new checkout
 *     buys — Phase-E immutability means this is a stable snapshot);
 *   - the ACTIVE price per billing period, region-aware: the same
 *     pickPrice rule the quote resolver applies (exact regionCode match
 *     from the shop's verified state → null-region fallback, active rows
 *     inside their effective window only), so a card never advertises a
 *     price the quote endpoint would not honor;
 *   - entitlements parsed for display: the boolean feature KEYS from the
 *     stored blob plus their registry LABELS (src/lib/subscriptions/
 *     features.ts is the closed registry — the client never hard-codes
 *     feature names);
 *   - isCurrent on the plan the shop is actually on today.
 *
 * Money is INTEGER PAISE, pass-through (formatINRFromPaise happens
 * client-side for display only). No price is ever computed here — the
 * authoritative payable number comes exclusively from the quote endpoint
 * (discounts, campaigns, contracts are resolved there).
 *
 * Also surfaces checkoutProviderAvailability so the billing page can
 * render honest provider choices: Razorpay only when platform credentials
 * are configured, the simulator only outside production, prepaid always
 * (the no-mandate fallback). Display-only — the checkout route
 * re-verifies server-side.
 *
 * Gated on SUBSCRIPTIONS_ENABLED (503 SUBSCRIPTIONS_DISABLED when false —
 * the Phase-E rollback switch).
 */
export const GET = withAuth(async (_req, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  const shopId = principal.shopId!;
  const shop = await repos.shops.findById(shopId);
  if (!shop) {
    throw new AppError('Shop not found for this account.', 'NOT_FOUND', 404);
  }

  // Region: the shop's VERIFIED state, uppercased — the exact derivation
  // the quote + offers routes use (never a client-submitted location).
  const regionCode = shop.state?.trim() ? shop.state.trim().toUpperCase() : null;

  // The plan the shop is on TODAY: the occupying ShopSubscription's plan
  // when Phase-G billing owns the lifecycle, else the legacy tier column
  // (the Phase-E installed-base mapping). Falls back to 'free'.
  let currentPlanKey = shop.subscriptionTier?.trim() || 'free';
  try {
    const occupying = await repos.subscriptions.findOccupying(shopId);
    if (occupying) currentPlanKey = occupying.planKey;
  } catch {
    // billing tables absent (pre-migration DB) — the legacy tier stands
  }

  const now = new Date();
  const plans = await repos.plans.listPlans(); // sortOrder-ordered

  /** One sellable price row (integer paise pass-through). */
  interface PlanPricePayload {
    billingPeriod: (typeof BILLING_PERIODS)[number];
    currency: string;
    amountPaise: number;
    saleAmountPaise: number | null;
    regionCode: string | null;
  }

  const planPayloads: {
    id: string;
    key: string;
    name: string;
    description: string | null;
    sortOrder: number;
    isCurrent: boolean;
    version: { id: string; version: number; publishedAt: Date | null };
    entitlements: {
      features: string[];
      featureLabels: string[];
      quotas: ReturnType<typeof totalQuotas>;
    };
    prices: PlanPricePayload[];
  }[] = [];
  for (const plan of plans) {
    // Only PUBLISHED plans are sellable (draft = not yet commercial,
    // archived = new sales stopped; archived plans still RESOLVE for
    // grandfathered shops but never appear in the buy list).
    if (plan.status !== 'published') continue;

    const latestVersion = await repos.plans.findLatestPublishedVersion(plan.id);
    if (!latestVersion) continue; // published plan without a published version — nothing sellable yet

    const allPrices = await repos.plans.listPrices(latestVersion.id);

    // One price per billing period, picked with the resolver's own rule
    // (region match → default-region fallback). A period with no active
    // price is simply not offered — never a guessed number.
    const prices: PlanPricePayload[] = [];
    for (const period of BILLING_PERIODS) {
      try {
        const p = pickPrice(allPrices, period, regionCode, now);
        prices.push({
          billingPeriod: period,
          currency: p.currency,
          // Integer paise pass-through. The DISPLAY price (what a card
          // shows before the resolver applies discounts) is the sale
          // price when one is set — the same "list = sale ?? amount"
          // convention resolvePrice uses.
          amountPaise: p.amountPaise,
          saleAmountPaise: p.saleAmountPaise,
          regionCode: p.regionCode,
        });
      } catch {
        // PRICE_NOT_AVAILABLE — this period is not sold for this plan.
      }
    }

    const set = parseEntitlements(latestVersion.entitlementsJson);
    // Registry labels for the granted boolean keys (defensive: a stored
    // key removed from the registry is dropped by parseEntitlements, so
    // labelFor can never miss for a granted key).
    const labelFor = (key: string): string =>
      FEATURE_REGISTRY.find((f) => f.key === key)?.label ?? key;
    const featureLabels = set.features.map(labelFor);

    planPayloads.push({
      id: plan.id,
      key: plan.key,
      name: latestVersion.name, // the published version's name — the commercial snapshot
      description: latestVersion.description ?? plan.description,
      sortOrder: plan.sortOrder,
      isCurrent: plan.key === currentPlanKey,
      version: {
        id: latestVersion.id,
        version: latestVersion.version,
        publishedAt: latestVersion.publishedAt,
      },
      // Entitlements parsed for display — the closed registry's labels,
      // never raw keys the client has to translate.
      entitlements: {
        features: set.features,
        featureLabels,
        quotas: totalQuotas(set.quotas),
      },
      prices, // active, region-matched, per billing period
    });
  }

  return ok({
    plans: planPayloads,
    total: planPayloads.length,
    regionCode,
    currentPlanKey,
    // Display-only provider availability (the checkout route re-verifies).
    checkoutProviders: {
      razorpay: subscriptionPaymentProviders.get('razorpay').isConfigured(),
      prepaid: true, // always available — the no-mandate fallback
      simulator: process.env.NODE_ENV !== 'production',
    },
  });
}, ['owner', 'staff']);
