import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import {
  startOfTodayIST,
  toDeviceDTO, toPrinterDTO, toOrderRowDTO, toNotificationDTO, toJobDTO,
} from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/console/bootstrap
 * Everything the shell needs for first paint: shop, caller, devices,
 * printers, summary metrics, recent orders, recent notifications and a
 * print-queue preview. All values are computed from live database rows
 * scoped to the AUTHENTICATED caller's shop (withConsoleAuth).
 */
export const GET = withConsoleAuth(async (_req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const todayStart = startOfTodayIST();

    const [agents, printers, orders, notifications] = await Promise.all([
      db.printAgent.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'asc' } }),
      db.printer.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'asc' } }),
      db.order.findMany({
        where: { shopId: shop.id },
        orderBy: { createdAt: 'desc' },
        take: 12,
        include: { files: true },
      }),
      db.notification.findMany({
        where: { shopId: shop.id },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);

    const orderIds = orders.map((o) => o.id);
    const jobs = orderIds.length
      ? await db.printJob.findMany({
          where: { file: { orderId: { in: orderIds } } },
          include: { file: { include: { order: true } }, printer: true },
        })
      : [];

    // Queue preview: active + waiting jobs across the whole shop.
    const queueJobs = await db.printJob.findMany({
      where: { shopId: shop.id, status: { in: ['queued', 'dispatched', 'printing'] } },
      orderBy: [{ priority: 'desc' }, { queuedAt: 'asc' }],
      take: 8,
      include: { file: { include: { order: true } }, printer: true },
    });

    const printerByAgent = new Map<string, number>();
    for (const p of printers) {
      if (p.agentId) printerByAgent.set(p.agentId, (printerByAgent.get(p.agentId) ?? 0) + 1);
    }
    const activeJobAgents = new Map<string, number>();
    for (const j of queueJobs) {
      if (j.agentId) activeJobAgents.set(j.agentId, (activeJobAgents.get(j.agentId) ?? 0) + 1);
    }

    const deviceDTOs = agents.map((a) =>
      toDeviceDTO(a, printerByAgent.get(a.id) ?? 0, activeJobAgents.get(a.id) ?? 0),
    );
    const agentById = new Map(agents.map((a) => [a.id, a]));
    const printerDTOs = printers.map((p) => toPrinterDTO(p, p.agentId ? agentById.get(p.agentId) : null));

    // ── Summary metrics (real aggregates) ──
    const [todayAgg, pendingCount, toPrintCount, jobCounts, unread, caller] = await Promise.all([
      db.order.aggregate({
        where: { shopId: shop.id, placedAt: { gte: todayStart } },
        _count: { id: true },
      }),
      db.order.count({ where: { shopId: shop.id, status: 'awaiting_payment' } }),
      db.order.count({ where: { shopId: shop.id, status: 'paid' } }),
      db.printJob.groupBy({
        by: ['status'],
        where: { shopId: shop.id },
        _count: { id: true },
      }),
      db.notification.count({ where: { shopId: shop.id, readAt: null } }),
      db.user.findUnique({ where: { id: principal.userId } }),
    ]);

    const paidToday = orders.filter((o) => o.paidAt && o.paidAt >= todayStart);
    const revenueToday = paidToday.reduce((sum, o) => sum + o.totalAmountPaise, 0);
    const collectedToday = orders.filter((o) => o.collectedAt && o.collectedAt >= todayStart).length;

    const jobCount = (status: string[]) =>
      jobCounts.filter((g) => status.includes(g.status)).reduce((s, g) => s + g._count.id, 0);

    const jobsByOrder = new Map<string, typeof jobs>();
    for (const j of jobs) {
      const oid = j.file.orderId;
      if (!jobsByOrder.has(oid)) jobsByOrder.set(oid, []);
      jobsByOrder.get(oid)!.push(j);
    }

    const recentOrders = orders.slice(0, 8).map((o) =>
      toOrderRowDTO(o, jobsByOrder.get(o.id) ?? [], o.files),
    );

    const queuePreview = queueJobs.slice(0, 6).map((j) =>
      toJobDTO(j, {
        orderId: j.file.orderId,
        orderNumber: j.file.order.orderNumber,
        customerName: j.file.order.customerName,
        filename: j.file.originalFilename,
        printerName: j.printer?.displayName ?? null,
        deviceName: j.agentId ? agentById.get(j.agentId)?.name ?? null : null,
        pageCount: j.file.pageCount,
      }),
    );

    return ok({
      shop: {
        id: shop.id,
        name: shop.name,
        slug: shop.slug,
        address: shop.address,
        city: shop.city,
        phone: shop.phone,
        upiId: shop.upiId,
        acceptingOrders: shop.acceptingOrders,
        isOpen: shop.isOpen,
        businessHours: shop.businessHours,
        subscriptionTier: shop.subscriptionTier,
      },
      owner: caller
        ? { id: caller.id, name: caller.name, email: caller.email, role: caller.role, lastLoginAt: caller.lastLoginAt?.toISOString() ?? null }
        : null,
      summary: {
        today: {
          orders: todayAgg._count.id,
          revenuePaise: revenueToday,
          completed: collectedToday,
        },
        pending: {
          orders: pendingCount + toPrintCount,
          awaitingPayment: pendingCount,
          toPrint: toPrintCount,
        },
        jobs: {
          pending: jobCount(['queued']),
          held: jobCount(['queued']), // held is a queued subset; UI refines
          active: jobCount(['dispatched', 'printing']),
          failed: jobCount(['failed']),
          unknown: jobCount(['outcome_unknown']),
        },
        devices: {
          online: deviceDTOs.filter((d) => d.isOnline).length,
          offline: deviceDTOs.filter((d) => !d.isOnline).length,
          total: deviceDTOs.length,
        },
        printers: {
          total: printerDTOs.length,
          online: printerDTOs.filter((p) => p.status === 'ONLINE' && p.enabled).length,
          offline: printerDTOs.filter((p) => p.status !== 'ONLINE' && p.enabled).length,
          warnings: printerDTOs.filter((p) => p.statusDetail && p.enabled).length,
          disabled: printerDTOs.filter((p) => !p.enabled).length,
          defaultBw: printerDTOs.find((p) => p.isDefaultBw)?.displayName ?? null,
          defaultColor: printerDTOs.find((p) => p.isDefaultColor)?.displayName ?? null,
        },
        unreadNotifications: unread,
      },
      devices: deviceDTOs,
      printers: printerDTOs,
      recentOrders,
      notifications: notifications.map(toNotificationDTO),
      queuePreview,
    });
  });
});
