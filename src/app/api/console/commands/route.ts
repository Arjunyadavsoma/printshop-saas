import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { getConsoleShop, toCommandDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/commands?deviceId=&limit= — remote command history. */
export async function GET(req: Request) {
  return handle(async () => {
    const shop = await getConsoleShop();
    const url = new URL(req.url);
    const deviceId = url.searchParams.get('deviceId');
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 30), 1), 100);

    const commands = await db.deviceCommand.findMany({
      where: { shopId: shop.id, ...(deviceId ? { agentId: deviceId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    const agents = await db.printAgent.findMany({ where: { shopId: shop.id } });
    const agentById = new Map(agents.map((a) => [a.id, a.name]));
    return ok({ commands: commands.map((c) => toCommandDTO(c, agentById.get(c.agentId) ?? 'Unknown device')) });
  });
}
