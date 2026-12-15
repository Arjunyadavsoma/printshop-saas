import { type NextRequest } from 'next/server';
import { withAuth } from '@/lib/api/with-auth';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { startSubscriptionCheckout } from '@/lib/subscriptions/billing/checkout.service';
import { CheckoutSchema } from '@/lib/subscriptions/billing/schemas';

/**
 * POST /api/v1/shops/me/subscription/checkout (Phase G.3) — start a
 * subscription from a Phase-F quote snapshot. Owner only (a checkout is a
 * commercial mutation: it consumes the snapshot, ends the previous
 * subscription and opens a provider mandate).
 *
 * Body: { quoteSnapshotId, provider: 'razorpay' | 'prepaid' | 'simulator' }
 *
 * Response is PENDING SEMANTICS by design (the quality bar: no
 * client-trusted activation): 201 with subscription.status 'paused' — the
 * subscription only becomes 'active' when the PROVIDER confirms (webhook /
 * simulator / manual prepaid confirm through processSubscriptionEvent).
 * Razorpay returns { keyId, subscriptionId } for Razorpay Checkout;
 * prepaid returns manual instructions; the simulator (dev only) returns
 * the dev simulate URL.
 *
 * Idempotent: re-POSTing the same snapshot returns the existing pending
 * checkout (200), never a second payment row (UNIQUE idempotencyKey).
 */
export const POST = withAuth(async (req: NextRequest, _ctx, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "quoteSnapshotId": "<uuid>", "provider": "razorpay" | "prepaid" | "simulator" }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = CheckoutSchema.parse(raw);

  if (!principal.shopId) {
    throw new AppError('No shop scope on this token.', 'FORBIDDEN', 403);
  }

  const result = await startSubscriptionCheckout(
    principal.shopId,
    body,
    {
      userId: principal.userId,
      ip: req.headers.get('x-forwarded-for') ?? null,
    },
  );

  const response = {
    status: 'pending' as const, // NEVER 'active' from checkout
    subscription: result.subscription,
    paymentId: result.paymentId,
    checkout: result.checkout,
    endedPreviousSubscriptionId: result.endedPreviousId,
  };
  return result.statusCode === 201 ? created(response) : ok(response);
}, ['owner']);
