import { type NextRequest } from 'next/server';
import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { processSubscriptionEvent } from '@/lib/subscriptions/billing/lifecycle';
import { SimulateSchema } from '@/lib/subscriptions/billing/schemas';
import type { SubscriptionLifecycleEvent } from '@/lib/subscriptions/billing/lifecycle';

/**
 * POST /api/v1/shops/me/subscription/dev/simulate — DEV ONLY (Phase G.3).
 *
 * Fires the SAME lifecycle transitions the production webhook path runs:
 * the handler calls processSubscriptionEvent (the single guarded state
 * machine) with source 'simulator' — so what tests exercise is exactly
 * what production executes; the only thing skipped is the network
 * round-trip and the (already fail-closed) HMAC verification.
 *
 * HARD GATES (both must hold, else 404):
 *   1. NODE_ENV !== 'production' — the route does not exist in prod.
 *   2. The shop's subscription actually has provider='simulator' — a
 *      razorpay/prepaid subscription can never be driven through it.
 *
 * Body: { event: 'charged' | 'failed' | 'cancelled', reference?, amountPaise? }
 *   - reference: optional dedup handle — the SAME reference re-fires the
 *     SAME event id (the SubscriptionWebhookEvent UNIQUE wall skips it).
 *   - amountPaise: optional override to exercise the amount-mismatch
 *     guard (a mismatched charged event is recorded + never applied).
 */
export const POST = withAuth(async (req: NextRequest, _ctx, principal) => {
  // HARD GATE 1: production — the route is not there.
  if (process.env.NODE_ENV === 'production') {
    throw new AppError('Not available', 'NOT_FOUND', 404);
  }
  await assertSubscriptionsCatalogueEnabled();
  if (!principal.shopId) {
    throw new AppError('No shop scope on this token.', 'FORBIDDEN', 403);
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "event": "charged" | "failed" | "cancelled" }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = SimulateSchema.parse(raw);

  // HARD GATE 2: the shop's subscription must be a simulator subscription.
  const sub = await repos.subscriptions.findCurrent(principal.shopId);
  if (!sub || sub.provider !== 'simulator') {
    throw new AppError(
      'No simulator subscription for this shop — checkout with provider "simulator" first.',
      'NOT_FOUND',
      404,
    );
  }

  const eventType: SubscriptionLifecycleEvent =
    body.event === 'charged' ? 'charged' : body.event === 'failed' ? 'payment.failed' : 'cancelled';
  const reference = body.reference ?? `${Date.now()}`;
  const eventId = `sim:${sub.id}:${body.event}:${reference}`;

  const result = await processSubscriptionEvent({
    provider: 'simulator',
    eventId,
    eventType,
    subscriptionId: sub.id,
    // The simulator charges the subscription's own amount of record unless
    // the caller explicitly overrides it (the mismatch-guard test).
    amountPaise: body.amountPaise ?? sub.amountPaise,
    providerPaymentId: `sim_pay_${body.event}_${reference}`,
    providerInvoiceId: null,
    method: 'simulator',
    source: 'simulator',
    actorUserId: principal.userId,
    ip: req.headers.get('x-forwarded-for') ?? null,
    raw: { simulator: true, event: body.event, reference },
  });

  return ok(result);
}, ['owner']);
