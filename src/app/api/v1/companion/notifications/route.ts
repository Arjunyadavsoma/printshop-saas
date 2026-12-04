import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { serializeNotification } from '@/lib/notifications/dto';

/**
 * GET /api/v1/companion/notifications — device-token-authed (READ-ONLY).
 *
 * The Windows companion's notification surface. Follows the exact pattern of
 * `companion/shop-snapshot`: a paired PC authenticates as a DEVICE (no user
 * session is minted) and gets a read-only view of ITS OWN shop's
 * notification stream — unread rows plus recently-read rows, newest first,
 * same serializer as the shopkeeper route so the app maps them with one
 * code path.
 *
 * Deliberately read-only: `readAt` is shopkeeper-owned state. A device
 * cannot mark rows read — the shopkeeper clears the stream from the web
 * (or eventually the desktop UI acting through a user session), and every
 * client re-reads the same durable rows. This avoids a paired-but-unattended
 * PC silently clearing notifications a human hasn't seen.
 *
 * `?limit=` caps the response (default 50, max 100) — same bounds as the
 * shopkeeper route.
 */
export const GET = withDeviceAuth(async (req, _ctx, { shopId }) => {
  const url = new URL(req.url);
  const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '50', 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 50;

  const rows = await repos.notifications.recentForShop(shopId, limit);
  const unreadCount = await repos.notifications.unreadCount(shopId);

  return ok({
    notifications: rows.map(serializeNotification),
    unreadCount,
  });
});
