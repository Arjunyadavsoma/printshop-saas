import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toPrinterDTO, toDeviceDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/printers — full printer inventory with owning devices. */
export const GET = withConsoleAuth(async (_req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const [printers, agents] = await Promise.all([
      db.printer.findMany({ where: { shopId: shop.id }, orderBy: [{ agentId: 'asc' }, { displayName: 'asc' }] }),
      db.printAgent.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'asc' } }),
    ]);
    const agentById = new Map(agents.map((a) => [a.id, a]));
    const printerCount = new Map<string, number>();
    for (const p of printers) {
      if (p.agentId) printerCount.set(p.agentId, (printerCount.get(p.agentId) ?? 0) + 1);
    }
    return ok({
      printers: printers.map((p) => toPrinterDTO(p, p.agentId ? agentById.get(p.agentId) : null)),
      devices: agents.map((a) => toDeviceDTO(a, printerCount.get(a.id) ?? 0)),
    });
  });
});
