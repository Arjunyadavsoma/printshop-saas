import { type NextRequest } from 'next/server';
import { withAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { requestCancelAtPeriodEnd } from '@/lib/subscriptions/billing/lifecycle';

/**
 * POST /api/v1/shops/me/subscription/cancel (Phase G.3) — schedule the
 * shop's subscription to end at the CURRENT PERIOD BOUNDARY. Owner only.
 *
 * The subscription STAYS active (status unchanged) until currentPeriodEnd
 * — the shop keeps what it paid for; entitlements degrade through the
 * legacy mirror exactly as they did pre-Phase-G. For Razorpay mandates
 * the provider subscription is cancelled at cycle end (best-effort; the
 * reconciliation cron halts any drift). Audited with before/after +
 * publishSubscriptionUpdated so devices re-render immediately.
 */
export const POST = withAuth(async (req: NextRequest, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  if (!principal.shopId) {
    throw new AppError('No shop scope on this token.', 'FORBIDDEN', 403);
  }
  const result = await requestCancelAtPeriodEnd(principal.shopId, {
    userId: principal.userId,
    ip: req.headers.get('x-forwarded-for') ?? null,
  });
  if (!result.ok) {
    throw new AppError(result.reason, 'NO_ACTIVE_SUBSCRIPTION', 409, {
      status: result.status,
    });
  }
  return ok({ cancelAtPeriodEnd: true, status: result.status ?? 'active', message: result.reason });
}, ['owner']);
