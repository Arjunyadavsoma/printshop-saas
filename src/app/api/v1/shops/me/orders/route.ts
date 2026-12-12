import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { ORDER_STATUSES, type OrderStatus } from '@platform/core/domain';
import { isOneOf } from '@platform/core/domain';

/** GET /api/v1/shops/me/orders — paginated, filterable list (?status=&limit=&offset=).
 *
 * Each order carries `refundedPaise` — the sum of its SUCCEEDED refunds —
 * so money surfaces can separate collected vs refunded (the refund service
 * deliberately never sets Order.status='refunded'; refunds live on the
 * Refund model). ONE batched refund query for the whole page ({ orderId:
 * { in: [...] } } — supported by both the in-memory and Prisma adapters),
 * not a per-order N+1.
 */
export const GET = withAuth(
  async (req, _ctx, principal) => {
    const shop = await repos.shops.getByOwner(principal.userId);
    const q = req.nextUrl.searchParams;
    const limit = Math.min(Number(q.get('limit') ?? '50'), 200);
    const offset = Number(q.get('offset') ?? '0');
    const statusParam = q.get('status');
    const status = statusParam && isOneOf(statusParam, ORDER_STATUSES) ? (statusParam as OrderStatus) : undefined;

    const [orders, total] = await Promise.all([
      repos.orders.listByShop(shop.id, { status, limit, offset }),
      repos.orders.countByShop(shop.id, status),
    ]);

    // Batched refund totals per order (succeeded refunds only — pending PSP
    // refunds have not returned money yet).
    let refundedByOrder = new Map<string, number>();
    if (orders.length > 0) {
      try {
        const refunds = await getContainer().db.findMany<{
          orderId: string;
          amountPaise: number;
          status: string;
        }>('refund', { orderId: { in: orders.map((o) => o.id) } });
        refundedByOrder = refunds.reduce((acc, r) => {
          if (r.status === 'succeeded') {
            acc.set(r.orderId, (acc.get(r.orderId) ?? 0) + r.amountPaise);
          }
          return acc;
        }, new Map<string, number>());
      } catch {
        // Refund table unavailable (pre-migration) — orders ship with
        // refundedPaise 0 rather than failing the whole list.
      }
    }

    return ok(
      orders.map((o) => ({ ...o, refundedPaise: refundedByOrder.get(o.id) ?? 0 })),
      { pagination: { limit, offset, total } },
    );
  },
  ['owner', 'staff'],
);
