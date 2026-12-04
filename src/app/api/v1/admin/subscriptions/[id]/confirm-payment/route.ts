import { type NextRequest } from 'next/server';
import { withAdminPermission, requireStepUp } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { processSubscriptionEvent, serializeSubscription } from '@/lib/subscriptions/billing/lifecycle';
import { ConfirmPaymentSchema } from '@/lib/subscriptions/billing/schemas';

/**
 * POST /api/v1/admin/subscriptions/[id]/confirm-payment (Phase G.5) —
 * confirm that a PREPAID subscription's money actually arrived.
 *
 * Authorization: billing.write (critical) AND a fresh step-up proof —
 * this is the manual activation path for the no-mandate prepaid flow, so
 * it is guarded exactly like the other money-touching admin operations.
 *
 * The confirmation runs through processSubscriptionEvent — the SAME
 * guarded state machine as the webhooks (dedup wall + terminal guards +
 * legacy mirror + audit + publishSubscriptionUpdated). Source 'admin',
 * eventId `admin:confirm:<paymentId>` (repeat confirmations dedup to an
 * idempotent skip). Amount integrity is trivially satisfied: the amount
 * of record is the subscription's own snapshot amount.
 *
 * Only prepaid/manual subscriptions can be confirmed this way — a
 * razorpay/simulator subscription activates through its provider events
 * (this route must not become a back-door activation for them).
 */
export const POST = withAdminPermission(
  'billing.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    // Step-up AFTER the permission gate (permission + proof, never proof
    // alone — same ordering as plan publish / contracts).
    await requireStepUp(req, principal.userId);

    const { id } = await ctx.params;
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      raw = {};
    }
    const body = ConfirmPaymentSchema.parse(raw ?? {});

    const sub = await repos.subscriptions.findById(id);
    if (!sub) {
      throw new AppError(`Subscription ${id} not found.`, 'NOT_FOUND', 404);
    }
    if (sub.provider !== 'prepaid' && sub.provider !== 'manual') {
      throw new AppError(
        `Only prepaid/manual subscriptions can be payment-confirmed (this one is provider '${sub.provider}' — activation happens through its provider events).`,
        'WRONG_PROVIDER',
        409,
      );
    }

    // The checkout's pending payment row — the thing being confirmed.
    const payment = await repos.subscriptions.findOpenPaymentForSubscription(sub.id);
    if (!payment) {
      throw new AppError(
        'No pending (status=created) payment on this subscription — either the checkout never happened or the payment was already confirmed.',
        'NO_PENDING_PAYMENT',
        409,
      );
    }

    const result = await processSubscriptionEvent({
      provider: sub.provider,
      eventId: `admin:confirm:${payment.id}`,
      eventType: 'charged',
      subscriptionId: sub.id,
      amountPaise: null, // the subscription's snapshot amount IS the record
      providerPaymentId: null,
      providerInvoiceId: null,
      method: body.method,
      source: 'admin',
      actorUserId: principal.userId,
      ip: req.headers.get('x-forwarded-for') ?? null,
      raw: { adminConfirm: true, method: body.method, note: body.note ?? null },
    });

    const updated = await repos.subscriptions.findById(sub.id);
    return ok({
      result,
      subscription: updated ? serializeSubscription(updated) : null,
      paymentId: payment.id,
    });
  },
  { rateLimit: { limit: 30, windowSeconds: 60 } },
);
