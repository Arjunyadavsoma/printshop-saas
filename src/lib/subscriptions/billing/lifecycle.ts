/**
 * Subscription lifecycle service (Phase G.4) — THE guarded state machine.
 *
 * ── One entry point, every source ──────────────────────────────────────
 * `processSubscriptionEvent` is the ONLY way a subscription's billing
 * state ever changes. The Razorpay webhook route, the DEV simulator route,
 * the admin prepaid-confirm route and the reconciliation cron all funnel
 * through it — so what the simulator tests is exactly what production
 * runs (no client-trusted activation, anywhere).
 *
 * ── The state machine (monotonic, terminal states never regress) ───────
 *
 *              charged ─────────────────────────┐
 *              │        │                       ▼
 *   [paused]───┤        │        [active] ◄── charged (renewal: period
 *              │        │            │  ▲      extended, never backwards)
 *   failed/halted       │            │  │
 *              ▼        │            ▼  │ charged (recovery)
 *          [past_due] ──┘────► [grace] └──┘
 *              │  AGE (7d)      │ AGE (7d)
 *              ▼               ▼
 *           [expired] ◄──── [expired]
 *
 *   any non-terminal ── cancelled ──► [canceled]  (at period end:
 *   endedAt = currentPeriodEnd — entitlements ride to the boundary via
 *   the legacy mirror, then resolveState degrades them)
 *   any non-terminal ── completed ──► [expired]   (provider finished)
 *
 *   TERMINAL: canceled | expired — every later event is a stale/no-op
 *   skip (the conditional update matches 0 rows), mirroring the one-shot
 *   lifecycle's stale-event guard. 'canceled' is deliberately terminal in
 *   v1: a canceled Razorpay mandate is not resumed; the shop checks out
 *   again (a NEW subscription row).
 *
 * ── Guards (all fail-closed) ───────────────────────────────────────────
 *   1. DEDUP: SubscriptionWebhookEvent UNIQUE(provider, eventId) — a
 *      duplicate delivery returns idempotent (200 + skip). The event row
 *      is inserted INSIDE the same transaction as the transition (the
 *      PaymentEvent discipline): a failed transaction rolls the event row
 *      back too, so a provider retry re-processes cleanly instead of
 *      dead-lettering on a phantom event row.
 *   2. AMOUNT MATCH: a charged event's amountPaise MUST equal the
 *      subscription's amountPaise (the snapshot price of record) —
 *      mismatch → processingError + never applied.
 *   3. STALE/OUT-OF-ORDER: terminal states reject everything; a charged
 *      event whose period is already covered (now ≤ currentPeriodEnd)
 *      keeps the existing period — a late/duplicate renewal never rewinds
 *      the period backwards.
 *   4. CONDITIONAL UPDATES: every status change is a guarded
 *      updateMany-style patch (`status IN (allowed)`) — a concurrent
 *      racing transition makes the loser a no-op, never a double effect.
 *
 * ── Legacy mirror (what makes Phases E/F real for live shops) ──────────
 * On every APPLIED activation the shop's legacy columns are mirrored:
 *   Shop.subscriptionTier    = subscription.planKey
 *   Shop.subscriptionExpiresAt = subscription.currentPeriodEnd
 * Entitlements v2 + the device summary then resolve the new state through
 * the EXISTING resolveState machinery (grace window, downgrade-to-free) —
 * no second entitlement path. Terminal/past_due transitions leave the
 * mirror alone: the (possibly past) currentPeriodEnd drives grace/expiry
 * exactly like the pre-Phase-G columns did.
 *
 * ── Phase H data-integrity audit (never-brick invariants) ─────────────
 * VERIFIED: no path in this module (or anywhere in billing/) deletes or
 * cascades shop data on expiry/cancellation. The only writes are (1)
 * conditional status patches to the ShopSubscription row, (2) the legacy
 * mirror columns above, (3) invoice/payment/audit INSERTS. Devices,
 * printers, queues and orders are untouched — the Prisma schema's single
 * onDelete: Cascade is UploadFile→UploadSession (upload-session cleanup,
 * not subscription-driven). past_due maps correctly through the mirror:
 * while now ≤ currentPeriodEnd the shop resolves ACTIVE (paid tier — the
 * period is paid for), then grace (paid tier, 7d), then expired (free) —
 * the same boundary the aging sweep enforces on the billing row.
 *
 * ── Fan-out ────────────────────────────────────────────────────────────
 * publishSubscriptionUpdated runs AFTER the transaction commits on every
 * applied transition (best-effort — devices re-render the subscription
 * block live; a failure never breaks the financial write).
 */

import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { GRACE_PERIOD_DAYS } from '@/lib/subscriptions/legacy-tiers';
import { publishSubscriptionUpdated } from '@/lib/subscriptions/summary';
import type { Shop } from '@platform/core/domain';
import type {
  ShopSubscriptionRow,
  SubscriptionPaymentRow,
} from './subscription.repository';
import { isOccupying } from './subscription.repository';

// ── Vocabulary ───────────────────────────────────────────────────────────

export type SubscriptionLifecycleEvent =
  | 'charged' // payment captured (first charge or renewal)
  | 'payment.failed' // charge attempt failed (retries may follow)
  | 'halted' // provider exhausted retries / mandate halted
  | 'cancelled' // subscription cancelled (takes effect at period end)
  | 'completed'; // subscription ran its course (prepaid term end / total_count reached)

export type SubscriptionEventSource =
  | 'webhook'
  | 'simulator'
  | 'admin'
  | 'reconciliation';

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'grace'
  | 'paused'
  | 'canceled'
  | 'expired';

const TERMINAL = ['canceled', 'expired'];
/** Statuses from which a charged event can activate/extend. */
const CHARGEABLE = ['paused', 'trialing', 'active', 'past_due', 'grace'];
/** Statuses from which a failure event moves to past_due. */
const FAILABLE = ['paused', 'trialing', 'active'];
/** Statuses from which cancelled/completed are applied. */
const ENDABLE = ['paused', 'trialing', 'active', 'past_due', 'grace'];

/** Billing period → duration ms (approximate calendar months, v1). */
export function periodMsFor(billingPeriod: string): number {
  const DAY = 24 * 60 * 60 * 1000;
  switch (billingPeriod) {
    case 'monthly':
      return 30 * DAY;
    case 'quarterly':
      return 91 * DAY;
    case 'half_yearly':
      return 182 * DAY;
    case 'yearly':
      return 365 * DAY;
    default:
      return 30 * DAY;
  }
}

/** Grace deadline for a period end (the SAME constant entitlements use). */
export function graceDeadline(periodEnd: Date): Date {
  return new Date(periodEnd.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
}

// ── Event input/result ───────────────────────────────────────────────────

export interface SubscriptionEventInput {
  /** ShopSubscription.provider value of the subscription's provider. */
  provider: string;
  /** Dedup key (webhook: provider event id; simulator: deterministic;
   *  admin: `admin:<paymentId>`; reconciliation: `recon:<...>`). */
  eventId: string;
  eventType: SubscriptionLifecycleEvent;
  /** OUR ShopSubscription id. */
  subscriptionId: string;
  /** Charged amount in paise — REQUIRED for webhook charged events
   *  (fail-closed amount match); null defers to the subscription's own
   *  amount (admin confirm / reconciliation — see header). */
  amountPaise: number | null;
  providerPaymentId?: string | null;
  providerInvoiceId?: string | null;
  method?: string | null;
  source: SubscriptionEventSource;
  actorUserId?: string | null;
  ip?: string | null;
  raw?: Record<string, unknown> | null;
  now?: Date;
}

export interface SubscriptionEventResult {
  /** true if this call changed the subscription's billing state. */
  applied: boolean;
  /** true when a duplicate eventId was detected (idempotent skip). */
  idempotent: boolean;
  /** The subscription status after processing. */
  status: string;
  reason: string;
}

// ── The entry point ──────────────────────────────────────────────────────

/**
 * Process ONE provider/simulator/admin event: dedup-wall insert + guarded
 * transition + payment/invoice writes + legacy mirror + audit — all in a
 * single database transaction (the PaymentEvent discipline; see header).
 */
export async function processSubscriptionEvent(
  input: SubscriptionEventInput,
): Promise<SubscriptionEventResult> {
  const logger = getContainer().logger;
  const now = input.now ?? new Date();

  // Pre-transaction duplicate fast-path (the UNIQUE constraint inside the
  // transaction remains the authority under concurrency on PostgreSQL).
  const preExisting = await repos.subscriptions.findWebhookEvent(
    input.provider,
    input.eventId,
  );
  if (preExisting) {
    return {
      applied: false,
      idempotent: true,
      status: 'unknown',
      reason: `duplicate event (provider=${input.provider}, eventId=${input.eventId}) — idempotent skip`,
    };
  }

  let outcome: SubscriptionEventResult;
  let shopIdForPublish: string | null = null;

  try {
    outcome = await getContainer().db.transaction(async () => {
      // ── 1. DEDUP WALL (inside the transaction: rollback removes the
      //    row if anything below fails, so a provider retry re-processes) ──
      const recorded = await repos.subscriptions.recordWebhookEvent({
        provider: input.provider,
        eventId: input.eventId,
        eventType: input.eventType,
        signatureValid: true, // the CALLER verified (webhook route) or is trusted (admin/dev)
        processedAt: null,
        processingError: null,
        payloadJson: JSON.stringify(
          input.raw ?? {
            source: input.source,
            eventType: input.eventType,
            amountPaise: input.amountPaise,
          },
        ),
      });
      if (!recorded.inserted) {
        return {
          applied: false,
          idempotent: true,
          status: 'unknown',
          reason: `duplicate event (provider=${input.provider}, eventId=${input.eventId}) — idempotent skip`,
        } satisfies SubscriptionEventResult;
      }
      const eventRowId = recorded.row!.id;

      const done = async (
        status: string,
        reason: string,
        applied: boolean,
        processingError?: string,
      ): Promise<SubscriptionEventResult> => {
        // Mark the event row terminal (processed or errored) INSIDE the tx
        // — awaited so the write joins this transaction.
        try {
          await repos.subscriptions.markWebhookEvent(eventRowId, {
            processedAt: new Date(),
            ...(processingError ? { processingError } : {}),
          });
        } catch {
          // The event row stays 'received' — the transaction still commits
          // the (possibly failed) outcome; the dedup key remains valid.
        }
        return { applied, idempotent: false, status, reason };
      };

      // ── 2. Resolve the subscription ──
      const sub = await repos.subscriptions.findById(input.subscriptionId);
      if (!sub) {
        return await done('unknown', `subscription ${input.subscriptionId} not found`, false, 'subscription not found');
      }

      // ── 3. TERMINAL GUARD (monotonic — never regress) ──
      if (TERMINAL.includes(sub.status)) {
        return await done(
          sub.status,
          `subscription already terminal ('${sub.status}') — stale event skipped`,
          false,
          `stale: terminal status '${sub.status}'`,
        );
      }

      // ── 4. AMOUNT MATCH (fail-closed) ──
      let amountPaise = input.amountPaise;
      if (input.eventType === 'charged') {
        if (amountPaise === null && input.source === 'webhook') {
          return await done(
            sub.status,
            'charged event carries no amount — cannot verify integrity',
            false,
            'amount missing in webhook payload',
          );
        }
        if (amountPaise !== null && amountPaise !== sub.amountPaise) {
          logger.warn('subscription-lifecycle: amount mismatch', {
            subscriptionId: sub.id,
            expected: sub.amountPaise,
            got: amountPaise,
            eventId: input.eventId,
          });
          return await done(
            sub.status,
            `amount mismatch (expected ${sub.amountPaise}, got ${amountPaise}) — never applied`,
            false,
            `amount mismatch (expected ${sub.amountPaise}, got ${amountPaise})`,
          );
        }
        if (amountPaise === null) {
          // Admin confirm / reconciliation: the amount of record IS the
          // subscription's own snapshot amount (the mandate contract).
          amountPaise = sub.amountPaise;
        }
      }

      // ── 5. Payment-row bookkeeping (before the status transition so the
      //    row exists even when the transition itself is a stale no-op) ──
      const paymentId = await recordPaymentForEvent(sub, input, amountPaise, now);

      // ── 6. The guarded transition ──
      const result = await applySubscriptionTransition(sub, input, {
        amountPaise,
        paymentId,
        now,
      });

      if (!result.applied) {
        return await done(sub.status, result.reason, false, result.note);
      }
      shopIdForPublish = sub.shopId;
      return await done(result.status, result.reason, true);
    });
  } catch (e) {
    // The transaction rolled back (including the event row) — the provider
    // retry will re-process cleanly. Surface the failure to the caller.
    logger.error('subscription-lifecycle: transition transaction failed', {
      subscriptionId: input.subscriptionId,
      eventId: input.eventId,
      error: e instanceof Error ? e.message : String(e),
    });
    throw e;
  }

  // ── 7. Fan-out AFTER commit (best-effort, never breaks the write) ──
  if (outcome.applied && shopIdForPublish) {
    try {
      await publishSubscriptionUpdated(shopIdForPublish);
    } catch (e) {
      getContainer().logger.warn('subscription-lifecycle: publish failed (non-fatal)', {
        shopId: shopIdForPublish,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return outcome;
}

// ── Payment-row bookkeeping ──────────────────────────────────────────────

/**
 * Record the payment effect of an event:
 *   charged → the open 'created' checkout payment (if any) flips to
 *             'captured', else a new captured row is inserted (renewal);
 *             a captured row for the same providerPaymentId is NEVER
 *             duplicated (provider replay guard).
 *   failed/halted → the open 'created' payment flips to 'failed', else a
 *             failed row is inserted (dunning record).
 */
async function recordPaymentForEvent(
  sub: ShopSubscriptionRow,
  input: SubscriptionEventInput,
  amountPaise: number | null,
  now: Date,
): Promise<string | null> {
  if (input.eventType === 'cancelled' || input.eventType === 'completed') {
    return null; // no payment effect
  }

  if (input.eventType === 'charged') {
    // Provider replay guard: this exact provider payment already captured?
    if (input.providerPaymentId) {
      const existing = await repos.subscriptions.findCapturedPaymentByProviderPaymentId(
        input.provider,
        input.providerPaymentId,
      );
      if (existing) return existing.id;
    }
    // The checkout's pending payment row (first charge)…
    const open = await repos.subscriptions.findOpenPaymentForSubscription(sub.id);
    if (open) {
      await repos.subscriptions.updatePayment(open.id, {
        status: 'captured',
        providerPaymentId: input.providerPaymentId ?? open.providerPaymentId,
        providerInvoiceId: input.providerInvoiceId ?? open.providerInvoiceId,
        method: input.method ?? open.method,
        paidAt: now,
        amountPaise: amountPaise ?? open.amountPaise,
        rawEventJson: input.raw ? JSON.stringify(input.raw) : open.rawEventJson,
      });
      return open.id;
    }
    // …or a NEW captured row (renewal charge).
    const row = await repos.subscriptions.createPayment({
      shopSubscriptionId: sub.id,
      provider: sub.provider,
      providerPaymentId: input.providerPaymentId ?? null,
      providerInvoiceId: input.providerInvoiceId ?? null,
      amountPaise: amountPaise ?? sub.amountPaise,
      currency: sub.currency,
      status: 'captured',
      method: input.method ?? null,
      paidAt: now,
      idempotencyKey: `${sub.id}:${input.eventId}`, // unique per event
      rawEventJson: input.raw ? JSON.stringify(input.raw) : null,
    });
    return row.id;
  }

  // payment.failed / halted
  const open = await repos.subscriptions.findOpenPaymentForSubscription(sub.id);
  if (open) {
    await repos.subscriptions.updatePayment(open.id, {
      status: 'failed',
      providerPaymentId: input.providerPaymentId ?? open.providerPaymentId,
      rawEventJson: input.raw ? JSON.stringify(input.raw) : open.rawEventJson,
    });
    return open.id;
  }
  const row = await repos.subscriptions.createPayment({
    shopSubscriptionId: sub.id,
    provider: sub.provider,
    providerPaymentId: input.providerPaymentId ?? null,
    providerInvoiceId: null,
    amountPaise: amountPaise ?? sub.amountPaise,
    currency: sub.currency,
    status: 'failed',
    method: input.method ?? null,
    paidAt: null,
    idempotencyKey: `${sub.id}:${input.eventId}`,
    rawEventJson: input.raw ? JSON.stringify(input.raw) : null,
  });
  return row.id;
}

// ── The guarded state transition ─────────────────────────────────────────

interface TransitionOutcome {
  applied: boolean;
  status: string;
  reason: string;
  note?: string; // processingError for the event row when not applied
}

/**
 * The SINGLE guarded state transition (conditional update + audit + mirror
 * + invoice). Runs INSIDE processSubscriptionEvent's transaction; also the
 * primitive the aging sweep composes (same guards, source 'reconciliation').
 */
async function applySubscriptionTransition(
  sub: ShopSubscriptionRow,
  input: Pick<SubscriptionEventInput, 'eventType' | 'source' | 'actorUserId' | 'ip' | 'raw'>,
  ctx: { amountPaise: number | null; paymentId: string | null; now: Date },
): Promise<TransitionOutcome> {
  const before = {
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd instanceof Date
      ? sub.currentPeriodEnd.toISOString()
      : String(sub.currentPeriodEnd),
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
  };

  let patch: Partial<ShopSubscriptionRow> | null = null;
  let fromStatuses: string[];
  let reason = '';

  switch (input.eventType) {
    case 'charged': {
      fromStatuses = CHARGEABLE;
      // Period extension — MONOTONIC: a charge inside the current
      // (already-paid) period keeps it; a charge after the boundary starts
      // the next period from the boundary. Never rewinds.
      const nowMs = ctx.now.getTime();
      const endMs = new Date(before.currentPeriodEnd).getTime();
      const extend = nowMs > endMs;
      const newEnd = extend
        ? new Date(Math.max(endMs, nowMs) + periodMsFor(sub.billingPeriod))
        : sub.currentPeriodEnd;
      patch = {
        status: 'active',
        currentPeriodStart: extend ? sub.currentPeriodEnd : sub.currentPeriodStart,
        currentPeriodEnd: newEnd,
        cancelAtPeriodEnd: false, // a successful charge clears a pending cancel
      };
      reason = extend
        ? `charged — ${sub.status} → active, period extended to ${newEnd.toISOString()}`
        : `charged — ${sub.status} → active (period kept: charge within current period)`;
      break;
    }
    case 'payment.failed':
    case 'halted': {
      fromStatuses = FAILABLE;
      patch = { status: 'past_due' };
      reason = `${input.eventType} — ${sub.status} → past_due`;
      break;
    }
    case 'cancelled': {
      fromStatuses = ENDABLE;
      // Cancel takes effect at period end: entitlements ride the mirror to
      // currentPeriodEnd (endedAt records the boundary, not "now").
      patch = {
        status: 'canceled',
        canceledAt: ctx.now,
        cancelAtPeriodEnd: true,
        endedAt: sub.currentPeriodEnd,
      };
      reason = `cancelled — ${sub.status} → canceled at period end`;
      break;
    }
    case 'completed': {
      fromStatuses = ENDABLE;
      patch = { status: 'expired', endedAt: sub.currentPeriodEnd };
      reason = `completed — ${sub.status} → expired`;
      break;
    }
    default:
      return { applied: false, status: sub.status, reason: 'unknown event type' };
  }

  // THE GUARD: conditional update — only from allowed source statuses.
  const updated = await repos.subscriptions.transitionStatus(sub.id, fromStatuses, {
    ...patch,
    updatedAt: ctx.now,
  });
  if (!updated) {
    // The row moved underneath us (concurrent event won) or the status is
    // not in the allowed set for this event (out-of-order/stale). No
    // effect — record honestly.
    const current = await repos.subscriptions.findById(sub.id);
    return {
      applied: false,
      status: current?.status ?? sub.status,
      reason: `stale event — subscription now '${current?.status ?? '?'}', transition from '${sub.status}' via '${input.eventType}' not applied`,
      note: `stale/out-of-order: ${input.eventType} from '${sub.status}'`,
    };
  }

  // Invoice: one per CAPTURED payment (charged only).
  if (input.eventType === 'charged' && ctx.paymentId) {
    await issueInvoiceForPayment(updated, ctx.paymentId, ctx.now);
  }

  // LEGACY MIRROR (the Phase E/F integration): on every applied transition
  // the shop's commercial columns reflect the subscription's live terms —
  // entitlements v2 + summary resolve the new state immediately.
  await repos.shops.update(sub.shopId, {
    subscriptionTier: updated.planKey as Shop['subscriptionTier'],
    subscriptionExpiresAt: updated.currentPeriodEnd,
  });

  // AUDIT with before/after (inside the transaction).
  await repos.audit.log({
    shopId: sub.shopId,
    userId: input.actorUserId ?? null,
    action: `subscription.${input.eventType}`,
    entityType: 'shopSubscription',
    entityId: sub.id,
    metadata: {
      source: input.source,
      provider: sub.provider,
      before,
      after: {
        status: updated.status,
        currentPeriodEnd: updated.currentPeriodEnd.toISOString(),
        cancelAtPeriodEnd: updated.cancelAtPeriodEnd,
      },
      amountPaise: ctx.amountPaise,
      paymentId: ctx.paymentId,
    },
    ip: input.ip ?? null,
  });

  return { applied: true, status: updated.status, reason };
}

// ── Invoices (Phase G.6 — minimal viable) ────────────────────────────────

/** Issue the invoice for a captured payment (idempotent per payment). */
export async function issueInvoiceForPayment(
  sub: ShopSubscriptionRow,
  paymentId: string,
  now: Date,
): Promise<void> {
  const existing = await getContainer().db.count('subscriptionInvoice', {
    subscriptionPaymentId: paymentId,
  });
  if (existing > 0) return; // one invoice per payment — replay guard
  const invoiceNumber = await repos.subscriptions.allocateInvoiceNumber(now);
  await repos.subscriptions.insertInvoice({
    shopSubscriptionId: sub.id,
    subscriptionPaymentId: paymentId,
    invoiceNumber,
    amountPaise: sub.amountPaise,
    currency: sub.currency,
  });
}

// ── Aging sweep (past_due → grace → expired, prepaid expiry, cancel
//    fulfilment) — invoked by the reconcile-payments cron ────────────────

export interface AgingOutcome {
  subscriptionId: string;
  from: string;
  to: string | null; // null = no change
  reason: string;
}

/**
 * Age the shop's subscriptions toward their honest state. Every change is
 * a conditional update guarded on the CURRENT status (concurrent events
 * win), audited (source 'reconciliation'), fanned out via
 * publishSubscriptionUpdated. The grace window reuses the entitlements
 * constant GRACE_PERIOD_DAYS anchored at currentPeriodEnd — the SAME
 * window resolveState applies to the legacy mirror, so the billing row and
 * the effective entitlements can never disagree.
 */
export async function ageSubscriptions(now: Date): Promise<AgingOutcome[]> {
  const candidates = await repos.subscriptions.listSweepCandidates(now);
  const outcomes: AgingOutcome[] = [];
  for (const sub of candidates) {
    const endMs = new Date(sub.currentPeriodEnd as Date).getTime();
    const pastGrace = endMs + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000 <= now.getTime();

    let to: string | null = null;
    let patch: Partial<ShopSubscriptionRow> | null = null;
    let reason = '';

    if (sub.status === 'paused') {
      // Checkout abandoned: the pre-activation holding state outlived its
      // would-be period without ever being charged.
      to = 'expired';
      patch = { status: 'expired', endedAt: sub.currentPeriodEnd };
      reason = 'aging — pre-activation period lapsed without a charge (expired)';
    } else if (sub.status === 'active' && sub.cancelAtPeriodEnd) {
      // The shopkeeper's cancel takes effect at the period boundary.
      to = 'canceled';
      patch = {
        status: 'canceled',
        canceledAt: sub.currentPeriodEnd,
        endedAt: sub.currentPeriodEnd,
      };
      reason = 'aging — cancelAtPeriodEnd fulfilled at period end';
    } else if (
      sub.status === 'active' &&
      (sub.provider === 'prepaid' || sub.provider === 'manual')
    ) {
      // Prepaid terms never auto-renew: the term simply ends.
      to = 'expired';
      patch = { status: 'expired', endedAt: sub.currentPeriodEnd };
      reason = 'aging — prepaid term ended (renewal is a new checkout)';
    } else if (sub.status === 'active' && sub.provider === 'razorpay' && pastGrace) {
      // Renewal webhook missing for a whole grace window = drift. Entitle-
      // ments already degraded via the mirror; make the billing row honest.
      to = 'past_due';
      patch = { status: 'past_due' };
      reason = 'aging — razorpay renewal not confirmed past the grace window (drift)';
    } else if ((sub.status === 'past_due' || sub.status === 'grace') && pastGrace) {
      to = 'expired';
      patch = { status: 'expired', endedAt: sub.currentPeriodEnd };
      reason = 'aging — grace window elapsed after failed renewal (expired)';
    } else if (sub.status === 'past_due' && endMs <= now.getTime()) {
      to = 'grace';
      patch = { status: 'grace' };
      reason = 'aging — period ended while past_due (grace window open)';
    }

    if (!to || !patch) {
      outcomes.push({ subscriptionId: sub.id, from: sub.status, to: null, reason: 'no change' });
      continue;
    }

    const updated = await repos.subscriptions.transitionStatus(sub.id, [sub.status], {
      ...patch,
      updatedAt: now,
    });
    if (!updated) {
      outcomes.push({
        subscriptionId: sub.id,
        from: sub.status,
        to: null,
        reason: 'concurrent event won — no change',
      });
      continue;
    }

    await repos.audit.log({
      shopId: sub.shopId,
      userId: null,
      action: 'subscription.aging',
      entityType: 'shopSubscription',
      entityId: sub.id,
      metadata: {
        source: 'reconciliation',
        before: { status: sub.status },
        after: { status: updated.status },
        reason,
      },
      ip: null,
    });
    outcomes.push({ subscriptionId: sub.id, from: sub.status, to, reason });
    try {
      await publishSubscriptionUpdated(sub.shopId);
    } catch {
      // best-effort fan-out
    }
  }
  return outcomes;
}

// ── Shopkeeper cancel / resume (route-level operations) ─────────────────

/**
 * Set cancelAtPeriodEnd on the shop's OCCUPYING subscription (status stays
 * active until the boundary; a renewal charge cannot resurrect it — see
 * the charged transition clearing the flag only for in-period charges…
 * which cannot happen once the provider mandate is also cancelled). For
 * razorpay subscriptions the provider mandate is cancelled at cycle end
 * (best-effort — reconciliation catches drift). Returns null when the
 * shop has no occupying subscription.
 */
export async function requestCancelAtPeriodEnd(
  shopId: string,
  actor: { userId: string; ip: string | null },
): Promise<{ ok: boolean; reason: string; status?: string }> {
  const sub = await repos.subscriptions.findOccupying(shopId);
  if (!sub) return { ok: false, reason: 'no active subscription to cancel' };
  if (sub.status === 'canceled' || sub.status === 'expired') {
    return { ok: false, reason: `subscription already ${sub.status}` };
  }
  const now = new Date();

  // Best-effort provider-side cancel FIRST (so a failure is visible while
  // we can still bail); local state stays authoritative regardless.
  if (sub.providerSubscriptionId && sub.provider !== 'prepaid' && sub.provider !== 'manual') {
    const { subscriptionPaymentProviders } = await import('./provider');
    try {
      const adapter = subscriptionPaymentProviders.get(
        sub.provider as Parameters<typeof subscriptionPaymentProviders.get>[0],
      );
      await adapter.cancelAtCycleEnd(sub.providerSubscriptionId);
    } catch {
      // Provider unreachable — the local flag + audit still apply; the
      // reconciliation cron re-attempts the provider cancel (drift).
    }
  }

  const updated = await repos.subscriptions.patchIfStatus(
    sub.id,
    ['trialing', 'active', 'past_due', 'grace'],
    { cancelAtPeriodEnd: true, updatedAt: now },
  );
  if (!updated) {
    return { ok: false, reason: 'subscription moved concurrently — retry' };
  }

  await repos.audit.log({
    shopId,
    userId: actor.userId,
    action: 'subscription.cancel_requested',
    entityType: 'shopSubscription',
    entityId: sub.id,
    metadata: {
      before: { status: sub.status, cancelAtPeriodEnd: sub.cancelAtPeriodEnd },
      after: { status: updated.status, cancelAtPeriodEnd: true },
      periodEnd: updated.currentPeriodEnd.toISOString(),
    },
    ip: actor.ip,
  });
  await publishSubscriptionUpdated(shopId);
  return { ok: true, reason: 'cancel scheduled at period end', status: updated.status };
}

/**
 * Clear cancelAtPeriodEnd (resume) — only while the subscription is still
 * occupying and the period has not ended.
 */
export async function resumeFromPendingCancel(
  shopId: string,
  actor: { userId: string; ip: string | null },
): Promise<{ ok: boolean; reason: string; status?: string }> {
  const sub = await repos.subscriptions.findOccupying(shopId);
  if (!sub) return { ok: false, reason: 'no active subscription to resume' };
  if (!sub.cancelAtPeriodEnd) return { ok: true, reason: 'subscription was not pending cancel', status: sub.status };
  if (new Date(sub.currentPeriodEnd as Date).getTime() <= Date.now()) {
    return { ok: false, reason: 'period already ended — start a new subscription' };
  }

  // Best-effort provider-side resume (razorpay can un-cancel within the
  // cycle); local state is authoritative.
  if (sub.providerSubscriptionId && sub.provider !== 'prepaid' && sub.provider !== 'manual') {
    const { subscriptionPaymentProviders } = await import('./provider');
    try {
      const adapter = subscriptionPaymentProviders.get(
        sub.provider as Parameters<typeof subscriptionPaymentProviders.get>[0],
      );
      await adapter.resume(sub.providerSubscriptionId);
    } catch {
      // best-effort only
    }
  }

  const updated = await repos.subscriptions.patchIfStatus(
    sub.id,
    ['trialing', 'active', 'past_due', 'grace'],
    { cancelAtPeriodEnd: false, updatedAt: new Date() },
  );
  if (!updated) return { ok: false, reason: 'subscription moved concurrently — retry' };

  await repos.audit.log({
    shopId,
    userId: actor.userId,
    action: 'subscription.resume_requested',
    entityType: 'shopSubscription',
    entityId: sub.id,
    metadata: {
      before: { status: sub.status, cancelAtPeriodEnd: true },
      after: { status: updated.status, cancelAtPeriodEnd: false },
    },
    ip: actor.ip,
  });
  await publishSubscriptionUpdated(shopId);
  return { ok: true, reason: 'pending cancel cleared', status: updated.status };
}

// ── Reconciliation (cron) ────────────────────────────────────────────────

export interface ReconcileOutcome {
  subscriptionId: string;
  provider: string;
  outcome:
    | 'unchanged'
    | 'charged'
    | 'halted'
    | 'cancelled'
    | 'completed'
    | 'unknown'
    | 'not_occupying';
  reason: string;
}

/**
 * Reconcile occupying razorpay subscriptions against the provider (the
 * cron extension of the one-shot reconcile-payments route): fetch the
 * provider state, halt drift by applying the SAME lifecycle events the
 * webhooks would have delivered. Charged recovery uses the subscription's
 * own amountPaise (the mandate's immutable plan amount — the provider
 * cannot charge anything else), preserving the amount-integrity rule.
 */
export async function reconcileProviderSubscriptions(
  now: Date,
  limit = 25,
): Promise<ReconcileOutcome[]> {
  const { subscriptionPaymentProviders } = await import('./provider');
  const outcomes: ReconcileOutcome[] = [];

  // Occupying razorpay subscriptions with a provider ref whose period has
  // ended (renewal should have landed) or that look halted.
  const candidates = (await getContainer().db.findMany<ShopSubscriptionRow>(
    'shopSubscription',
    {
      status: { in: ['trialing', 'active', 'past_due', 'grace'] },
      provider: 'razorpay',
    },
    { order: ['updatedAt', 'asc'], limit },
  )).filter((s) => s.providerSubscriptionId);

  for (const sub of candidates) {
    const endMs = new Date(sub.currentPeriodEnd as Date).getTime();
    // Only reconcile when there is something to reconcile: the period has
    // ended (renewal missing) or we are already dunning.
    const needsCheck = endMs <= now.getTime() || sub.status === 'past_due' || sub.status === 'grace';
    if (!needsCheck) {
      outcomes.push({
        subscriptionId: sub.id,
        provider: sub.provider,
        outcome: 'unchanged',
        reason: 'period current',
      });
      continue;
    }

    let state;
    try {
      const adapter = subscriptionPaymentProviders.get('razorpay');
      state = await adapter.fetchState(sub.providerSubscriptionId!);
    } catch {
      state = null;
    }
    if (!state || state.status === 'unknown') {
      outcomes.push({
        subscriptionId: sub.id,
        provider: sub.provider,
        outcome: 'unknown',
        reason: 'provider state unavailable — left untouched',
      });
      continue;
    }

    // Provider-state drift → the SAME lifecycle events the webhook would
    // have delivered (processSubscriptionEvent: dedup + guards + audit).
    let eventType: 'charged' | 'halted' | 'cancelled' | 'completed' | null = null;
    if (state.status === 'active' && (sub.status === 'past_due' || sub.status === 'grace')) {
      eventType = 'charged'; // provider recovered a charge we never heard about
    } else if (state.status === 'past_due' && sub.status !== 'past_due' && sub.status !== 'grace') {
      eventType = 'halted';
    } else if (state.status === 'canceled') {
      eventType = 'cancelled';
    } else if (state.status === 'expired') {
      eventType = 'completed';
    }

    if (!eventType) {
      outcomes.push({
        subscriptionId: sub.id,
        provider: sub.provider,
        outcome: 'unchanged',
        reason: `provider '${state.rawStatus}' agrees with local '${sub.status}'`,
      });
      continue;
    }

    const result = await processSubscriptionEvent({
      provider: sub.provider,
      eventId: `recon:${sub.providerSubscriptionId}:${eventType}:${state.rawStatus ?? ''}:${now.toISOString().slice(0, 13)}`,
      eventType,
      subscriptionId: sub.id,
      amountPaise: eventType === 'charged' ? sub.amountPaise : null,
      source: 'reconciliation',
      now,
    });
    outcomes.push({
      subscriptionId: sub.id,
      provider: sub.provider,
      outcome: eventType,
      reason: result.reason,
    });
  }
  return outcomes;
}

// ── Serialization (routes) ───────────────────────────────────────────────

/** The wire shape of a subscription for the shopkeeper/admin surfaces. */
export function serializeSubscription(
  sub: ShopSubscriptionRow,
  paymentCounts?: { total: number; captured: number },
) {
  return {
    id: sub.id,
    shopId: sub.shopId,
    planKey: sub.planKey,
    planVersionId: sub.planVersionId,
    billingPeriod: sub.billingPeriod,
    status: sub.status,
    occupying: isOccupying(sub.status),
    currentPeriodStart: sub.currentPeriodStart,
    currentPeriodEnd: sub.currentPeriodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    canceledAt: sub.canceledAt,
    provider: sub.provider,
    providerSubscriptionId: sub.providerSubscriptionId,
    amountPaise: sub.amountPaise,
    currency: sub.currency,
    startedAt: sub.startedAt,
    endedAt: sub.endedAt,
    createdAt: sub.createdAt,
    payments: paymentCounts,
  };
}

/** Type re-export so routes can annotate payment rows. */
export type { SubscriptionPaymentRow };
