import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { startOfTodayIST } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

const IST_OFFSET_MS = 5.5 * 3_600_000;
const istDayKey = (d: Date) => {
  const s = new Date(d.getTime() + IST_OFFSET_MS);
  return `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, '0')}-${String(s.getUTCDate()).padStart(2, '0')}`;
};

/** GET /api/console/reports?days=7|14|30 — daily aggregates + breakdowns. */
export const GET = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const url = new URL(req.url);
    const days = Math.min(Math.max(Number(url.searchParams.get('days') ?? 7), 2), 30);
    const since = new Date(startOfTodayIST().getTime() - (days - 1) * 86_400_000);

    const orders = await db.order.findMany({
      where: { shopId: shop.id, createdAt: { gte: since } },
      include: { files: { select: { pageCount: true, copies: true } } },
      orderBy: { createdAt: 'asc' },
    });

    const byDay = new Map<string, { date: string; orders: number; revenuePaise: number; collected: number; pages: number }>();
    for (let i = 0; i < days; i++) {
      const d = new Date(since.getTime() + i * 86_400_000);
      const key = istDayKey(d);
      byDay.set(key, { date: key, orders: 0, revenuePaise: 0, collected: 0, pages: 0 });
    }
    const statusCounts: Record<string, number> = {};
    const methodCounts: Record<string, number> = {};
    const customerSpend = new Map<string, { name: string; orders: number; spentPaise: number }>();

    for (const o of orders) {
      const key = istDayKey(o.createdAt);
      const day = byDay.get(key) ?? { date: key, orders: 0, revenuePaise: 0, collected: 0, pages: 0 };
      day.orders += 1;
      day.pages += o.files.reduce((s, f) => s + (f.pageCount ?? 0) * f.copies, 0);
      if (o.paidAt && o.paidAt >= since) {
        day.revenuePaise += o.totalAmountPaise;
        const provider = o.paymentProvider ?? 'counter';
        methodCounts[provider] = (methodCounts[provider] ?? 0) + 1;
        if (o.customerName) {
          const c = customerSpend.get(o.customerName) ?? { name: o.customerName, orders: 0, spentPaise: 0 };
          c.orders += 1;
          c.spentPaise += o.totalAmountPaise;
          customerSpend.set(o.customerName, c);
        }
      }
      if (o.collectedAt && o.collectedAt >= since) day.collected += 1;
      statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
      byDay.set(key, day);
    }

    const topCustomers = [...customerSpend.values()]
      .sort((a, b) => b.spentPaise - a.spentPaise)
      .slice(0, 5);

    const daysList = [...byDay.values()];
    return ok({
      days: daysList,
      totals: {
        orders: daysList.reduce((s, d) => s + d.orders, 0),
        revenuePaise: daysList.reduce((s, d) => s + d.revenuePaise, 0),
        collected: daysList.reduce((s, d) => s + d.collected, 0),
        pages: daysList.reduce((s, d) => s + d.pages, 0),
      },
      byStatus: statusCounts,
      byPaymentMethod: methodCounts,
      topCustomers,
    });
  });
});
