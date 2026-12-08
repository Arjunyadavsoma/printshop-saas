import { getContainer } from '@/lib/container';
import { lookupPaymentSession } from '@/lib/payments/webhook.service';
import { applyPaymentTransition } from '@/lib/payments/lifecycle.service';
import { enqueuePaidOrderPrint } from '@/lib/payments/webhook.service';
import { shopChannel } from '@platform/core/interfaces';

/**
 * WebhookInbox replay worker (Phase 6.12 durable recovery).
 *
 * The webhook handler stores verified-but-unmatched callbacks in WebhookInbox
 * when the PaymentAttempt doesn't exist yet (race: callback beats checkout
 * persistence). This worker — invoked by the reconciliation cron — replays
 * those entries: it looks up the payment session (now that time has passed,
 * the attempt likely exists), and if found, processes the payment through
 * the same atomic lifecycle transition the webhook uses.
 *
 * Bounded + idempotent:
 *   - Max 25 entries per invocation (configurable).
 *   - Exponential backoff: 1m, 2m, 4m, 8m, 16m, 32m, 64m (capped).
 *   - Max 24 retries before dead-lettering (processingStatus='exhausted').
 *   - The PaymentEvent UNIQUE([provider, eventId]) constraint is the
 *     authoritative dedup — a replay that hits an already-processed event
 *     is an idempotent skip, not a double-process.
 *   - Signature was already verified at receipt (signatureValid=true);
 *     the stored amount is trusted for the lifecycle transition.
 *   - Per-entry try/catch: one failure does NOT abort the batch.
 */

const MAX_RETRIES = 24;
const MAX_BATCH = 25;
const BASE_BACKOFF_MS = 60_000; // 1 minute

interface InboxReplayStats {
  processed: number;
  matched: number;
  exhausted: number;
  stillUnmatched: number;
  errors: number;
  details: Array<{ inboxId: string; merchantOrderId: string; outcome: string }>;
}

/**
 * Replay unmatched WebhookInbox entries. Called by the reconciliation cron
 * after the stale-attempt sweep. Returns stats for the cron response.
 */
export async function replayWebhookInbox(limit = MAX_BATCH): Promise<InboxReplayStats> {
  const container = getContainer();
  const logger = container.logger;
  const stats: InboxReplayStats = {
    processed: 0,
    matched: 0,
    exhausted: 0,
    stillUnmatched: 0,
    errors: 0,
    details: [],
  };

  let entries: Array<{
    id: string;
    provider: string;
    merchantOrderId: string;
    providerEventId: string | null;
    providerTxnId: string | null;
    amountPaise: number | null;
    retryCount: number;
  }>;

  try {
    const { db } = await import('@/lib/db');
    entries = await (db as any).webhookInbox.findMany({
      where: {
        processingStatus: 'unmatched',
        OR: [
          { nextRetryAt: null },
          { nextRetryAt: { lte: new Date() } },
        ],
      },
      take: Math.min(limit, MAX_BATCH),
      orderBy: { receivedAt: 'asc' },
    });
  } catch (e) {
    logger.error('inbox-replay: query failed', {
      error: e instanceof Error ? e.message : String(e),
    });
    stats.errors++;
    return stats;
  }

  if (entries.length === 0) return stats;

  for (const entry of entries) {
    const detail = { inboxId: entry.id, merchantOrderId: entry.merchantOrderId, outcome: 'error' };
    try {
      // 1. Look up the payment session (cache → PaymentAttempt DB fallback).
      const session = await lookupPaymentSession(entry.merchantOrderId);
      if (!session) {
        // Session still not found — schedule the next retry or dead-letter.
        await scheduleRetryOrExhaust(entry.id, entry.retryCount);
        detail.outcome = 'still_unmatched';
        stats.stillUnmatched++;
        stats.details.push(detail);
        continue;
      }

      // 2. Validate amount (if the inbox has one).
      if (entry.amountPaise !== null && entry.amountPaise !== session.amountPaise) {
        // Amount mismatch — this is suspicious; dead-letter for manual review.
        await markExhausted(entry.id, `amount mismatch: expected ${session.amountPaise}, got ${entry.amountPaise}`);
        detail.outcome = 'amount_mismatch';
        stats.exhausted++;
        stats.details.push(detail);
        logger.warn('inbox-replay: amount mismatch — dead-lettered', {
          inboxId: entry.id,
          merchantOrderId: entry.merchantOrderId,
          expected: session.amountPaise,
          got: entry.amountPaise,
        });
        continue;
      }

      // 3. Process via the atomic lifecycle transition (same path as the
      //    webhook handler). The PaymentEvent UNIQUE constraint dedupes.
      const eventId = entry.providerTxnId ?? entry.providerEventId ?? entry.merchantOrderId;
      const result = await applyPaymentTransition({
        merchantOrderId: entry.merchantOrderId,
        provider: entry.provider as 'phonepe' | 'paytm' | 'googlepay' | 'toropay',
        providerTxnId: entry.providerTxnId,
        providerUtr: null,
        amountPaise: entry.amountPaise ?? session.amountPaise,
        currency: 'INR',
        paid: true,
        eventId,
        source: 'inbox-replay',
        shopId: session.shopId,
        orderId: session.orderId,
      });

      if (result.applied) {
        // The order was newly marked paid — enqueue print + emit realtime.
        detail.outcome = 'processed';
        stats.processed++;
        void container.realtime
          .publish(shopChannel(session.shopId), 'order.paid', {
            orderId: session.orderId,
            amountPaise: entry.amountPaise ?? session.amountPaise,
          })
          .catch(() => {});
        void enqueuePaidOrderPrint(session.orderId, session.shopId).catch((e) =>
          logger.error('inbox-replay: failed to enqueue print', {
            orderId: session.orderId,
            err: String(e),
          }),
        );
      } else {
        // Idempotent skip (duplicate event) or already processed.
        detail.outcome = 'idempotent';
        stats.matched++;
      }

      // Mark the inbox entry as processed.
      await markProcessed(entry.id);
      stats.details.push(detail);
    } catch (e) {
      detail.outcome = 'error';
      stats.errors++;
      stats.details.push(detail);
      // Schedule a retry for the next cron invocation.
      await scheduleRetryOrExhaust(entry.id, entry.retryCount);
      logger.error('inbox-replay: per-entry failure', {
        inboxId: entry.id,
        merchantOrderId: entry.merchantOrderId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return stats;
}

/** Mark an inbox entry as processed (matched + applied). */
async function markProcessed(inboxId: string): Promise<void> {
  try {
    const { db } = await import('@/lib/db');
    await (db as any).webhookInbox.update({
      where: { id: inboxId },
      data: {
        processingStatus: 'processed',
        processedAt: new Date(),
      },
    });
  } catch {
    // Non-fatal — the PaymentEvent dedup is the authoritative guard.
  }
}

/** Mark an inbox entry as exhausted (dead-lettered for manual review). */
async function markExhausted(inboxId: string, errorMessage: string): Promise<void> {
  try {
    const { db } = await import('@/lib/db');
    await (db as any).webhookInbox.update({
      where: { id: inboxId },
      data: {
        processingStatus: 'exhausted',
        errorMessage,
        processedAt: new Date(),
      },
    });
  } catch {
    // Non-fatal.
  }
}

/** Schedule the next retry with exponential backoff, or dead-letter if maxed. */
async function scheduleRetryOrExhaust(inboxId: string, currentRetryCount: number): Promise<void> {
  try {
    const { db } = await import('@/lib/db');
    const nextRetryCount = currentRetryCount + 1;
    if (nextRetryCount >= MAX_RETRIES) {
      await (db as any).webhookInbox.update({
        where: { id: inboxId },
        data: {
          processingStatus: 'exhausted',
          retryCount: nextRetryCount,
          errorMessage: `exhausted after ${MAX_RETRIES} retries — payment session never appeared`,
          processedAt: new Date(),
        },
      });
    } else {
      const backoffMs = Math.min(BASE_BACKOFF_MS * (1 << Math.min(currentRetryCount, 6)), 64 * BASE_BACKOFF_MS);
      await (db as any).webhookInbox.update({
        where: { id: inboxId },
        data: {
          retryCount: nextRetryCount,
          nextRetryAt: new Date(Date.now() + backoffMs),
        },
      });
    }
  } catch {
    // Non-fatal — the next cron invocation will retry.
  }
}
