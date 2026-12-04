import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { serializeSubscription } from '@/lib/subscriptions/billing/lifecycle';
import { subAsTime } from '@/lib/subscriptions/billing/subscription.repository';

/**
 * GET /api/v1/admin/subscriptions (Phase G.7) — the admin subscriber
 * surface (permission `subscriptions.read`): every ShopSubscription with
 * the SHOP NAME resolved (batched — no N+1), plan, status, period end,
 * provider, amount and payment counts. Read-only; the only action on this
 * surface is confirm-payment (separate route, billing.write + step-up).
 */
export const GET = withAdminPermission('subscriptions.read', async () => {
  await assertSubscriptionsCatalogueEnabled();

  const subscriptions = await repos.subscriptions.listAll();

  // Batch-resolve shop names (one pass, same pattern as the contracts
  // route).
  const shopIds = Array.from(new Set(subscriptions.map((s) => s.shopId)));
  const shops = await Promise.all(shopIds.map((id) => repos.shops.findById(id)));
  const shopById = new Map(
    shops
      .filter((s): s is NonNullable<typeof s> => s !== null)
      .map((s) => [s.id, { id: s.id, name: s.name, slug: s.slug }]),
  );

  const rows = await Promise.all(
    subscriptions.map(async (sub) => {
      const payments = await repos.subscriptions.countPaymentsBySubscription(sub.id);
      return {
        ...serializeSubscription(sub, payments),
        shop: shopById.get(sub.shopId) ?? null,
        currentPeriodEndMs: subAsTime(sub.currentPeriodEnd),
      };
    }),
  );

  return ok({ subscriptions: rows, total: rows.length });
});
