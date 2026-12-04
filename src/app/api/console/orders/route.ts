import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toOrderRowDTO, startOfTodayIST } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/console/orders?status=&payment=&search=&days=
 * Order list for the console. Search matches order number, customer name,
 * phone or pickup code. Status counts returned alongside for filter chips.
 */
export const GET = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const url = new URL(req.url);
    const status = url.searchParams.get('status') ?? 'all';
    const payment = url.searchParams.get('payment') ?? 'all';
    const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
    const days = Math.min(Math.max(Number(url.searchParams.get('days') ?? 30), 1), 90);

    const since = new Date(startOfTodayIST().getTime() - (days - 1) * 86_400_000);
    const orders = await db.order.findMany({
      where: { shopId: shop.id, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      include: { files: true },
    });
    const orderIds = orders.map((o) => o.id);
    const jobs = orderIds.length
      ? await db.printJob.findMany({ where: { file: { orderId: { in: orderIds } } } })
      : [];

    const jobsByOrder = new Map<string, typeof jobs>();
    const fileIdToOrder = new Map<string, string>();
    for (const o of orders) for (const f of o.files) fileIdToOrder.set(f.id, o.id);
    for (const j of jobs) {
      const oid = fileIdToOrder.get(j.fileId);
      if (!oid) continue;
      if (!jobsByOrder.has(oid)) jobsByOrder.set(oid, []);
      jobsByOrder.get(oid)!.push(j);
    }

    let rows = orders.map((o) => toOrderRowDTO(o, jobsByOrder.get(o.id) ?? [], o.files));
    const counts = {
      all: rows.length,
      awaiting_payment: rows.filter((r) => r.status === 'awaiting_payment').length,
      paid: rows.filter((r) => r.status === 'paid').length,
      printing: rows.filter((r) => r.status === 'printing').length,
      ready: rows.filter((r) => r.status === 'ready').length,
      collected: rows.filter((r) => r.status === 'collected').length,
      cancelled: rows.filter((r) => r.status === 'cancelled').length,
      refunded: rows.filter((r) => r.status === 'refunded').length,
    };

    if (status !== 'all') rows = rows.filter((r) => r.status === status);
    if (payment !== 'all') rows = rows.filter((r) => r.paymentStatus === payment);
    if (search) {
      rows = rows.filter((r) =>
        (r.orderNumber ?? '').toLowerCase().includes(search) ||
        (r.customerName ?? '').toLowerCase().includes(search) ||
        (r.customerPhone ?? '').toLowerCase().includes(search) ||
        (r.pickupCode ?? '').toLowerCase().includes(search),
      );
    }

    return ok({ orders: rows, counts });
  });
});
