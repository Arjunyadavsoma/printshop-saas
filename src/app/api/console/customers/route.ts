import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toCustomerRowDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/customers — directory with real order aggregates. */
export const GET = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const url = new URL(req.url);
    const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();

    const [customers, orders] = await Promise.all([
      db.customer.findMany({ where: { shopId: shop.id, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
      db.order.findMany({
        where: { shopId: shop.id, status: { notIn: ['cancelled'] } },
        orderBy: { createdAt: 'desc' },
        select: { customerName: true, totalAmountPaise: true, createdAt: true },
      }),
    ]);

    // Aggregate by name (orders store free-text customer names).
    const agg = new Map<string, { count: number; spent: number; last: Date }>();
    for (const o of orders) {
      if (!o.customerName) continue;
      const key = o.customerName.toLowerCase();
      const a = agg.get(key) ?? { count: 0, spent: 0, last: o.createdAt };
      a.count += 1;
      a.spent += o.totalAmountPaise;
      if (o.createdAt > a.last) a.last = o.createdAt;
      agg.set(key, a);
    }

    let rows = customers.map((c) => {
      const a = agg.get(c.name.toLowerCase());
      return toCustomerRowDTO(c, a?.count ?? 0, a?.spent ?? 0, a?.last ?? null);
    });
    if (search) {
      rows = rows.filter((r) =>
        r.name.toLowerCase().includes(search) ||
        (r.phone ?? '').toLowerCase().includes(search) ||
        (r.email ?? '').toLowerCase().includes(search),
      );
    }
    rows.sort((a, b) => (b.lastOrderAt ?? '').localeCompare(a.lastOrderAt ?? ''));

    return ok({
      customers: rows,
      totals: {
        customers: rows.length,
        active: rows.filter((r) => r.ordersCount > 0).length,
        lifetimeRevenuePaise: rows.reduce((s, r) => s + r.totalSpentPaise, 0),
      },
    });
  });
});
