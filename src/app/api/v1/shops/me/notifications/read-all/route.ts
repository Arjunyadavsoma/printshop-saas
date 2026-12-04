import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';

/**
 * POST /api/v1/shops/me/notifications/read-all — shopkeeper-authed.
 *
 * Marks every unread notification of the caller's shop as read ("Mark all
 * read"). Idempotent: a shop with no unread rows returns { marked: 0 }.
 * Shop-scoped by construction — the update matches only rows of this shop.
 */
export const POST = withRateLimit(
  'notifications-read-all',
  20,
  60,
  withAuth(async (_req, _ctx, principal) => {
    const shopId = principal.shopId;
    if (!shopId) {
      throw new AppError('No shop scope on token', 'UNAUTHORIZED', 401);
    }

    const marked = await repos.notifications.markAllRead(shopId);

    return ok({ marked });
  }),
);
