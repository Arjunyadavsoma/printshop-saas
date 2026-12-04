import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toDeviceDTO, toPrinterDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/devices — devices with printer counts + active workload. */
export const GET = withConsoleAuth(async (_req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const [agents, printers, activeJobs] = await Promise.all([
      db.printAgent.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'asc' } }),
      db.printer.findMany({ where: { shopId: shop.id } }),
      db.printJob.groupBy({
        by: ['agentId'],
        where: { shopId: shop.id, status: { in: ['dispatched', 'printing'] } },
        _count: { id: true },
      }),
    ]);
    const printerCount = new Map<string, number>();
    for (const p of printers) {
      if (p.agentId) printerCount.set(p.agentId, (printerCount.get(p.agentId) ?? 0) + 1);
    }
    const activeByAgent = new Map<string, number>();
    for (const g of activeJobs) {
      if (g.agentId) activeByAgent.set(g.agentId, g._count.id);
    }
    const agentById = new Map(agents.map((a) => [a.id, a]));
    return ok({
      devices: agents.map((a) => toDeviceDTO(a, printerCount.get(a.id) ?? 0, activeByAgent.get(a.id) ?? 0)),
      printers: printers.map((p) => toPrinterDTO(p, p.agentId ? agentById.get(p.agentId) : null)),
    });
  });
});
