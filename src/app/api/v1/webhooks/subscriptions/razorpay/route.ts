import { type NextRequest } from 'next/server';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { subscriptionPaymentProviders } from '@/lib/subscriptions/billing/provider';
import { processSubscriptionEvent } from '@/lib/subscriptions/billing/lifecycle';
import type { SubscriptionLifecycleEvent } from '@/lib/subscriptions/billing/lifecycle';

/**
 * POST /api/v1/webhooks/subscriptions/razorpay (Phase G.3) — the PUBLIC
 * Razorpay subscription webhook endpoint (NO auth wrapper by design; the
 * AUTHENTICATION is the HMAC signature — fail-closed).
 *
 * Pipeline (mirrors the hardened one-shot webhook discipline):
 *   1. Read the RAW body (signature is over the exact bytes).
 *   2. Verify X-Razorpay-Signature = HMAC_SHA256(rawBody,
 *      RAZORPAY_WEBHOOK_SECRET) with timingSafeEqual — FAIL-CLOSED: a
 *      missing secret or mismatched signature → 400 + logged (audit event
 *      WITHOUT the payload). Nothing unverified is ever persisted or
 *      applied.
 *   3. Compose the DETERMINISTIC event id
 *      `${event}:${subscriptionId}:${paymentId|invoiceId}` — Razorpay
 *      subscription webhook bodies carry no top-level event id, so the
 *      composition IS the dedup key: a redelivery produces the same key
 *      and the SubscriptionWebhookEvent UNIQUE(provider, eventId) wall
 *      skips it (200).
 *   4. Map the provider event to a lifecycle transition and run
 *      processSubscriptionEvent — the SAME guarded state machine the
 *      simulator and reconciliation paths use:
 *        subscription.charged         → charged   (amount MUST match)
 *        subscription.payment.failed  → payment.failed
 *        subscription.pending         → payment.failed (retry window open)
 *        subscription.halted          → halted
 *        subscription.cancelled       → cancelled (at period end)
 *        subscription.completed       → completed (→ expired)
 *        anything else                → recorded, no transition (200)
 *
 * Out-of-order tolerance + terminal-state monotonicity + the amount match
 * all live INSIDE the lifecycle (see its header) — this route only
 * verifies, deduplicates and dispatches.
 */

/** Minimal structural parse of the Razorpay subscription webhook body. */
interface RazorpaySubscriptionWebhook {
  event?: string;
  payload?: {
    subscription?: { entity?: { id?: string; notes?: Record<string, string> } };
    payment?: { entity?: { id?: string; amount?: number; method?: string; status?: string } };
    invoice?: { entity?: { id?: string } };
  };
}

/** Provider event name → lifecycle event (null = record-only). */
function mapEvent(providerEvent: string): SubscriptionLifecycleEvent | null {
  switch (providerEvent) {
    case 'subscription.charged':
      return 'charged';
    case 'subscription.payment.failed':
    case 'subscription.pending':
      return 'payment.failed';
    case 'subscription.halted':
      return 'halted';
    case 'subscription.cancelled':
      return 'cancelled';
    case 'subscription.completed':
      return 'completed';
    default:
      return null; // authenticated / activated / … — recorded, no transition
  }
}

function jsonResponse(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status });
}

export async function POST(req: NextRequest) {
  const logger = getContainer().logger;
  const ip = req.headers.get('x-forwarded-for') ?? null;

  // ── 1. RAW body (the signature covers the exact bytes) ──
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return jsonResponse(400, { error: 'unreadable body' });
  }
  if (!rawBody) {
    return jsonResponse(400, { error: 'empty body' });
  }

  // ── 2. Signature verification — FAIL-CLOSED ──
  const adapter = subscriptionPaymentProviders.get('razorpay');
  const signature = req.headers.get('x-razorpay-signature');
  if (!adapter.verifyWebhookSignature(rawBody, signature)) {
    logger.warn('subscription-webhook: signature verification FAILED', {
      provider: 'razorpay',
      ip,
      contentLength: rawBody.length,
    });
    // Audit the rejection (never the unverified payload).
    await repos.audit.log({
      shopId: null,
      userId: null,
      action: 'webhook.subscriptions.razorpay.rejected',
      entityType: 'shopSubscription',
      entityId: 'unknown',
      metadata: { reason: 'invalid or missing signature', ip, contentLength: rawBody.length },
      ip,
    });
    return jsonResponse(400, { error: 'invalid signature' });
  }

  // ── 3. Parse (verified — but still defensively) ──
  let body: RazorpaySubscriptionWebhook;
  try {
    body = JSON.parse(rawBody) as RazorpaySubscriptionWebhook;
  } catch {
    return jsonResponse(400, { error: 'malformed JSON' });
  }

  const providerEvent = String(body.event ?? '');
  const subscriptionEntity = body.payload?.subscription?.entity ?? {};
  const paymentEntity = body.payload?.payment?.entity ?? {};
  const providerSubscriptionId = String(subscriptionEntity.id ?? '');
  const providerPaymentId = paymentEntity.id ? String(paymentEntity.id) : null;
  const providerInvoiceId = body.payload?.invoice?.entity?.id
    ? String(body.payload.invoice.entity.id)
    : null;

  if (!providerEvent) {
    return jsonResponse(400, { error: 'no event field' });
  }

  // DETERMINISTIC event id (the dedup key — see header).
  const eventId = `${providerEvent}:${providerSubscriptionId}:${providerPaymentId ?? providerInvoiceId ?? ''}`;

  const lifecycleEvent = mapEvent(providerEvent);

  // Record-only events (authenticated/activated/…): persist them through
  // the SAME dedup wall with an honest "no transition" note, so the
  // webhook log reflects everything the provider sent.
  if (!lifecycleEvent) {
    const recorded = await repos.subscriptions.recordWebhookEvent({
      provider: 'razorpay',
      eventId,
      eventType: providerEvent,
      signatureValid: true,
      processedAt: new Date(),
      processingError: null,
      payloadJson: JSON.stringify({ event: providerEvent, subscriptionId: providerSubscriptionId }),
    });
    logger.info('subscription-webhook: non-transition event recorded', {
      event: providerEvent,
      duplicate: !recorded.inserted,
    });
    return jsonResponse(200, { ok: true, recorded: true, transition: null });
  }

  // ── 4. Resolve OUR subscription (verified payload; notes first, then
  //    the provider id — both are lookups, not state) ──
  const notesSubId = subscriptionEntity.notes?.shopSubscriptionId;
  let subscriptionId: string | null = null;
  if (notesSubId) {
    const byId = await repos.subscriptions.findById(notesSubId);
    if (byId && byId.provider === 'razorpay') subscriptionId = byId.id;
  }
  if (!subscriptionId && providerSubscriptionId) {
    const byProviderId = await repos.subscriptions.findByProviderSubscriptionId(providerSubscriptionId);
    if (byProviderId) subscriptionId = byProviderId.id;
  }
  if (!subscriptionId) {
    // Not our mandate (or the subscription was purged). 404 tells the
    // provider to retry — the one-shot webhook's unmatched-event posture.
    logger.warn('subscription-webhook: unresolvable subscription', {
      providerSubscriptionId,
      event: providerEvent,
    });
    return jsonResponse(404, { error: 'unknown subscription' });
  }

  // ── 5. Dispatch through the single guarded state machine ──
  const amountPaise =
    lifecycleEvent === 'charged' && paymentEntity.amount != null
      ? Number(paymentEntity.amount)
      : null;

  const result = await processSubscriptionEvent({
    provider: 'razorpay',
    eventId,
    eventType: lifecycleEvent,
    subscriptionId,
    amountPaise,
    providerPaymentId,
    providerInvoiceId,
    method: paymentEntity.method ? String(paymentEntity.method) : null,
    source: 'webhook',
    actorUserId: null,
    ip,
    raw: { event: providerEvent, subscriptionId: providerSubscriptionId, paymentId: providerPaymentId },
  });

  logger.info('subscription-webhook: processed', {
    event: providerEvent,
    subscriptionId,
    applied: result.applied,
    idempotent: result.idempotent,
    status: result.status,
  });

  // Duplicate → 200 + skip; everything else → 200 with the outcome (the
  // provider stops retrying once the event is durably recorded).
  return jsonResponse(200, {
    ok: true,
    applied: result.applied,
    idempotent: result.idempotent,
    status: result.status,
  });
}
