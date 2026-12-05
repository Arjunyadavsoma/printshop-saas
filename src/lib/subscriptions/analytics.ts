import { z } from 'zod';
import { repos } from '@/lib/repositories';
import { isOccupying, subAsTime } from './billing/subscription.repository';
import type { CouponRow } from './promotions.repository';

/**
 * Subscription analytics service (Phase J.1) — REAL-ROWS-ONLY metric
 * derivations for the admin analytics surface
 * (GET /api/v1/admin/analytics/subscriptions, permission `analytics.read`).
 *
 * ── THE CONTRACT (docs/ecosystem/05-ADMIN-UX-SPEC §2 + §3) ───────────────
 *   1. ZERO FABRICATED DATA. Every number is derived from persisted rows
 *      (ShopSubscription / SubscriptionPayment / Coupon / CouponRedemption
 *      / PriceQuoteSnapshot / AuditLog). When the input rows do not exist,
 *      the section reports zeros AND `dataAvailable: false` — an honest
 *      "no data yet", never a plausible-looking fake number.
 *   2. EVERY METRIC CARRIES ITS METHODOLOGY. Each block below states the
 *      formula, the input rows, the window, and the caveats — and the API
 *      envelope ships a one-line formula string per metric in a
 *      `methodology` block so the API is self-documenting.
 *   3. INTEGER PAISE. All money is integer paise; normalization floors at
 *      integer paise (see MRR). No floats in the money math.
 *
 * ── INPUT BOUNDS (documented, honest) ────────────────────────────────────
 * The service reads bounded lists (subscriptions ≤ 5000, payments ≤ 2000,
 * redemptions ≤ 2000, snapshots ≤ 5000, coupons ≤ 500, audit
 * 'subscription.*' ≤ 2000 newest). Beyond a cap the metric silently
 * under-counts — the caps are 100–1000× the current installed base;
 * pagination is the future refinement if volume ever approaches them.
 */

// ── Window parameter ──────────────────────────────────────────────────────

/**
 * The rolling window (days) for churn + payment-success-rate. Bounds 1–90:
 * one day is the finest honest resolution the row dates carry; 90 days is
 * the longest window that stays meaningful while the platform is young
 * (longer windows would mostly measure "before subscriptions existed").
 */
export const AnalyticsWindowSchema = z.coerce
  .number()
  .int('window must be a whole number of days')
  .min(1, 'window must be at least 1 day')
  .max(90, 'window must be at most 90 days');

export type AnalyticsWindowInput = z.infer<typeof AnalyticsWindowSchema>;

export const DEFAULT_WINDOW_DAYS = 30;

// ── Report shape ──────────────────────────────────────────────────────────

export interface SubscriptionAnalyticsCouponRow {
  couponId: string;
  code: string;
  status: string;
  /** CouponRedemption rows for this coupon (all time). */
  redemptions: number;
  /** Σ amountPaise of OCCUPYING subscriptions created from snapshots that
   *  carried this coupon (current run-rate attribution — see methodology). */
  attributedAmountPaise: number;
}

export interface SubscriptionAnalyticsReport {
  /** Rolling window (days) used by churn + payment success rate. */
  windowDays: number;
  revenue: {
    mrrPaise: number;
    arrPaise: number;
    /** MRR ÷ occupying subscribers (0 when none — flagged dataAvailable). */
    arpuPaise: number;
    dataAvailable: boolean;
  };
  subscribers: {
    /** Occupying = trialing|active|past_due|grace (holds the shop slot). */
    occupyingCount: number;
    activeCount: number;
    trialingCount: number;
    /** Occupying subscribers per plan key. */
    byPlan: Array<{ planKey: string; count: number }>;
    /** ALL subscription rows per status (paused/canceled/expired included). */
    byStatus: Array<{ status: string; count: number }>;
    dataAvailable: boolean;
  };
  churn: {
    /** Subscriptions with status canceled|expired and endedAt in window. */
    churned: number;
    /** occupying-at-window-start approximation + churned (see methodology). */
    denominator: number;
    /** churned ÷ denominator, 0 when denominator is 0 (flagged). */
    rate: number;
    dataAvailable: boolean;
  };
  trialConversion: {
    trialingNow: number;
    /** Currently trialing ∪ audit-proven left-trial rows (methodology). */
    everTrialed: number;
    /** everTrialed rows now active-or-beyond WITH a captured payment. */
    converted: number;
    conversionRate: number;
    dataAvailable: boolean;
  };
  payments: {
    /** SubscriptionPayments with createdAt in window. */
    captured: number;
    failed: number;
    /** captured ÷ (captured + failed); created/authorized/refunded excluded. */
    successRate: number;
    dataAvailable: boolean;
  };
  coupons: {
    rows: SubscriptionAnalyticsCouponRow[];
    dataAvailable: boolean;
  };
  /** One-line formula per metric — the self-documenting API block. */
  methodology: Record<string, string>;
}

// ── Helpers ───────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * MRR NORMALIZATION (documented rounding): amountPaise of a subscription is
 * the CHARGE for its whole billing period; MRR needs the monthly fraction.
 *   monthly → amount; quarterly → floor(amount/3);
 *   half_yearly → floor(amount/6); yearly → floor(amount/12).
 * Math.floor keeps the fraction at INTEGER paise and rounds DOWN — any
 * fractional paise belongs to the platform's conservative side, the same
 * direction the Phase-F resolver floors percent discounts. Normalization
 * happens per subscription and the SUM is over the normalized values
 * ("sum AFTER normalization"), so total MRR is a sum of integers.
 * Unknown periods normalize as monthly (defensive; the zod catalogue enum
 * makes them impossible at write time).
 */
function normalizeToMonthlyPaise(amountPaise: number, billingPeriod: string): number {
  switch (billingPeriod) {
    case 'quarterly':
      return Math.floor(amountPaise / 3);
    case 'half_yearly':
      return Math.floor(amountPaise / 6);
    case 'yearly':
      return Math.floor(amountPaise / 12);
    case 'monthly':
    default:
      return amountPaise;
  }
}

/** Statuses that count as "progressed out of trial" (active-or-beyond). */
const POST_TRIAL_STATUSES = ['active', 'past_due', 'grace', 'canceled', 'expired'];

/** Lifecycle audit actions whose metadata.before.status identifies the
 * status a subscription LEFT (written by applySubscriptionTransition on
 * every APPLIED transition — see billing/lifecycle.ts). */
const SUBSCRIPTION_AUDIT_ACTIONS = [
  'subscription.charged',
  'subscription.payment.failed',
  'subscription.halted',
  'subscription.cancelled',
  'subscription.completed',
] as const;

// ── The service ───────────────────────────────────────────────────────────

export interface ComputeAnalyticsOptions {
  windowDays?: AnalyticsWindowInput;
  now?: Date;
}

export async function computeSubscriptionAnalytics(
  opts: ComputeAnalyticsOptions = {},
): Promise<SubscriptionAnalyticsReport> {
  const now = opts.now ?? new Date();
  const windowDays = opts.windowDays ?? DEFAULT_WINDOW_DAYS;
  const windowStartMs = now.getTime() - windowDays * DAY_MS;

  // ── Load REAL rows (bounded — see module header) ──────────────────────
  const [subs, payments, coupons, redemptions, snapshots, auditPage] = await Promise.all([
    repos.subscriptions.listAll(5000),
    repos.subscriptions.listAllPayments(2000),
    repos.promotions.listCoupons(),
    repos.promotions.listAllRedemptions(2000),
    repos.promotions.listAllSnapshots(5000),
    repos.audit.listPage({ actionPrefix: 'subscription.', limit: 2000, offset: 0 }),
  ]);

  const occupying = subs.filter((s) => isOccupying(s.status));

  // ── MRR / ARR / ARPU ──────────────────────────────────────────────────
  //
  // METHODOLOGY
  //   input rows : ShopSubscription (ALL, capped 5000)
  //   population : OCCUPYING statuses = trialing | active | past_due |
  //                grace (the statuses that hold the shop's single
  //                commercial slot and whose entitlements are live).
  //   MRR        : Σ over occupying subscriptions of
  //                normalizeToMonthlyPaise(amountPaise, billingPeriod)
  //                (monthly = amount; quarterly = floor(amount/3);
  //                half_yearly = floor(amount/6); yearly = floor(/12);
  //                sum AFTER normalization).
  //   CAVEAT (deliberate): past_due subscriptions stay in MRR until grace
  //                elapses and the row expires — this matches the
  //                ENTITLEMENT reality (the shop keeps paid features
  //                through currentPeriodEnd + the 7-day grace window, so
  //                the revenue is not yet lost). When the aging sweep
  //                expires the row it drops out of both MRR and the
  //                occupying count the same tick. paused (pre-activation)
  //                and terminal rows never count.
  //   ARR        : MRR × 12 (integer paise, no further rounding).
  //   ARPU       : floor(MRR ÷ occupyingCount) — the SAME population MRR
  //                sums over (dividing by status='active' alone would
  //                inflate ARPU for every trialing/past_due shop). 0 when
  //                occupyingCount is 0 (dataAvailable=false).
  const mrrPaise = occupying.reduce(
    (acc, s) => acc + normalizeToMonthlyPaise(s.amountPaise, s.billingPeriod),
    0,
  );
  const occupyingCount = occupying.length;

  // ── ACTIVE SUBSCRIBERS — by plan key + by status ──────────────────────
  //
  // METHODOLOGY
  //   input rows : ShopSubscription (ALL, capped 5000)
  //   byPlan     : occupying rows grouped by planKey (which plans actually
  //                hold subscriber slots right now).
  //   byStatus   : ALL rows grouped by status — the honest full
  //                distribution including paused (pre-activation
  //                checkouts) and terminal canceled/expired, so the admin
  //                sees churn residue too.
  //   trialing   : occupying rows with status='trialing'.
  const byPlanMap = new Map<string, number>();
  for (const s of occupying) byPlanMap.set(s.planKey, (byPlanMap.get(s.planKey) ?? 0) + 1);
  const byStatusMap = new Map<string, number>();
  for (const s of subs) byStatusMap.set(s.status, (byStatusMap.get(s.status) ?? 0) + 1);

  // ── CHURN (window, default 30d) ───────────────────────────────────────
  //
  // METHODOLOGY
  //   window     : [now − windowDays, now] on endedAt.
  //   numerator  : subscriptions with status ∈ {canceled, expired} whose
  //                endedAt falls inside the window ("churned in window").
  //                The UPPER BOUND is load-bearing: a cancel-at-period-end
  //                row carries a FUTURE endedAt (= currentPeriodEnd — the
  //                entitlements ride to the boundary), so it counts as
  //                churned only once endedAt has actually passed.
  //   denominator: (occupying-at-window-start approximation) + churned,
  //                where occupying-at-window-start ≈ currently-occupying
  //                rows whose startedAt ≤ window start. Status history is
  //                NOT persisted (no status-at-timestamp table), so "who
  //                was occupying when the window opened" is reconstructed
  //                from the CURRENT status + start date — the standard
  //                customer-churn-over-a-window proxy, not a cohort-exact
  //                measure. HONEST LIMITS, stated:
  //                  (a) a subscription that both started AND ended inside
  //                      the window appears in the numerator AND (via the
  //                      "+ churned" term) the denominator;
  //                  (b) a row that was pre-activation 'paused' at window
  //                      start and later canceled is counted as churned;
  //                  (c) a shop that churned and re-subscribed inside the
  //                      window counts as churned AND occupies again.
  //   rate       : churned ÷ denominator (0–1). 0 with dataAvailable=false
  //                when the denominator is 0 — no fake churn number.
  const churned = subs.filter((s) => {
    if (s.status !== 'canceled' && s.status !== 'expired') return false;
    const ended = subAsTime(s.endedAt);
    return ended !== null && ended >= windowStartMs && ended <= now.getTime();
  });
  const occupyingAtStartApprox = occupying.filter((s) => {
    const started = subAsTime(s.startedAt);
    return started !== null && started <= windowStartMs;
  }).length;
  const churnDenominator = occupyingAtStartApprox + churned.length;

  // ── TRIAL CONVERSION (v1 — documented approximation) ──────────────────
  //
  // METHODOLOGY
  //   The v1 schema has NO trialStart column and NO lifecycle event records
  //   ENTERING 'trialing' (checkout creates 'paused'; no production path
  //   creates 'trialing' rows yet — trials are not wired to checkout). The
  //   "ever trialed" population is therefore reconstructed from the two
  //   REAL durable signals:
  //     a) subscriptions currently in trial: status = 'trialing';
  //     b) subscriptions that LEFT trial: the AUDIT TRAIL proves the
  //        transition — every APPLIED lifecycle transition writes an audit
  //        row (action 'subscription.charged' | 'subscription.payment.failed'
  //        | 'subscription.halted' | 'subscription.cancelled' |
  //        'subscription.completed', entityType 'shopSubscription') whose
  //        metadata.before.status is the status LEFT BEHIND. Rows with
  //        before.status = 'trialing' are exactly the trialing→X exits.
  //   everTrialed = (a) ∪ (b).
  //   converted   = everTrialed rows whose CURRENT status is
  //                 active-or-beyond (active|past_due|grace|canceled|
  //                 expired) AND that have ≥1 CAPTURED SubscriptionPayment
  //                 (proof the trial turned into money — a canceled-before-
  //                 charging trial does not convert).
  //   rate        : converted ÷ everTrialed. dataAvailable=false when
  //                 everTrialed = 0 — today that is the honest steady
  //                 state until trials are wired to checkout.
  //   FUTURE REFINEMENT (documented, not fabricated): a durable trialStart
  //   column or a 'trial.started' lifecycle event makes this cohort-exact.
  const trialingNowRows = subs.filter((s) => s.status === 'trialing');
  const leftTrialIds = new Set<string>();
  for (const entry of auditPage.entries) {
    if (entry.entityType !== 'shopSubscription') continue;
    if (!(SUBSCRIPTION_AUDIT_ACTIONS as readonly string[]).includes(entry.action)) continue;
    const before = (entry.metadata as { before?: { status?: unknown } } | null)?.before;
    if (before && typeof before === 'object' && (before as { status?: unknown }).status === 'trialing') {
      leftTrialIds.add(entry.entityId);
    }
  }
  const capturedSubIds = new Set(
    payments.filter((p) => p.status === 'captured').map((p) => p.shopSubscriptionId),
  );
  const subById = new Map(subs.map((s) => [s.id, s]));
  const everTrialedIds = new Set<string>([
    ...trialingNowRows.map((s) => s.id),
    ...leftTrialIds,
  ]);
  let converted = 0;
  for (const id of everTrialedIds) {
    const row = subById.get(id);
    if (!row) continue; // audit references a purged row — not countable
    if (!POST_TRIAL_STATUSES.includes(row.status)) continue;
    if (!capturedSubIds.has(id)) continue;
    converted += 1;
  }

  // ── PAYMENT SUCCESS RATE (window) ─────────────────────────────────────
  //
  // METHODOLOGY
  //   input rows : SubscriptionPayment with createdAt ≥ window start
  //                (lower-bounded only: a payment row's createdAt can never
  //                legitimately be in the future, and rows written during
  //                the computation — milliseconds after the request's `now`
  //                — belong to the window; an upper bound would make the
  //                metric depend on query timing).
  //   captured   : status = 'captured' (money received).
  //   failed     : status = 'failed' (dunning record — a charge attempt
  //                that did not pay).
  //   EXCLUDED   : 'created' (checkout pending — outcome unknown),
  //                'authorized' (mandate approved, not yet captured) and
  //                'refunded' (post-settlement correction, not an attempt
  //                outcome): the success rate measures ATTEMPT OUTCOMES,
  //                and an in-flight or reversed payment is neither a
  //                success nor a failure of the attempt.
  //   rate       : captured ÷ (captured + failed). dataAvailable=false
  //                when captured+failed = 0.
  const windowPayments = payments.filter((p) => {
    const t = subAsTime(p.createdAt);
    return t !== null && t >= windowStartMs;
  });
  const capturedInWindow = windowPayments.filter((p) => p.status === 'captured').length;
  const failedInWindow = windowPayments.filter((p) => p.status === 'failed').length;
  const attempts = capturedInWindow + failedInWindow;

  // ── COUPON PERFORMANCE ────────────────────────────────────────────────
  //
  // METHODOLOGY
  //   redemptions : COUNT(CouponRedemption rows) per coupon (all time — a
  //                redemption is consumed at SNAPSHOT time by design
  //                (Phase F), so an abandoned quote that was swept
  //                released its row and does not count; a consumed one is
  //                permanent history).
  //   attributed revenue : Σ amountPaise of OCCUPYING subscriptions
  //                created from a PriceQuoteSnapshot whose couponId = the
  //                coupon (subscription.priceSnapshotId → snapshot.couponId).
  //                This is the CURRENT RUN-RATE attribution (what those
  //                shops are billed now), NOT lifetime captured revenue —
  //                v1 keeps it cheap and honest; a lifetime-captured view
  //                needs payment→snapshot tracing (future refinement).
  //   dataAvailable=false when there are no redemption rows at all.
  const redemptionsByCoupon = new Map<string, number>();
  for (const r of redemptions) {
    redemptionsByCoupon.set(r.couponId, (redemptionsByCoupon.get(r.couponId) ?? 0) + 1);
  }
  // snapshotIds by coupon → sum occupying subscription amounts per coupon.
  const snapshotIdsByCoupon = new Map<string, Set<string>>();
  for (const snap of snapshots) {
    if (!snap.couponId) continue;
    const set = snapshotIdsByCoupon.get(snap.couponId) ?? new Set<string>();
    set.add(snap.id);
    snapshotIdsByCoupon.set(snap.couponId, set);
  }
  const attributedPaiseByCoupon = new Map<string, number>();
  for (const s of occupying) {
    for (const [couponId, snapshotIds] of snapshotIdsByCoupon) {
      if (!snapshotIds.has(s.priceSnapshotId)) continue;
      attributedPaiseByCoupon.set(
        couponId,
        (attributedPaiseByCoupon.get(couponId) ?? 0) + s.amountPaise,
      );
    }
  }
  const couponRows: SubscriptionAnalyticsCouponRow[] = (coupons as CouponRow[])
    .map((c) => ({
      couponId: c.id,
      code: c.code,
      status: c.status,
      redemptions: redemptionsByCoupon.get(c.id) ?? 0,
      attributedAmountPaise: attributedPaiseByCoupon.get(c.id) ?? 0,
    }))
    .sort(
      (a, b) => b.redemptions - a.redemptions || b.attributedAmountPaise - a.attributedAmountPaise,
    );
  const totalRedemptions = redemptions.length;

  // ── Assemble ──────────────────────────────────────────────────────────
  return {
    windowDays,
    revenue: {
      mrrPaise,
      arrPaise: mrrPaise * 12,
      arpuPaise: occupyingCount > 0 ? Math.floor(mrrPaise / occupyingCount) : 0,
      dataAvailable: occupyingCount > 0,
    },
    subscribers: {
      occupyingCount,
      activeCount: occupying.filter((s) => s.status === 'active').length,
      trialingCount: trialingNowRows.length,
      byPlan: Array.from(byPlanMap.entries())
        .map(([planKey, count]) => ({ planKey, count }))
        .sort((a, b) => b.count - a.count),
      byStatus: Array.from(byStatusMap.entries())
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count),
      dataAvailable: subs.length > 0,
    },
    churn: {
      churned: churned.length,
      denominator: churnDenominator,
      rate: churnDenominator > 0 ? churned.length / churnDenominator : 0,
      dataAvailable: churnDenominator > 0,
    },
    trialConversion: {
      trialingNow: trialingNowRows.length,
      everTrialed: everTrialedIds.size,
      converted,
      conversionRate: everTrialedIds.size > 0 ? converted / everTrialedIds.size : 0,
      dataAvailable: everTrialedIds.size > 0,
    },
    payments: {
      captured: capturedInWindow,
      failed: failedInWindow,
      successRate: attempts > 0 ? capturedInWindow / attempts : 0,
      dataAvailable: attempts > 0,
    },
    coupons: {
      rows: couponRows,
      dataAvailable: totalRedemptions > 0,
    },
    // Self-documenting API: one-line formula per metric (mirrors the block
    // comments above — keep the two in sync when a formula changes).
    methodology: {
      mrr:
        'MRR (paise) = Σ over occupying subscriptions (trialing|active|past_due|grace) of amountPaise normalized to monthly (monthly=amount, quarterly=floor(/3), half_yearly=floor(/6), yearly=floor(/12); summed AFTER normalization). past_due counted until grace elapses (matches entitlement reality); paused/terminal never count.',
      arr: 'ARR (paise) = MRR × 12.',
      arpu:
        'ARPU (paise) = floor(MRR ÷ occupying subscriber count) — same population MRR sums over; 0 when there are no occupying subscribers.',
      activeSubscribers:
        'Occupying subscribers = ShopSubscription rows with status IN (trialing, active, past_due, grace); byPlan groups those rows by planKey; byStatus groups ALL rows by status (paused/canceled/expired included, honestly).',
      churn:
        `Churn rate = subscriptions with status IN (canceled, expired) AND endedAt in the last ${windowDays}d ÷ (occupying-at-window-start approximation + churned). Occupying-at-window-start ≈ currently-occupying rows with startedAt ≤ window start (status history is not persisted — documented proxy, not cohort-exact).`,
      trialConversion:
        'Trial conversion = converted ÷ everTrialed. everTrialed = currently-trialing rows ∪ subscriptions whose audit trail shows an applied lifecycle transition FROM status=trialing (metadata.before.status). converted = everTrialed rows now active-or-beyond (active|past_due|grace|canceled|expired) with ≥1 captured SubscriptionPayment. v1 approximation — no trialStart column exists.',
      paymentSuccessRate:
        `Payment success rate = captured ÷ (captured + failed) SubscriptionPayments with createdAt in the last ${windowDays}d. created/authorized/refunded excluded (in-flight or post-settlement, not attempt outcomes).`,
      couponPerformance:
        'Redemptions = COUNT(CouponRedemption rows) per coupon (all time; swept/abandoned quotes released their rows by design). Attributed revenue (paise) = Σ amountPaise of occupying subscriptions whose priceSnapshotId maps to a PriceQuoteSnapshot with that couponId — current run-rate attribution, not lifetime captured revenue.',
      dataAvailability:
        'dataAvailable=false marks sections whose input rows are absent — the API returns zeros there and NEVER fabricates numbers.',
    },
  };
}
