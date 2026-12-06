import { NextRequest } from 'next/server';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withRateLimit } from '@/lib/api/with-auth';
import { NotFoundError } from '@platform/core/errors';

/**
 * GET /api/v1/o/[token]/timeline — customer-facing order event timeline.
 *
 * Feature 7: Customer Order Timeline & Notifications.
 *
 * The 128-bit tracking token IS the credential (same as /o/[token]).
 * Returns the chronological OrderEvent records for the order so the
 * customer can see every status change without polling.
 *
 * No authentication header — the token in the URL is the authorization
 * (same security model as the tracking page itself).
 */
export const GET = withRateLimit<{ token: string }>(
  'order-timeline',
  30,
  60,
  async (_req: NextRequest, ctx: { params: Promise<{ token: string }> }) => {
    try {
      const { token } = await ctx.params;
      // No minimum-length guard: live tokens include 6-char short codes
      // (KJDNYN). The customerToken lookup below is the real validation.
      if (!token) throw new NotFoundError('Order not found');

      const order = await getContainer().db.findOne<{ id: string; customerToken: string }>(
        'order',
        { customerToken: token },
      );
      if (!order) throw new NotFoundError('Order not found');

      const events = await repos.orderEvents.forOrder(order.id);
      return ok(events);
    } catch (cause) {
      return fail(toAppError(cause));
    }
  },
);
