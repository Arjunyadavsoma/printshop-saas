import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toAuditDTO, toCommandDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/audit — audit trail + command history + device sync snapshot. */
export const GET = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const url = new URL(req.url);
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 40), 1), 100);

    const [entries, commands, agents] = await Promise.all([
      db.auditLog.findMany({
        where: { shopId: shop.id },
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { user: { select: { name: true } } },
      }),
      db.deviceCommand.findMany({
        where: { shopId: shop.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      db.printAgent.findMany({ where: { shopId: shop.id }, orderBy: { createdAt: 'asc' } }),
    ]);

    const agentById = new Map(agents.map((a) => [a.id, a]));
    const syncState = agents.map((a) => ({
      deviceId: a.id,
      deviceName: a.name,
      isOnline: a.isOnline,
      lastSeenAt: a.lastSeenAt?.toISOString() ?? null,
      appVersion: a.appVersion,
    }));

    return ok({
      entries: entries.map((e) => toAuditDTO(e, e.user?.name ?? null)),
      commands: commands.map((c) => toCommandDTO(c, agentById.get(c.agentId)?.name ?? 'Unknown device')),
      syncState,
    });
  });
});
