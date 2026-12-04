import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { serializeNotification } from '@/lib/notifications/dto';

/**
 * GET /api/v1/shops/me/notifications — shopkeeper-authed.
 *
 * Returns the shop's notification stream: unread rows first (newest first),
 * followed by recently-read rows, capped at `?limit=` (default 50, max 100).
 * `?unread=1` returns ONLY unread rows — the shape the sidebar badge and the
 * Windows companion poll.
 *
 * Baseline gap D-2 (unified-platform audit): the `Notification` model, the
 * repository and order-flow emission (new_order, payment_submitted,
 * payment_confirmed, order_ready) existed, but no route ever exposed the
 * stream — notifications were written and never read. This route is the
 * shopkeeper session surface; the paired-Windows read surface is
 * `GET /api/v1/companion/notifications` (same serializer, device-token
 * auth). Marking rows read is POST …/[id]/read and POST …/read-all.
 *
 * Notifications are shop-scoped rows (no per-user read state in the model):
 * any owner/staff marking read clears it for the shop — identical semantics
 * to the badge counts and the Windows surface.
 */
export const GET = withRateLimit(
  'notifications-list',
  60,
  60,
  withAuth(async (req, _ctx, principal) => {
    const shopId = principal.shopId;
    if (!shopId) {
      throw new AppError('No shop scope on token', 'UNAUTHORIZED', 401);
    }

    const url = new URL(req.url);
    const unreadOnly = url.searchParams.get('unread') === '1';

    const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;

    let rows;
    if (unreadOnly) {
      rows = await repos.notifications.unreadForShop(shopId, limit);
    } else {
      rows = await repos.notifications.recentForShop(shopId, limit);
    }

    const unreadCount = await repos.notifications.unreadCount(shopId);

    return ok({
      notifications: rows.map(serializeNotification),
      unreadCount,
    });
  }),
);
