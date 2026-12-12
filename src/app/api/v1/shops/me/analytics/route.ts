import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { ORDER_STATUSES, type OrderStatus } from '@platform/core/domain';
import { formatINRFromPaise } from '@platform/utils';
import { getZonedDayBounds } from '@/lib/utils/timezone';

/** GET /api/v1/shops/me/analytics — revenue, status mix, popular settings.
 * Requires 'analytics' entitlement (starter plan or higher).
 *
 * Audit fixes (2026-12, shopkeeper-analytics correctness):
 *
 *  - NO SILENT ROW CAP. The old route fetched the newest 200 orders
 *    (listByShop's pagination slice) and derived EVERY number from that
 *    slice, so a busy shop's revenue/counts silently ignored everything
 *    older. Counts are now exact repository COUNT queries, and revenue +
 *    time buckets come from a full-history paginated scan — every order is
 *    seen, memory stays bounded to one page at a time.
 *
 *  - TIMEZONE-CORRECT BUCKETS. Peak-hour and daily buckets are computed in
 *    the SHOP's timezone (product default Asia/Kolkata), the same zone the
 *    dashboard's isToday() and the daily-report route already use. The old
 *    `createdAt.getUTCHours()` bucketing put every Kolkata order 5h30m off
 *    its real hour-of-day.
 *
 *  - `dailyRevenue` (NEW, additive — existing consumers unaffected): the
 *    last 7 tz-local days of paid revenue + order counts, zero-filled,
 *    oldest → newest. Feeds the dashboard's "Last 7 days" trend card.
 *
 * Amounts are integer paise everywhere — never floats.
 */

/* ── Tuning constants ─────────────────────────────────────────────────── */

/**
 * Orders fetched per page during the full-history scan. Whole rows are
 * materialised per page and dropped as soon as the page is folded into the
 * aggregates, so memory stays O(page) no matter how far back a shop's
 * history reaches (the adapter's findMany has no column projection — full
 * rows are what the repository hands back).
 */
const SCAN_PAGE_SIZE = 500;

/**
 * Defensive upper bound on scan pages (500 × 400 = 200,000 orders — years
 * of even a very busy shop at thousands of orders/month). Only reachable
 * if an adapter misbehaves; the guard exists so a broken findMany can
 * never spin the route forever, and it WARNS loudly instead of silently
 * truncating. The COUNT-based numbers stay exact regardless.
 */
const MAX_SCAN_PAGES = 400;

/** Days covered by `dailyRevenue` (the dashboard's "Last 7 days" card). */
const TREND_DAYS = 7;

/**
 * Paid orders whose files feed the `popular` print-settings mix. The scan
 * is newest-first, so this is the MOST RECENT paid slice — the same window
 * the endpoint has always reported (the old code filtered paid orders out
 * of its newest-200 fetch).
 */
const POPULAR_WINDOW = 200;

/**
 * The product timezone — the zone every calendar bucket below is computed
 * in. Shops can override it via their profile; an invalid stored zone
 * falls back to this default instead of 500-ing every dashboard load.
 */
const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/* ── Revenue definition ───────────────────────────────────────────────── */

/**
 * Statuses that count as COLLECTED revenue — payment was verified AND the
 * money has not been returned. This is the post-payment lifecycle (everything
 * from `paid` onwards) minus `refunded`.
 *
 * Audit fix 2026-12 (revenue correctness / C1): the old definition was
 * `status !== 'cancelled' && status !== 'awaiting_payment'`, which counted
 * `refunded` (money returned to the customer), `failed`, `expired` and
 * `payment_submitted` (customer-submitted but NOT yet verified) as paid
 * revenue. That inflated `revenue.totalPaise` and `dailyRevenue` relative to
 * the dashboard's own `collectedTodayPaise` (`paidAt != null && status !=
 * 'refunded'`) and the reports page's `PAID_STATUSES` — three divergent
 * "paid" definitions across the codebase. This single set is now the source
 * of truth for both `paidCount` and the revenue scan, so the headline number,
 * the 7-day trend and the paid-order count all agree.
 *
 * `draft` is pre-checkout; `awaiting_payment`/`payment_submitted` are
 * pre-verification; `cancelled`/`failed`/`expired` never reached a verified
 * payment; `refunded` reached one but the money was returned. None of these
 * are collected revenue.
 */
const COLLECTED_STATUSES: readonly OrderStatus[] = [
  'paid',
  'queued',
  'printing',
  'partially_printed',
  'ready',
  'collected',
  'paid_on_pickup',
];
const COLLECTED_STATUS_SET: ReadonlySet<OrderStatus> = new Set(COLLECTED_STATUSES);

/* ── Timezone helpers ─────────────────────────────────────────────────── */

/**
 * Coerce a row's `createdAt` (typed Date, but an in-memory adapter can
 * hand back an ISO string after serialisation) to a real Date before
 * bucketing — one defensive touch, cost-free for real Dates.
 */
function asDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(value as string | number);
}

/**
 * Resolve the analytics timezone: the shop's stored zone when it is a
 * valid IANA name, else the product default. Constructing a formatter is
 * the cheapest full validity check (RangeError on bad zones).
 */
function resolveTimezone(stored: string | null | undefined): string {
  const candidate = (stored ?? '').trim() || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Hour-of-day (0–23) in `tz`. ONE shared formatter is created per request
 * and reused for the whole scan — Intl.DateTimeFormat construction is the
 * expensive part, formatting is not.
 */
function makeLocalHourFormatter(tz: string): (at: Date) => number {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false });
  return (at: Date) => {
    const hour = Number.parseInt(fmt.format(at), 10);
    // Some engines print midnight as "24" in hour12:false mode.
    return Number.isNaN(hour) ? 0 : hour % 24;
  };
}

/**
 * tz-local calendar date as YYYY-MM-DD. en-CA yields ISO-shaped dates —
 * the same trick the dashboard's isToday() and src/lib/utils/timezone use,
 * so keys are directly comparable with getZonedDayBounds() inputs.
 */
function makeLocalDayKeyFormatter(tz: string): (at: Date) => string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (at: Date) => fmt.format(at);
}

/**
 * The last `n` tz-local calendar days, oldest → newest. Walks back HOURLY
 * from now collecting distinct day keys: a fixed 24h step can land on the
 * same calendar day (or skip one) in DST-observing zones, an hourly step
 * never does. Bounded by n × 48h of walking — trivially cheap.
 */
function lastNDayKeys(tz: string, n: number): string[] {
  const dayKeyOf = makeLocalDayKeyFormatter(tz);
  const keys: string[] = [];
  const seen = new Set<string>();
  const newest = Date.now();
  const maxWalkMs = n * 48 * 60 * 60 * 1000;
  for (
    let cursor = newest;
    keys.length < n && newest - cursor <= maxWalkMs;
    cursor -= 60 * 60 * 1000
  ) {
    const key = dayKeyOf(new Date(cursor));
    if (!seen.has(key)) {
      seen.add(key);
      keys.unshift(key); // unshift → oldest ends up first
    }
  }
  return keys;
}

export const GET = withAuth(async (_req, _ctx, principal) => {
  const shop = await repos.shops.getByOwner(principal.userId);
  const { requireEntitlement } = await import('@/lib/api/entitlements');
  await requireEntitlement(shop.id, 'analytics');

  // The shop's timezone (product default Asia/Kolkata) — every calendar
  // bucket below (peak-hour histogram, daily trend) is computed in THIS
  // zone, mirroring how the dashboard's isToday() and the daily-report
  // route already read wall-clock time.
  const tz = resolveTimezone(shop.timezone);

  // ── 1. Exact counts — repository COUNT queries, immune to any row cap ──
  // One cheap indexed COUNT per status (plus the total), run concurrently.
  // This is the aggregate-at-the-database-layer fix for the audit's
  // "silent 200-order cap": the numbers below can no longer stop at the
  // newest 200 orders no matter how busy the shop gets.
  const [totalCount, ...perStatus] = await Promise.all([
    repos.orders.countByShop(shop.id),
    ...ORDER_STATUSES.map((status) => repos.orders.countByShop(shop.id, status)),
  ]);
  const byStatus = ORDER_STATUSES.reduce(
    (acc, s, i) => {
      acc[s] = perStatus[i];
      return acc;
    },
    {} as Record<OrderStatus, number>,
  );
  // "Collected" = orders whose payment was verified and not returned.
  // Derived arithmetically from the exact per-status COUNTs (the status enum
  // partitions all rows) using COLLECTED_STATUSES — no order fetch needed, so
  // this stays exact even if the revenue scan below ever hits its defensive
  // MAX_SCAN_PAGES guard. See COLLECTED_STATUSES for the audit rationale.
  const paidCount = COLLECTED_STATUSES.reduce((sum, s) => sum + (byStatus[s] ?? 0), 0);

  // ── 2. Full-history scan (paginated) — revenue + time buckets ─────────
  // The DatabaseAdapter contract is CRUD + count (no SUM / GROUP BY
  // primitive the route could call through `repos`), so the revenue sum and
  // the time buckets are reduced in JS from pages pulled through the
  // repository, newest first. Paging — rather than one giant take: — keeps
  // memory bounded to a single page: rows are dropped the moment each page
  // is folded into the aggregates below. Offset pagination can drift by a
  // row if an order is created or cancelled mid-scan; for dashboard
  // analytics that sub-row noise is immaterial (and strictly better than
  // the old silent 200-row cliff).
  const hourOf = makeLocalHourFormatter(tz);
  const dayKeyOf = makeLocalDayKeyFormatter(tz);
  // The 7 calendar days (oldest → newest) the trend covers, as tz-local
  // YYYY-MM-DD keys, pre-zero-filled so gap days render as honest zeros.
  const trendKeys = lastNDayKeys(tz, TREND_DAYS);
  const trend = new Map<string, { revenuePaise: number; orders: number }>(
    trendKeys.map((key) => [key, { revenuePaise: 0, orders: 0 }]),
  );
  // Cheap UTC pre-filter: rows older than the start of the oldest trend
  // day skip the (comparatively costly) day-key formatting entirely — only
  // the hour bucket runs for historical rows.
  const trendWindowStart = getZonedDayBounds(trendKeys[0], tz).start.getTime();

  // Peak-hour histogram: index = tz-LOCAL hour-of-day (audit fix — the old
  // getUTCHours() bucketing shifted every Kolkata order by 5h30m).
  const hours = new Array(24).fill(0) as number[];
  let revenuePaise = 0; // integer paise, never float
  const recentPaidOrderIds: string[] = [];

  for (let page = 0; page < MAX_SCAN_PAGES; page++) {
    const orders = await repos.orders.listByShop(shop.id, {
      limit: SCAN_PAGE_SIZE,
      offset: page * SCAN_PAGE_SIZE,
    });
    for (const o of orders) {
      const created = asDate(o.createdAt);
      // Every order (not just paid ones) answers "when is the shop busy".
      hours[hourOf(created)] += 1;
      // Collected revenue only (audit fix C1) — same set as `paidCount`
      // above, so revenue, dailyRevenue and the paid-order count all agree.
      const isPaid = COLLECTED_STATUS_SET.has(o.status as OrderStatus);
      if (!isPaid) continue;
      revenuePaise += o.totalAmountPaise;
      // Newest-first scan → the first POPULAR_WINDOW paid ids collected are
      // the most recent paid orders (the slice the settings mix reports).
      if (recentPaidOrderIds.length < POPULAR_WINDOW) recentPaidOrderIds.push(o.id);
      if (created.getTime() >= trendWindowStart) {
        const bucket = trend.get(dayKeyOf(created));
        if (bucket) {
          bucket.revenuePaise += o.totalAmountPaise;
          bucket.orders += 1;
        }
      }
    }
    if (orders.length < SCAN_PAGE_SIZE) break; // short page → scan complete
    if (page === MAX_SCAN_PAGES - 1) {
      // Loud, not silent — see MAX_SCAN_PAGES. The COUNT-based numbers
      // above stay exact even when this guard ever fires.
      console.warn(
        `[analytics] shop ${shop.id}: full-history scan stopped at the ${MAX_SCAN_PAGES}-page guard ` +
          `(${MAX_SCAN_PAGES * SCAN_PAGE_SIZE} orders) — revenue/trend cover the newest slice only.`,
      );
    }
  }

  // ── 3. Popular settings across all files in the recent paid orders ────
  // BATCH: fetch all files for the window in a SINGLE query (was N+1 — up
  // to 200 sequential findByOrder calls per dashboard refresh, measured at
  // ~50 queries on the demo dataset). Note the file repository itself pages
  // this read, so the mix is a recent-activity signal rather than an
  // all-time census — unchanged by this route's fix (that bound lives in
  // FileRepository.findByOrderIds).
  const fileAgg = { color: 0, bw: 0, duplex: 0, simplex: 0, a4: 0, a3: 0, other: 0 };
  if (recentPaidOrderIds.length > 0) {
    const filesByOrder = await repos.files.findByOrderIds(recentPaidOrderIds);
    for (const files of filesByOrder.values()) {
      for (const f of files) {
        if (f.colorMode === 'color') fileAgg.color++; else fileAgg.bw++;
        if (f.duplex) fileAgg.duplex++; else fileAgg.simplex++;
        if (f.paperSize === 'a4') fileAgg.a4++; else if (f.paperSize === 'a3') fileAgg.a3++; else fileAgg.other++;
      }
    }
  }

  // Peak hour = the busiest tz-local bucket. Null when the shop has no
  // orders at all (the old code reported hour 0 — "midnight" — for an
  // empty shop).
  const peakHour = totalCount > 0 ? hours.indexOf(Math.max(...hours)) : null;

  return ok({
    revenue: { totalPaise: revenuePaise, formatted: formatINRFromPaise(revenuePaise) },
    orderCount: { total: totalCount, paid: paidCount },
    byStatus,
    popular: fileAgg,
    // `peakHourUtc` is the LEGACY key (the companion snapshot parser reads
    // it); since this audit fix its VALUE is the peak hour in the shop's
    // timezone, not UTC. `peakHour` + `timezone` are the accurate names —
    // new consumers should prefer them.
    peakHourUtc: peakHour,
    // 24 buckets, index = tz-local hour-of-day, across the shop's full
    // order history.
    hours,
    // The zone every calendar bucket above (and dailyRevenue below) is
    // computed in.
    timezone: tz,
    // Peak hour of day, 0–23, in `timezone` (null when there are no orders).
    peakHour,
    // Last 7 tz-local days, oldest → newest, zero-filled. revenuePaise and
    // orders use the same paid definition as `revenue` above.
    dailyRevenue: trendKeys.map((date) => {
      const bucket = trend.get(date) ?? { revenuePaise: 0, orders: 0 };
      return { date, revenuePaise: bucket.revenuePaise, orders: bucket.orders };
    }),
  });
}, ['owner', 'staff']);
