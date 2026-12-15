import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { AppError } from '@platform/core/errors';
import { asTime } from '@/lib/subscriptions/promotions.repository';
import {
  isOccupying,
  type ShopSubscriptionRow,
} from './subscription.repository';
import { periodMsFor, serializeSubscription } from './lifecycle';
import { subscriptionPaymentProviders } from './provider';
import type { CheckoutProvider } from './schemas';

/**
 * Checkout service (Phase G.3/G.5) — the shopkeeper-facing start of the
 * billing lifecycle.
 *
 * ── The contract ───────────────────────────────────────────────────────
 *   1. The quote snapshot is the PRICE OF RECORD: it must exist, belong to
 *      the caller's shop, be UNEXPIRED, and not already be consumed (a
 *      ShopSubscription exists for it). Checkout NEVER recomputes a price.
 *   2. ONE subscription per shop (the occupying rule): any previous
 *      occupying row is ended (canceled, superseded) inside the same
 *      transaction that inserts the new one. The legacy mirror is NOT
 *      touched here — the shop keeps its paid entitlements until the new
 *      subscription actually ACTIVATES (a webhook / manual confirm), so an
 *      abandoned checkout can never downgrade a paying shop.
 *   3. NO CLIENT-TRUSTED ACTIVATION: the new row is created 'paused'
 *      (pre-activation). Only processSubscriptionEvent (webhook /
 *      simulator / manual confirm) can flip it to 'active'. The route
 *      returns 201 with PENDING semantics.
 *   4. Idempotency: SubscriptionPayment.idempotencyKey = snapshotId+shopId
 *      (UNIQUE). A double-click checkout re-reads the existing pending
 *      subscription/payment and returns the same payload (200), never a
 *      second charge attempt.
 *   5. Provider availability: razorpay without platform credentials →
 *      503 (the client falls back to prepaid); simulator outside
 *      development → 400; prepaid is always available (the no-mandate
 *      fallback for the ₹15,000 UPI-AutoPay frictionless ceiling).
 */

export interface CheckoutResult {
  statusCode: 200 | 201;
  subscription: ReturnType<typeof serializeSubscription>;
  paymentId: string;
  checkout:
    | { kind: 'razorpay'; keyId: string; subscriptionId: string }
    | { kind: 'simulator'; devSimulateUrl: string }
    | { kind: 'prepaid'; instructions: string };
  /** true when a previous occupying subscription was ended by this call. */
  endedPreviousId: string | null;
}

export async function startSubscriptionCheckout(
  shopId: string,
  input: { quoteSnapshotId: string; provider: CheckoutProvider },
  actor: { userId: string; ip: string | null },
): Promise<CheckoutResult> {
  const now = new Date();

  // ── 1. The snapshot: price of record ──
  const snapshot = await repos.promotions.findSnapshotById(input.quoteSnapshotId);
  if (!snapshot || snapshot.shopId !== shopId) {
    throw new AppError(
      'Quote snapshot not found for this shop — request a fresh quote at /api/v1/shops/me/subscription/quote.',
      'NOT_FOUND',
      404,
    );
  }
  if ((asTime(snapshot.expiresAt) ?? 0) <= now.getTime()) {
    throw new AppError(
      'Quote snapshot has expired — request a fresh quote (snapshots are valid for 24h).',
      'SNAPSHOT_EXPIRED',
      410,
    );
  }

  // ── 2. Consumption + idempotency ──
  // A subscription already created from this snapshot: return the SAME
  // pending state (double-click guard — the payment idempotencyKey would
  // collide anyway).
  const existingSubs = await getContainer().db.findMany<ShopSubscriptionRow>(
    'shopSubscription',
    { priceSnapshotId: input.quoteSnapshotId },
    { limit: 5 },
  );
  const existing = existingSubs.find((s) => s.shopId === shopId) ?? null;
  if (existing) {
    const payment = await repos.subscriptions.findPaymentByIdempotencyKey(
      `${input.quoteSnapshotId}:${shopId}`,
    );
    const checkout = await rebuildCheckoutPayload(existing, input.provider);
    return {
      statusCode: 200,
      subscription: serializeSubscription(existing),
      paymentId: payment?.id ?? '',
      checkout,
      endedPreviousId: null,
    };
  }

  // ── 3. Provider pre-flight (fail BEFORE any rows are written) ──
  if (input.provider === 'simulator' && process.env.NODE_ENV === 'production') {
    throw new AppError(
      'The simulator provider is a test-mode checkout path and is disabled in production.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const adapter = subscriptionPaymentProviders.get(input.provider);
  if (!adapter.isConfigured()) {
    throw new AppError(
      `The '${input.provider}' subscription provider is not configured on this deployment. Use the prepaid checkout path (no mandate required).`,
      'PROVIDER_UNAVAILABLE',
      503,
    );
  }

  // ── 4. Create the subscription (ends any previous occupying row in the
  //    same transaction) + open the provider checkout ──
  const periodMs = periodMsFor(snapshot.billingPeriod);
  const currentPeriodStart = now;
  const currentPeriodEnd = new Date(now.getTime() + periodMs);

  const { subscription, endedPrevious } =
    await repos.subscriptions.createSubscriptionEndingPrevious({
      id: crypto.randomUUID(),
      shopId,
      planKey: snapshot.planKey,
      planVersionId: snapshot.planVersionId,
      billingPeriod: snapshot.billingPeriod,
      currentPeriodStart,
      currentPeriodEnd,
      provider: input.provider,
      priceSnapshotId: snapshot.id,
      amountPaise: snapshot.finalPaise,
      currency: snapshot.currency,
      startedAt: now,
    });

  let checkout;
  try {
    const result = await adapter.createCheckout({
      subscriptionId: subscription.id,
      shopId,
      planKey: snapshot.planKey,
      planVersionId: snapshot.planVersionId,
      billingPeriod: snapshot.billingPeriod,
      amountPaise: snapshot.finalPaise,
      currency: snapshot.currency,
      periodMs,
    });
    checkout = result.checkout;
    // Persist the external references (providerSubscriptionId stays null
    // for prepaid — no mandate).
    await repos.subscriptions.patchIfStatus(subscription.id, ['paused'], {
      providerSubscriptionId: result.providerSubscriptionId,
      providerCustomerId: result.providerCustomerId,
      updatedAt: new Date(),
    });
  } catch (e) {
    // Provider failed mid-checkout: the fresh row must not linger as a
    // zombie — end it immediately (conditional on still 'paused'; it was
    // never occupying). The shop's previous subscription was already ended
    // (its remaining paid time still rides the legacy mirror), so the
    // honest recovery is a NEW checkout.
    await repos.subscriptions.transitionStatus(subscription.id, ['paused'], {
      status: 'canceled',
      canceledAt: new Date(),
      endedAt: new Date(),
      updatedAt: new Date(),
    });
    throw new AppError(
      `Checkout with '${input.provider}' failed: ${e instanceof Error ? e.message : String(e)}. The subscription was not created — try again or use the prepaid path.`,
      'CHECKOUT_FAILED',
      502,
    );
  }

  // ── 5. The payment intent row ('created' — captured only by the
  //    lifecycle on provider confirmation) ──
  let paymentId = '';
  try {
    const payment = await repos.subscriptions.createPayment({
      shopSubscriptionId: subscription.id,
      provider: input.provider,
      providerPaymentId: null,
      providerInvoiceId: null,
      amountPaise: snapshot.finalPaise,
      currency: snapshot.currency,
      status: 'created',
      method: null,
      paidAt: null,
      idempotencyKey: `${snapshot.id}:${shopId}`,
      rawEventJson: null,
    });
    paymentId = payment.id;
  } catch (e) {
    // The UNIQUE idempotencyKey fired — a concurrent checkout for the same
    // snapshot won the race. End our fresh row and report the collision.
    await repos.subscriptions.transitionStatus(subscription.id, ['paused'], {
      status: 'canceled',
      canceledAt: new Date(),
      endedAt: new Date(),
      updatedAt: new Date(),
    });
    throw new AppError(
      'A checkout for this quote is already in progress — refresh and try again.',
      'CHECKOUT_IN_PROGRESS',
      409,
    );
  }

  // ── 6. Audit (before/after; the ended previous is the "before") ──
  await repos.audit.log({
    shopId,
    userId: actor.userId,
    action: 'subscription.checkout',
    entityType: 'shopSubscription',
    entityId: subscription.id,
    metadata: {
      provider: input.provider,
      planKey: snapshot.planKey,
      billingPeriod: snapshot.billingPeriod,
      amountPaise: snapshot.finalPaise,
      priceSnapshotId: snapshot.id,
      endedPrevious: endedPrevious
        ? {
            id: endedPrevious.id,
            status: endedPrevious.status,
            planKey: endedPrevious.planKey,
            currentPeriodEnd: endedPrevious.currentPeriodEnd,
          }
        : null,
      after: { id: subscription.id, status: 'paused' },
    },
    ip: actor.ip,
  });

  const stored = await repos.subscriptions.findById(subscription.id);
  return {
    statusCode: 201,
    subscription: serializeSubscription(stored ?? subscription),
    paymentId,
    checkout,
    endedPreviousId: endedPrevious?.id ?? null,
  };
}

/** Rebuild the client checkout payload for an existing pending checkout. */
async function rebuildCheckoutPayload(
  sub: ShopSubscriptionRow,
  provider: CheckoutProvider,
):
  Promise<CheckoutResult['checkout']> {
  if (sub.provider === 'razorpay' && sub.providerSubscriptionId) {
    const keyId = process.env.RAZORPAY_KEY_ID ?? '';
    return { kind: 'razorpay', keyId, subscriptionId: sub.providerSubscriptionId };
  }
  if (sub.provider === 'simulator') {
    return { kind: 'simulator', devSimulateUrl: '/api/v1/shops/me/subscription/dev/simulate' };
  }
  return {
    kind: 'prepaid',
    instructions:
      'Pay the quoted amount by UPI/bank transfer as instructed by the platform. ' +
      'Your subscription activates when our team confirms the payment.',
  };
}

/** The shop's current subscription view for the GET route (occupying row,
 *  else latest ended row for history). */
export async function getCurrentSubscriptionView(shopId: string) {
  const sub = await repos.subscriptions.findCurrent(shopId);
  if (!sub) return null;
  const payments = await repos.subscriptions.countPaymentsBySubscription(sub.id);
  return { ...serializeSubscription(sub, payments), occupying: isOccupying(sub.status) };
}
