import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { getSubscriptionSummary } from '@/lib/subscriptions/summary';
import { getCurrentSubscriptionView } from '@/lib/subscriptions/billing/checkout.service';

/**
 * GET /api/v1/shops/me/subscription (Phase G.3) — the shopkeeper's current
 * subscription status: the Phase-B summary block (server-computed tier /
 * effectiveTier / entitlements — identical on every platform) PLUS the
 * Phase-G billing row (status, period, provider, cancel-at-end, payment
 * counts). Owner+staff (read-only view of the shop's commercial state).
 *
 * Gated on SUBSCRIPTIONS_ENABLED (503 when the catalogue is rolled back).
 */
export const GET = withAuth(async (_req, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  const shopId = principal.shopId!;
  const shop = await repos.shops.findById(shopId);
  if (!shop) {
    throw new AppError('Shop not found for this account.', 'NOT_FOUND', 404);
  }

  const [summary, subscription] = await Promise.all([
    getSubscriptionSummary(shopId),
    getCurrentSubscriptionView(shopId),
  ]);

  return ok({
    summary,
    subscription, // null when the shop never subscribed
  });
}, ['owner', 'staff']);
