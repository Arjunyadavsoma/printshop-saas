import { type NextRequest } from 'next/server';
import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { resumeFromPendingCancel } from '@/lib/subscriptions/billing/lifecycle';

/**
 * POST /api/v1/shops/me/subscription/resume (Phase G.3) — clear a pending
 * cancel-at-period-end. Owner only. Only possible while the subscription
 * still occupies the shop's slot AND the period has not ended (after the
 * boundary a resume is meaningless — start a new checkout instead).
 * Audited + publishSubscriptionUpdated.
 */
export const POST = withAuth(async (req: NextRequest, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  if (!principal.shopId) {
    throw new AppError('No shop scope on this token.', 'FORBIDDEN', 403);
  }
  const result = await resumeFromPendingCancel(principal.shopId, {
    userId: principal.userId,
    ip: req.headers.get('x-forwarded-for') ?? null,
  });
  if (!result.ok) {
    throw new AppError(result.reason, 'CANNOT_RESUME', 409, { status: result.status });
  }
  return ok({ cancelAtPeriodEnd: false, status: result.status ?? 'active', message: result.reason });
}, ['owner']);
