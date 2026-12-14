import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { NotFoundError } from '@platform/core/errors';

/**
 * GET /api/v1/shops/me/orders/counts — Sprint 4 (plan §5.9): live badge
 * counts from a COUNT endpoint, NOT from fetching up-to-200 order rows.
 *
 * The portal shell's Orders/Payments tab badges previously pulled
 * `?limit=200` order rows on every navigation and counted client-side —
 * heavy (payload + client work), capped (a busy shop's counts silently
 * stopped at the newest 200). This endpoint runs two cheap COUNT queries
 * instead:
 *
 *   - awaitingPayment: orders waiting on payment action (Payments badge)
 *   - pendingAction: awaiting_payment + paid (verify payment / print next)
 *
 * Owner-scoped via withAuth (same shop resolution as the orders list).
 */
export const GET = withAuth(
  async (_req, _ctx, principal) => {
    try {
      const shop = await repos.shops.getByOwner(principal.userId);
      if (!shop) throw new NotFoundError('Shop not found');

      const [awaitingPayment, paid] = await Promise.all([
        repos.orders.countByShop(shop.id, 'awaiting_payment'),
        repos.orders.countByShop(shop.id, 'paid'),
      ]);

      return ok({
        awaitingPayment,
        /** awaiting_payment + paid — the two statuses that need the
         * shopkeeper's attention (verify payment / start printing). */
        pendingAction: awaitingPayment + paid,
        computedAt: new Date().toISOString(),
      });
    } catch (cause) {
      return fail(toAppError(cause));
    }
  },
  ['owner'],
);
