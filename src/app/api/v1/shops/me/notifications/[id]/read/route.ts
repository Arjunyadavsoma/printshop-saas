import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError, NotFoundError } from '@platform/core/errors';
import { serializeNotification } from '@/lib/notifications/dto';

/**
 * POST /api/v1/shops/me/notifications/:id/read — shopkeeper-authed.
 *
 * Marks one notification as read. Tenant-scoped: an id that belongs to
 * another shop (or does not exist) resolves to 404, never a cross-tenant
 * write. Re-marking an already-read row is idempotent — the row is returned
 * with its (unchanged or refreshed) readAt.
 */
export const POST = withRateLimit(
  'notification-read',
  120,
  60,
  withAuth(async (_req, ctx, principal) => {
    const shopId = principal.shopId;
    if (!shopId) {
      throw new AppError('No shop scope on token', 'UNAUTHORIZED', 401);
    }

    const { id } = await ctx.params;
    const updated = await repos.notifications.markRead(shopId, id);
    if (!updated) {
      throw new NotFoundError('Notification not found in your shop.');
    }

    return ok({ notification: serializeNotification(updated) });
  }),
);
