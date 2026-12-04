import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  SubscriptionCheckoutInput,
  SubscriptionCheckoutResult,
  SubscriptionPaymentProvider,
  ProviderSubscriptionState,
} from './provider';
import { SubscriptionProviderUnavailableError } from './provider';

/**
 * RazorpaySubscriptionAdapter (Phase G.2) — recurring billing on Razorpay
 * Subscriptions, following the one-shot `razorpay.adapter.ts` pattern
 * (basic-auth fetch, never logs credentials, fail-closed verification).
 *
 * ── The immutable-Plan problem + the cache design ──────────────────────
 * Razorpay Subscriptions charge the PLAN's amount, and Razorpay Plans are
 * IMMUTABLE — the amount can never be edited. Our price of record comes
 * from the Phase-F PriceQuoteSnapshot (contract/coupon-adjusted, so the
 * same plan+period can legitimately carry many different amounts). We
 * therefore create ONE Razorpay Plan per exact commercial tuple
 *
 *     compositeKey = `${planVersionId}|${billingPeriod}|${amountPaise}|${currency}`
 *
 * and CACHE the mapping in the RazorpayPlanMap table (migration
 * 20261206000000). Cache-miss → create the plan (notes carry the composite
 * key so support can trace a plan back to its commercial tuple) → insert
 * the mapping. The compositeKey IS the primary key, so two concurrent
 * checkouts of the same tuple are arbitrated by the database: one insert
 * wins, the loser catches the unique violation and re-reads the winner's
 * plan id. Plans are never deleted — an archived price simply stops
 * generating new subscriptions.
 *
 * ── Period mapping ─────────────────────────────────────────────────────
 * Razorpay plan periods: daily | weekly | monthly | yearly.
 *   monthly     → monthly,  interval 1
 *   quarterly    → monthly, interval 3
 *   half_yearly  → monthly, interval 6
 *   yearly       → yearly,  interval 1
 * total_count (the number of charges) is capped at a 10-year horizon so
 * the subscription behaves as "renews until cancelled" while remaining a
 * bounded, cancellable mandate (Razorpay has no infinite-count option).
 *
 * ── Webhook signature ──────────────────────────────────────────────────
 * `X-Razorpay-Signature` = HMAC_SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)
 * — verified with timingSafeEqual, exactly like razorpay-webhook.ts.
 * The WEBHOOK secret is a separate Razorpay dashboard value from the key
 * secret; when it is not configured verification returns false (FAIL
 * CLOSED — an unverifiable event is never applied).
 *
 * ── Availability ───────────────────────────────────────────────────────
 * RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET absent → isConfigured() false and
 * createCheckout throws SubscriptionProviderUnavailableError — the
 * checkout route returns 503 and the client falls back to prepaid/manual.
 */

const RZP_API = 'https://api.razorpay.com/v1';

/** Billing period → Razorpay (period, intervalMonths, total_count horizon). */
const PERIOD_MAP: Record<string, { period: 'monthly' | 'yearly'; interval: number }> = {
  monthly: { period: 'monthly', interval: 1 },
  quarterly: { period: 'monthly', interval: 3 },
  half_yearly: { period: 'monthly', interval: 6 },
  yearly: { period: 'yearly', interval: 1 },
};

/** Charges per subscription — a 10-year horizon: "renews until cancelled"
 *  in practice, while staying a bounded mandate (120 monthly charges). */
const TOTAL_COUNT_HORIZON_MONTHS = 120;

/** Platform env credentials (subscription billing is PLATFORM-level — see
 *  the provider.ts header for why this is not shop.paymentCredentials). */
function credentials(): { keyId: string; keySecret: string } | null {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

/** Basic-auth fetch against the Razorpay API. Never logs credentials. */
async function rzpApi(
  method: 'GET' | 'POST',
  path: string,
  c: { keyId: string; keySecret: string },
  body?: unknown,
): Promise<Record<string, unknown>> {
  const auth = Buffer.from(`${c.keyId}:${c.keySecret}`).toString('base64');
  const res = await fetch(`${RZP_API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const json: Record<string, unknown> = await res.json().catch(() => ({}) as Record<string, unknown>);
  const errorDesc = (json as { error?: { description?: string } }).error?.description;
  if (!res.ok) {
    throw new Error(`Razorpay API error: ${errorDesc ?? `HTTP ${res.status}`}`);
  }
  return json;
}

/** The plan-cache table, accessed through the generic adapter (works on
 *  Prisma AND the in-memory test provider). Local import to avoid a module
 *  cycle: the repository module imports the provider seam types. */
async function findPlanMap(
  compositeKey: string,
): Promise<{ razorpayPlanId: string } | null> {
  const { getContainer } = await import('@/lib/container');
  return getContainer().db.findOne<{ razorpayPlanId: string }>('razorpayPlanMap', {
    compositeKey,
  });
}

async function insertPlanMap(compositeKey: string, razorpayPlanId: string): Promise<boolean> {
  const { getContainer } = await import('@/lib/container');
  const { isUniqueConstraintError } = await import('@/lib/db/is-unique-constraint-error');
  try {
    await getContainer().db.insert('razorpayPlanMap', {
      compositeKey,
      razorpayPlanId,
      createdAt: new Date(),
    });
    return true;
  } catch (e) {
    if (isUniqueConstraintError(e)) return false; // concurrent winner — re-read
    throw e;
  }
}

export class RazorpaySubscriptionAdapter implements SubscriptionPaymentProvider {
  readonly provider = 'razorpay' as const;

  isConfigured(): boolean {
    return credentials() !== null;
  }

  async createCheckout(input: SubscriptionCheckoutInput): Promise<SubscriptionCheckoutResult> {
    const c = credentials();
    if (!c) {
      throw new SubscriptionProviderUnavailableError(
        'Razorpay subscription billing is not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET absent). Use the prepaid checkout path.',
        'razorpay',
      );
    }

    const mapping = PERIOD_MAP[input.billingPeriod] ?? PERIOD_MAP.monthly;
    const totalCount = Math.max(
      1,
      Math.ceil(TOTAL_COUNT_HORIZON_MONTHS / mapping.interval / (mapping.period === 'yearly' ? 12 : 1)),
    );
    const compositeKey = `${input.planVersionId}|${input.billingPeriod}|${input.amountPaise}|${input.currency}`;

    // 1. Resolve (or create-on-miss) the immutable Razorpay Plan.
    let planId = (await findPlanMap(compositeKey))?.razorpayPlanId ?? null;
    if (!planId) {
      const plan = await rzpApi('POST', '/plans', c, {
        period: mapping.period,
        interval: mapping.interval,
        item: {
          name: `PRINTELYX ${input.planKey} (${input.billingPeriod})`,
          amount: input.amountPaise, // paise, exactly like our snapshot
          currency: input.currency,
          description: `Printelyx ${input.planKey} subscription, ${input.billingPeriod} billing`,
        },
        notes: { compositeKey, planKey: input.planKey, billingPeriod: input.billingPeriod },
      });
      planId = String(plan.id ?? '');
      if (!planId) throw new Error('Razorpay plan creation returned no id');
      if (!(await insertPlanMap(compositeKey, planId))) {
        // Lost the concurrent-create race — use the winner's plan.
        const winner = await findPlanMap(compositeKey);
        if (winner?.razorpayPlanId) planId = winner.razorpayPlanId;
      }
    }

    // 2. Create the Subscription against the cached plan. OUR subscription
    //    id rides in the notes — the webhook resolves the subscription from
    //    notes (never trusting unverified payload fields beyond lookup).
    const sub = await rzpApi('POST', '/subscriptions', c, {
      plan_id: planId,
      total_count: totalCount,
      quantity: 1,
      customer_notify: 1,
      notes: {
        shopSubscriptionId: input.subscriptionId,
        shopId: input.shopId,
        planKey: input.planKey,
        compositeKey,
      },
    });
    const providerSubscriptionId = String(sub.id ?? '');
    if (!providerSubscriptionId) throw new Error('Razorpay subscription creation returned no id');

    return {
      providerSubscriptionId,
      providerCustomerId: (sub.customer_id as string | undefined) ?? null,
      checkout: {
        kind: 'razorpay',
        keyId: c.keyId, // publishable — safe to hand to Checkout.js
        subscriptionId: providerSubscriptionId,
      },
    };
  }

  async fetchState(providerSubscriptionId: string): Promise<ProviderSubscriptionState> {
    const c = credentials();
    if (!c) return { status: 'unknown', rawStatus: null, currentPeriodEnd: null };
    try {
      const sub = await rzpApi('GET', `/subscriptions/${providerSubscriptionId}`, c);
      const raw = String(sub.status ?? '');
      const status: ProviderSubscriptionState['status'] =
        raw === 'active'
          ? 'active'
          : raw === 'halted' || raw === 'pending'
            ? 'past_due'
            : raw === 'cancelled'
              ? 'canceled'
              : raw === 'completed'
                ? 'expired'
                : raw === 'created' || raw === 'authenticated' || raw === 'paused'
                  ? 'paused'
                  : 'unknown';
      const endAt = sub.current_end != null ? new Date(Number(sub.current_end) * 1000) : null;
      return { status, rawStatus: raw, currentPeriodEnd: endAt };
    } catch {
      // Timeout / network / API error — NEVER guess. Reconciliation leaves
      // local state untouched and retries next cron tick.
      return { status: 'unknown', rawStatus: null, currentPeriodEnd: null };
    }
  }

  verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    // FAIL-CLOSED: no secret configured → nothing can be verified.
    if (!secret || !signature) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  async cancelAtCycleEnd(providerSubscriptionId: string): Promise<boolean> {
    const c = credentials();
    if (!c) return false;
    try {
      // cancel_at_cycle_end=1 → the customer keeps the paid period, the
      // mandate stops renewing; Razorpay fires subscription.cancelled at
      // cycle end (our webhook flips the local row to 'canceled').
      await rzpApi('POST', `/subscriptions/${providerSubscriptionId}/cancel`, c, {
        cancel_at_cycle_end: 1,
      });
      return true;
    } catch {
      return false;
    }
  }

  async resume(providerSubscriptionId: string): Promise<boolean> {
    const c = credentials();
    if (!c) return false;
    try {
      // Razorpay can resume a subscription cancelled within the current
      // cycle (POST /subscriptions/:id with status update). Best-effort.
      await rzpApi('POST', `/subscriptions/${providerSubscriptionId}`, c, {
        status: 'active',
      });
      return true;
    } catch {
      return false;
    }
  }
}
