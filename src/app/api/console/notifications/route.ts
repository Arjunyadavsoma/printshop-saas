import { db } from '@/lib/db';
import { handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { toNotificationDTO } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/notifications?filter=all|unread */
export const GET = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const url = new URL(req.url);
    const filter = url.searchParams.get('filter') ?? 'all';
    const [notifications, unread] = await Promise.all([
      db.notification.findMany({
        where: { shopId: shop.id, ...(filter === 'unread' ? { readAt: null } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 60,
      }),
      db.notification.count({ where: { shopId: shop.id, readAt: null } }),
    ]);
    return ok({ notifications: notifications.map(toNotificationDTO), unread });
  });
});

/** POST /api/console/notifications — mark one or all as read. */
export const POST = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const body = (await req.json().catch(() => ({}))) as { id?: string; all?: boolean };
    const now = new Date();
    if (body.all) {
      await db.notification.updateMany({
        where: { shopId: shop.id, readAt: null },
        data: { readAt: now },
      });
      return ok({ message: 'All notifications marked read.' });
    }
    if (body.id) {
      await db.notification.updateMany({
        where: { id: body.id, shopId: shop.id },
        data: { readAt: now },
      });
      return ok({ message: 'Marked read.' });
    }
    return ok({ message: 'Nothing to do.' });
  });
}, { rateLimit: { limit: 60, windowSeconds: 60 } });
