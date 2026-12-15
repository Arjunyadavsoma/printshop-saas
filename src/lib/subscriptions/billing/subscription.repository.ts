import { BaseRepository } from '@/lib/repositories/base.repository';
import type { Filter } from '@platform/core/interfaces';
import { isUniqueConstraintError } from '@/lib/db/is-unique-constraint-error';

/**
 * Subscription billing repository (Phase G.1) — ShopSubscription,
 * SubscriptionPayment, SubscriptionWebhookEvent, SubscriptionInvoice and
 * the invoice-number counter, one lazy-adapter singleton per the catalogue/
 * promotions repo pattern (tests re-route it via setContainerForTesting).
 *
 * ── ONE-SUBSCRIPTION-PER-SHOP (the "occupying" rule) ───────────────────
 * trialing | active | past_due | grace are OCCUPYING statuses: they hold
 * the shop's single commercial slot. A partial UNIQUE index is not
 * expressible in the Prisma schema (migrate-diff drift — same finding as
 * the Phase-F one-active-contract rule), so the invariant lives HERE,
 * transactionally: `createSubscriptionEndingPrevious` ends any previous
 * occupying row (status → 'canceled', endedAt=now, conditional update
 * guarded on the occupying statuses) INSIDE the same transaction that
 * inserts the new row. A concurrent double-checkout for the same shop is
 * additionally arbitrated by the new row's priceSnapshotId index + the
 * checkout route's snapshot-consumed check, and by the SubscriptionPayment
 * idempotencyKey UNIQUE (snapshotId + shopId).
 */

// ── Row shapes (defensive Date | string — JSON-serialized rows carry
// strings; use asTime() before comparing) ────────────────────────────────

export interface ShopSubscriptionRow {
  id: string;
  shopId: string;
  planKey: string;
  planVersionId: string;
  billingPeriod: string;
  status: string; // trialing|active|past_due|grace|paused|canceled|expired
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  canceledAt: Date | null;
  cancelAtPeriodEnd: boolean;
  provider: string; // razorpay|prepaid|manual|simulator
  providerSubscriptionId: string | null;
  providerCustomerId: string | null;
  priceSnapshotId: string;
  amountPaise: number;
  currency: string;
  startedAt: Date;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubscriptionPaymentRow {
  id: string;
  shopSubscriptionId: string;
  provider: string;
  providerPaymentId: string | null;
  providerInvoiceId: string | null;
  amountPaise: number;
  currency: string;
  status: string; // created|authorized|captured|failed|refunded
  method: string | null;
  paidAt: Date | null;
  idempotencyKey: string;
  rawEventJson: string | null;
  createdAt: Date;
}

export interface SubscriptionWebhookEventRow {
  id: string;
  provider: string;
  eventId: string;
  eventType: string;
  signatureValid: boolean;
  processedAt: Date | null;
  processingError: string | null;
  payloadJson: string;
  receivedAt: Date;
}

export interface SubscriptionInvoiceRow {
  id: string;
  shopSubscriptionId: string;
  subscriptionPaymentId: string;
  invoiceNumber: string;
  amountPaise: number;
  currency: string;
  issuedAt: Date;
  status: string; // issued|void
  pdfStorageKey: string | null;
}

// ── Status vocabulary ────────────────────────────────────────────────────

/** Statuses that hold the shop's single subscription slot. */
export const OCCUPYING_STATUSES = ['trialing', 'active', 'past_due', 'grace'] as const;

/** Terminal statuses — the lifecycle never regresses from these. */
export const TERMINAL_STATUSES = ['canceled', 'expired'] as const;

export function isOccupying(status: string): boolean {
  return (OCCUPYING_STATUSES as readonly string[]).includes(status);
}

// ── Helpers ──────────────────────────────────────────────────────────────

/** Coerce Date | ISO string | null → epoch ms (defensive row reads). */
export function subAsTime(v: Date | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/** The shop's currently-OCCUPYING subscription, or null. */
function occupyingFilter(shopId: string): Filter {
  return { shopId, status: { in: [...OCCUPYING_STATUSES] } };
}

// ── Repository ───────────────────────────────────────────────────────────

export class SubscriptionBillingRepository extends BaseRepository<ShopSubscriptionRow> {
  constructor() {
    super('shopSubscription');
  }

  // ── ShopSubscription reads ────────────────────────────────────────────

  async findById(id: string): Promise<ShopSubscriptionRow | null> {
    return this.findOne({ id });
  }

  async findByProviderSubscriptionId(
    providerSubscriptionId: string,
  ): Promise<ShopSubscriptionRow | null> {
    return this.findOne({ providerSubscriptionId });
  }

  /** The shop's occupying subscription (trialing/active/past_due/grace). */
  async findOccupying(shopId: string): Promise<ShopSubscriptionRow | null> {
    return this.findOne(occupyingFilter(shopId));
  }

  /** The shop's most recent subscription of any status (the "current"
   *  view: an occupying row when one exists, else the latest ended row so
   *  the UI can show what the shop HAD). */
  async findCurrent(shopId: string): Promise<ShopSubscriptionRow | null> {
    const occupying = await this.findOccupying(shopId);
    if (occupying) return occupying;
    const rows = await this.findMany({ shopId }, { order: ['createdAt', 'desc'], limit: 1 });
    return rows[0] ?? null;
  }

  /** All the shop's subscriptions, newest first (history). */
  async listByShop(shopId: string): Promise<ShopSubscriptionRow[]> {
    return this.findMany({ shopId }, { order: ['createdAt', 'desc'], limit: 50 });
  }

  /** Any subscription already created from this snapshot = consumed. */
  async snapshotConsumed(priceSnapshotId: string): Promise<boolean> {
    return (await this.countWhere({ priceSnapshotId })) > 0;
  }

  /** Platform-wide list: newest first, bounded. */
  async listAll(limit = 200): Promise<ShopSubscriptionRow[]> {
    return this.findMany({}, { order: ['createdAt', 'desc'], limit });
  }

  /**
   * Aging/reconciliation candidates: occupying subscriptions whose period
   * has ended (past_due→grace→expired aging, prepaid expiry,
   * cancelAtPeriodEnd fulfilment) plus paused rows that never activated
   * (checkout abandoned — expire them after their would-be period).
   */
  async listSweepCandidates(now: Date, limit = 100): Promise<ShopSubscriptionRow[]> {
    return this.adapter.findMany<ShopSubscriptionRow>(
      'shopSubscription',
      {
        OR: [
          { status: { in: ['active', 'past_due', 'grace'] }, currentPeriodEnd: { lt: now } },
          { status: 'paused', currentPeriodEnd: { lt: now } },
        ],
      },
      { order: ['currentPeriodEnd', 'asc'], limit },
    );
  }

  // ── ShopSubscription writes ───────────────────────────────────────────

  /**
   * CONDITIONAL status transition — the state machine's atomic guard.
   * `fromStatuses` is the set the row must currently be in; the update
   * matches 0 rows otherwise (stale/terminal → no-op), mirroring the
   * one-shot lifecycle's conditional PaymentAttempt update. Returns the
   * updated row or null.
   */
  async transitionStatus(
    id: string,
    fromStatuses: string[],
    patch: Partial<ShopSubscriptionRow>,
  ): Promise<ShopSubscriptionRow | null> {
    const updated = await this.adapter.update<ShopSubscriptionRow>(
      'shopSubscription',
      { id, status: { in: fromStatuses } },
      patch as unknown as Record<string, unknown>,
    );
    return updated[0] ?? null;
  }

  /** Non-status patch guarded on a set of allowed current statuses. */
  async patchIfStatus(
    id: string,
    allowedStatuses: string[],
    patch: Partial<ShopSubscriptionRow>,
  ): Promise<ShopSubscriptionRow | null> {
    return this.transitionStatus(id, allowedStatuses, patch);
  }

  /**
   * The ONE-PER-SHOP checkout write, in a single transaction:
   *   1. End the previous occupying row (guarded conditional update —
   *      only occupying statuses match; a concurrent ender is a no-op).
   *   2. Insert the new subscription ('paused' — pre-activation).
   * Returns { subscription, endedPrevious } — endedPrevious is the row as
   * it was BEFORE ending (the audit "before"), or null when none existed.
   */
  async createSubscriptionEndingPrevious(
    input: Omit<ShopSubscriptionRow, 'createdAt' | 'updatedAt' | 'canceledAt' | 'endedAt' | 'cancelAtPeriodEnd' | 'status' | 'providerSubscriptionId' | 'providerCustomerId'> & {
      status?: string;
    },
  ): Promise<{ subscription: ShopSubscriptionRow; endedPrevious: ShopSubscriptionRow | null }> {
    return this.adapter.transaction(async () => {
      const previous = await this.findOccupying(input.shopId);
      let endedPrevious: ShopSubscriptionRow | null = null;
      if (previous) {
        const now = new Date();
        const ended = await this.adapter.update<ShopSubscriptionRow>(
          'shopSubscription',
          { id: previous.id, status: { in: [...OCCUPYING_STATUSES] } },
          {
            status: 'canceled',
            canceledAt: now,
            endedAt: now,
            cancelAtPeriodEnd: false, // superseded by the new checkout
          } as unknown as Record<string, unknown>,
        );
        endedPrevious = previous; // the BEFORE state for the audit entry
        void ended;
      }
      const subscription = await this.insertOne({
        ...input,
        status: input.status ?? 'paused',
        cancelAtPeriodEnd: false,
        canceledAt: null,
        endedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as ShopSubscriptionRow);
      return { subscription, endedPrevious };
    });
  }

  // ── SubscriptionPayment ───────────────────────────────────────────────

  async createPayment(
    input: Omit<SubscriptionPaymentRow, 'id' | 'createdAt'>,
  ): Promise<SubscriptionPaymentRow> {
    return this.adapter.insert<SubscriptionPaymentRow>('subscriptionPayment', {
      id: crypto.randomUUID(),
      ...input,
      createdAt: new Date(),
    } as unknown as Record<string, unknown>);
  }

  async findPaymentByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<SubscriptionPaymentRow | null> {
    return this.adapter.findOne<SubscriptionPaymentRow>('subscriptionPayment', {
      idempotencyKey,
    });
  }

  async findPaymentById(id: string): Promise<SubscriptionPaymentRow | null> {
    return this.adapter.findOne<SubscriptionPaymentRow>('subscriptionPayment', { id });
  }

  async findCapturedPaymentByProviderPaymentId(
    provider: string,
    providerPaymentId: string,
  ): Promise<SubscriptionPaymentRow | null> {
    return this.adapter.findOne<SubscriptionPaymentRow>('subscriptionPayment', {
      provider,
      providerPaymentId,
      status: 'captured',
    });
  }

  async listPaymentsBySubscription(
    subscriptionId: string,
  ): Promise<SubscriptionPaymentRow[]> {
    return this.adapter.findMany<SubscriptionPaymentRow>(
      'subscriptionPayment',
      { shopSubscriptionId: subscriptionId },
      { order: ['createdAt', 'desc'], limit: 100 },
    );
  }

  /** The subscription's oldest still-'created' (pending) payment, if any. */
  async findOpenPaymentForSubscription(
    subscriptionId: string,
  ): Promise<SubscriptionPaymentRow | null> {
    return this.adapter.findOne<SubscriptionPaymentRow>('subscriptionPayment', {
      shopSubscriptionId: subscriptionId,
      status: 'created',
    });
  }

  async updatePayment(
    id: string,
    patch: Partial<SubscriptionPaymentRow>,
  ): Promise<void> {
    await this.adapter.update('subscriptionPayment', { id }, patch as unknown as Record<string, unknown>);
  }

  /** Count payments per status for a subscription (list views). */
  async countPaymentsBySubscription(subscriptionId: string): Promise<{
    total: number;
    captured: number;
  }> {
    const [total, captured] = await Promise.all([
      this.adapter.count('subscriptionPayment', { shopSubscriptionId: subscriptionId }),
      this.adapter.count('subscriptionPayment', {
        shopSubscriptionId: subscriptionId,
        status: 'captured',
      }),
    ]);
    return { total, captured };
  }

  /**
   * ALL subscription payments, newest first, bounded (Phase J analytics:
   * payment success rate + captured-payment lookups). Bounded — the
   * analytics service documents the cap; pagination is a future refinement
   * if volume ever approaches it.
   */
  async listAllPayments(limit = 2000): Promise<SubscriptionPaymentRow[]> {
    return this.adapter.findMany<SubscriptionPaymentRow>(
      'subscriptionPayment',
      {},
      { order: ['createdAt', 'desc'], limit },
    );
  }

  /**
   * Webhook events received since `since`, newest first (Phase J monitoring:
   * the subscriptions-ops section — counts by type, signature-invalid count,
   * latest processing errors). Reads REAL SubscriptionWebhookEvent rows
   * only; nothing here can mutate billing state.
   */
  async listWebhookEventsSince(
    since: Date,
    limit = 500,
  ): Promise<SubscriptionWebhookEventRow[]> {
    return this.adapter.findMany<SubscriptionWebhookEventRow>(
      'subscriptionWebhookEvent',
      { receivedAt: { gte: since } },
      { order: ['receivedAt', 'desc'], limit },
    );
  }

  // ── SubscriptionWebhookEvent (THE DEDUP WALL) ─────────────────────────

  /**
   * Insert a webhook event with UNIQUE(provider, eventId) dedup. Returns
   * { inserted: false } for a duplicate (the caller answers 200 + skip —
   * exactly the PaymentEvent discipline). The pre-check findFirst makes
   * sequential duplicates cheap; the UNIQUE constraint is the authority
   * under concurrency on PostgreSQL.
   */
  async recordWebhookEvent(
    input: Omit<SubscriptionWebhookEventRow, 'id' | 'receivedAt'>,
  ): Promise<{ inserted: boolean; row?: SubscriptionWebhookEventRow }> {
    const existing = await this.adapter.findOne<SubscriptionWebhookEventRow>(
      'subscriptionWebhookEvent',
      { provider: input.provider, eventId: input.eventId },
    );
    if (existing) return { inserted: false, row: existing };
    try {
      const row = await this.adapter.insert<SubscriptionWebhookEventRow>(
        'subscriptionWebhookEvent',
        {
          id: crypto.randomUUID(),
          ...input,
          receivedAt: new Date(),
        } as unknown as Record<string, unknown>,
      );
      return { inserted: true, row };
    } catch (e) {
      if (isUniqueConstraintError(e)) return { inserted: false };
      throw e;
    }
  }

  async markWebhookEvent(
    id: string,
    patch: { processedAt?: Date; processingError?: string | null },
  ): Promise<void> {
    await this.adapter.update(
      'subscriptionWebhookEvent',
      { id },
      patch as unknown as Record<string, unknown>,
    );
  }

  async findWebhookEvent(
    provider: string,
    eventId: string,
  ): Promise<SubscriptionWebhookEventRow | null> {
    return this.adapter.findOne<SubscriptionWebhookEventRow>('subscriptionWebhookEvent', {
      provider,
      eventId,
    });
  }

  // ── SubscriptionInvoice + the number counter ──────────────────────────

  async insertInvoice(
    input: Omit<SubscriptionInvoiceRow, 'id' | 'issuedAt' | 'status' | 'pdfStorageKey'> & {
      status?: string;
    },
  ): Promise<SubscriptionInvoiceRow> {
    return this.adapter.insert<SubscriptionInvoiceRow>('subscriptionInvoice', {
      id: crypto.randomUUID(),
      status: input.status ?? 'issued',
      pdfStorageKey: null, // honest: not rendered until Phase J
      issuedAt: new Date(),
      ...input,
    } as unknown as Record<string, unknown>);
  }

  async listInvoicesByShop(shopId: string): Promise<Array<SubscriptionInvoiceRow & { planKey?: string }>> {
    // Invoices carry no shopId column (they hang off the subscription);
    // resolve the shop's subscriptions first, then their invoices.
    const subs = await this.listByShop(shopId);
    const invoices: Array<SubscriptionInvoiceRow & { planKey?: string }> = [];
    for (const sub of subs) {
      const rows = await this.adapter.findMany<SubscriptionInvoiceRow>(
        'subscriptionInvoice',
        { shopSubscriptionId: sub.id },
        { order: ['issuedAt', 'desc'], limit: 100 },
      );
      for (const r of rows) invoices.push({ ...r, planKey: sub.planKey });
    }
    invoices.sort((a, b) => (subAsTime(b.issuedAt) ?? 0) - (subAsTime(a.issuedAt) ?? 0));
    return invoices;
  }

  /**
   * Allocate the next invoice number for a month: PRN-SUB-YYYYMM-XXXX.
   *
   * Counter discipline (documented in the migration): the monthKey row IS
   * the lock. First allocation of a month INSERTS lastNumber=1 (primary-key
   * arbitration — a concurrent loser catches the unique violation and falls
   * through to the increment path); every later allocation bumps the row
   * atomically (Prisma `increment` — a single atomic UPDATE on PostgreSQL,
   * operator-parity in the in-memory adapter) and re-reads. Concurrent
   * allocations never share a number.
   */
  async allocateInvoiceNumber(now: Date): Promise<string> {
    const monthKey = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const existing = await this.adapter.findOne<{ monthKey: string; lastNumber: number }>(
      'invoiceNumberSequence',
      { monthKey },
    );
    if (!existing) {
      try {
        await this.adapter.insert('invoiceNumberSequence', {
          monthKey,
          lastNumber: 1,
          updatedAt: new Date(),
        });
        return `PRN-SUB-${monthKey}-0001`;
      } catch (e) {
        // Lost the first-insert race (or the in-memory adapter re-ran) —
        // fall through to the increment path.
        if (!isUniqueConstraintError(e)) throw e;
      }
    }
    const updated = await this.adapter.update<{ monthKey: string; lastNumber: number }>(
      'invoiceNumberSequence',
      { monthKey },
      { lastNumber: { increment: 1 }, updatedAt: new Date() },
    );
    const next = updated[0]?.lastNumber ?? (existing ? existing.lastNumber + 1 : 1);
    return `PRN-SUB-${monthKey}-${String(next).padStart(4, '0')}`;
  }
}
