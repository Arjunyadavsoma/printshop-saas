import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toJobDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

const TABS: Record<string, string[]> = {
  all: ['queued', 'dispatched', 'printing', 'printed', 'failed', 'outcome_unknown', 'cancelled'],
  waiting: ['queued'],
  processing: ['dispatched', 'printing'],
  completed: ['printed'],
  failed: ['failed'],
  unknown: ['outcome_unknown'],
};

/**
 * GET /api/console/queue?tab=
 * Print queue grouped by lifecycle tab. Tab counts are returned together
 * so chips stay accurate without extra requests.
 */
export const GET = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const url = new URL(req.url);
    const tab = url.searchParams.get('tab') ?? 'all';
    const statuses = TABS[tab] ?? TABS.all;

    const [jobs, agents] = await Promise.all([
      db.printJob.findMany({
        where: { shopId: shop.id, status: { in: statuses } },
        orderBy: [{ priority: 'desc' }, { queuedAt: 'desc' }],
        take: 200,
        include: { file: { include: { order: true } }, printer: true },
      }),
      db.printAgent.findMany({ where: { shopId: shop.id } }),
    ]);

    const grouped = await db.printJob.groupBy({
      by: ['status'],
      where: { shopId: shop.id },
      _count: { id: true },
    });
    const countOf = (list: string[]) =>
      grouped.filter((g) => list.includes(g.status)).reduce((s, g) => s + g._count.id, 0);

    const agentById = new Map(agents.map((a) => [a.id, a]));

    return ok({
      jobs: jobs.map((j) =>
        toJobDTO(j, {
          orderId: j.file.orderId,
          orderNumber: j.file.order.orderNumber,
          customerName: j.file.order.customerName,
          filename: j.file.originalFilename,
          printerName: j.printer?.displayName ?? null,
          deviceName: j.agentId ? agentById.get(j.agentId)?.name ?? null : null,
          pageCount: j.file.pageCount,
        }),
      ),
      counts: {
        all: countOf(TABS.all),
        waiting: countOf(TABS.waiting),
        processing: countOf(TABS.processing),
        completed: countOf(TABS.completed),
        failed: countOf(TABS.failed),
        unknown: countOf(TABS.unknown),
      },
    });
  });
});
