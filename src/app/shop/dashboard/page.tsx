'use client';

/**
 * /shop/dashboard — spec screen 21: Today (shopkeeper home).
 *
 * Clear ShopShell provides the chrome (desktop sidebar / mobile 5-tab
 * bottom nav); this page renders only its content — no `.ref-screen`.
 *
 * Data (all real, no demo fallback — an empty shop shows real zeros):
 *   - Shop name + server `isActive`: GET /api/v1/shops/me
 *   - Orders: GET /api/v1/shops/me/orders?limit=200
 *   - Printer agents: GET /api/v1/shops/me/agents
 *   - Page counts: GET /api/v1/shops/me/analytics (best-effort; the
 *     order list carries no per-page data, so B&W/colour pages come from
 *     here and show "—" when analytics is unavailable)
 *   - 7-day revenue trend: the SAME analytics fetch's `dailyRevenue`
 *     (audit fix 2026-12: daily paid revenue + order counts bucketed in
 *     the shop's timezone by the server) feeds the "Last 7 days" sparkline
 *     in the right rail — also gated by the plan's analytics entitlement.
 *
 * Toggles — Feature 6.7 (DASH-2): the server DOES persist these. PATCH
 * /api/v1/shops/me accepts isActive + acceptingOrders; the switches seed
 * from the server state and save immediately (failures surface inline —
 * Phase 10). The old "device-only" limitation note was stale and is gone.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatINRFromPaise } from '@platform/utils';
import { useApiClient } from '@/components/portal/use-api-client';
import { useShopRealtime } from '@/lib/hooks/use-shop-realtime';
import { orderPillStatus, orderStatusLabel, timeAgoShort } from '@/components/portal/order-format';
import { CountUp } from '@/components/interactions/count-up';
// Phase I.4: subscription surfaces on the dashboard — a compact plan+status
// strip linking to /shop/billing, and the offer-frequency-disciplined
// campaign banner (once per session unless dismissed — 14-day cooldown).
import { SubscriptionStrip } from '@/components/billing/subscription-strip';
import { OfferBanner } from '@/components/billing/offer-banner';
import {
  Group,
  Switch,
  StatusPill,
  TintedButton,
  PrimaryButton,
  EmptyState,
  ShopPageHeader,
  SkeletonBox,
  SkeletonSecondary,
} from '@/components/clear';
import {
  ClipboardList,
  Printer,
  CreditCard,
  Plus,
  Inbox,
  Wifi,
  WifiOff,
  Contrast,
  Palette,
  Lock,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Hourglass,
} from 'lucide-react';
// Audit fix (2026-12): 7-day revenue trend card — recharts is already a
// dependency (the /shop/reports page charts with it); the compact area
// sparkline below follows the same pattern.
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';

const OPEN_KEY = 'printshop:shop-open';
const ACCEPTING_KEY = 'printshop:shop-accepting';

/**
 * Shopkeeper chart identity for the trend card. Literal hexes (NOT var())
 * because recharts writes SVG *attributes*, where CSS custom properties do
 * not resolve — the values ARE the design tokens: #15803D = --shop-accent
 * (brand green, the dashboard's accent inside .shop-surface).
 */
const TREND_GREEN = '#15803D';

interface OrderRow {
  id: string;
  customerToken: string;
  tokenNumber?: string | null;
  status:
    | 'draft'
    | 'awaiting_payment'
    | 'payment_submitted'
    | 'paid'
    | 'queued'
    | 'printing'
    | 'partially_printed'
    | 'ready'
    | 'collected'
    | 'paid_on_pickup'
    | 'cancelled'
    | 'failed'
    | 'expired'
    | 'refunded';
  totalAmountPaise: number;
  /** Sum of SUCCEEDED refunds on this order (attached by the orders list
   * route — the refund service never sets status='refunded'). */
  refundedPaise?: number;
  createdAt: string;
  paidAt: string | null;
  customerPhone?: string | null;
}

interface AgentRow {
  id: string;
  name: string;
  isOnline: boolean;
  isEnabled: boolean;
  printerName?: string | null;
}

/** Print-job rows for the operations KPIs (GET /shops/me/jobs — 100 most
 * recent; same tolerant shape the print-jobs page parses). Only `status`
 * is needed here. */
interface JobRow {
  id: string;
  status: string;
}

/** Job statuses that mean a device is actively working the job right now
 * (claimed → executing → spooled). Mirrors the queue's state machine. */
const ACTIVE_JOB_STATUSES = new Set(['printing', 'spooled', 'dispatched', 'received', 'assigned']);
/** Job statuses that need a human: definite failures, uncertain physical
 * outcomes, and the operator-review state. The print-jobs page owns the
 * resolution workflow — these KPIs link there. */
const REVIEW_JOB_STATUSES = new Set(['failed', 'uncertain', 'needs_review']);

interface Analytics {
  popular?: { color?: number; bw?: number };
  /** Audit fix: daily paid revenue + order counts for the last 7
   * shop-timezone days (oldest → newest, zero-filled), from the analytics
   * endpoint. Optional so an older API shape simply hides the trend card. */
  dailyRevenue?: Array<{ date: string; revenuePaise: number; orders: number }>;
}

interface ShopInfo {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  acceptingOrders?: boolean;
  timezone?: string | null;
}

function isToday(iso: string, tz: string = 'Asia/Kolkata'): boolean {
  try {
// Feature 6.7 fix: compare dates in the SHOP's timezone, not browser local.
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
    });
return fmt.format(new Date(iso)) === fmt.format(new Date());
  } catch {
    return false;
  }
}

/** Minimal tooltip for the 7-day trend — the same surface + hairline
 * language as the /shop/reports charts, sized for the dashboard's right
 * rail. Amounts format through formatINRFromPaise (integer paise in,
 * INR string out). */
function TrendTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: { date?: string; revenuePaise?: number; orders?: number } }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 py-2 shadow-lg">
      <p className="text-xs font-medium text-[var(--label-2)]">{row.date}</p>
      <p className="text-sm font-semibold tabular-nums text-[var(--label)]">
        {formatINRFromPaise(row.revenuePaise ?? 0)}
      </p>
      <p className="text-xs text-[var(--label-3)]">
        {row.orders ?? 0} order{(row.orders ?? 0) === 1 ? '' : 's'}
      </p>
    </div>
  );
}

export default function ShopDashboardPage() {
  const api = useApiClient();
  const router = useRouter();
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsBlocked, setAnalyticsBlocked] = useState(false);
  // Phase H: the entitlement denial's upsell payload (from the 403's
  // error.details) so the locked-analytics card shows the server's own
  // upgrade hint + renewal route instead of a bare dead-end.
  const [analyticsUpsell, setAnalyticsUpsell] = useState<{ upgradeHint?: string; renewalRoute?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Phase 10 fix (issue: swallowed API failures) — toggle-save failures are
  // surfaced inline instead of .catch(() => {}).
  const [saveError, setSaveError] = useState<string | null>(null);

  const [open, setOpen] = useState(true);
  const [accepting, setAccepting] = useState(true);

  useEffect(() => {
    document.title = 'Today · Printelyx';
  }, []);

  // Feature 6.7 fix (DASH-2): seed toggle state from the SERVER.
  // Phase 10 fix (toggle race): seed ONCE per shop id, not on every `shop`
  // object identity change. A silent realtime refetch that returns
  // pre-PATCH state used to re-seed the switches mid-save, visibly
  // flipping the user's change back; the persist effect then re-PATCHed.
  // Seeding once per shop keeps the user's position authoritative until
  // the server confirms it (persistToggle reconciles `shop` on success).
  const seededShopIdRef = useRef<string | null>(null);
  // Guard against duplicate PATCH loops: if a realtime refetch overwrites
  // `shop` with pre-PATCH state while a PATCH is in flight, the toggle
  // effect would fire again and dispatch a second PATCH — which on a
  // failing server (500) repeated every render, visibly "refreshing" the
  // page ~1/sec. The ref suppresses re-entry until the in-flight PATCH
  // settles (success reconciles `shop`; failure surfaces `saveError` and
  // the ref is cleared so the user can retry from the inline error).
  const patchInFlightRef = useRef(false);
  useEffect(() => {
    if (shop && seededShopIdRef.current !== shop.id) {
      seededShopIdRef.current = shop.id;
      setOpen(Boolean(shop.isActive));
      setAccepting(Boolean(shop.acceptingOrders ?? true));
    }
  }, [shop]);
  // Persist toggle changes to the server (localStorage as offline cache).
  // Phase 10 fix (issue: swallowed API failures): a failed save now surfaces
  // an inline message with a retry — the shopkeeper knows their change did
  // NOT reach the server instead of a silent .catch(() => {}).
  const persistToggle = useCallback(
    (body: Record<string, boolean>, cacheKey: string, value: boolean) => {
      if (patchInFlightRef.current) return; // suppress duplicate PATCH
      patchInFlightRef.current = true;
      setSaveError(null);
      api
        .request('PATCH', '/api/v1/shops/me', { body })
        .then((res) => {
          if (res.status !== 200) {
            setSaveError(`Could not save (server responded ${res.status}). Check your connection and try again.`);
          } else {
            // Reconcile the local shop snapshot so a later stale refetch
            // (raced against this PATCH) cannot resurrect the old value.
            setShop((prev) => (prev ? { ...prev, ...body } : prev));
            window.localStorage.setItem(cacheKey, value ? '1' : '0');
          }
        })
        .catch(() => {
          setSaveError('Could not save — you appear to be offline. Try again when connected.');
        })
        .finally(() => {
          patchInFlightRef.current = false;
        });
    },
    [api],
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !shop) return;
    if (open !== Boolean(shop.isActive)) {
      persistToggle({ isActive: open }, OPEN_KEY, open);
    }
  }, [open, shop, persistToggle]);
  useEffect(() => {
    if (typeof window === 'undefined' || !shop) return;
    if (accepting !== Boolean(shop.acceptingOrders ?? true)) {
      persistToggle({ acceptingOrders: accepting }, ACCEPTING_KEY, accepting);
    }
  }, [accepting, shop, persistToggle]);

  const load = useCallback(
    // Phase 10 fix (issue: realtime refresh flicker): `silent` refreshes keep
    // the current values on screen while refetching — KPIs and alerts no
    // longer blank to "—" / "Checking…" on every realtime event. Only the
    // initial mount uses the full loading state.
    async (opts?: { silent?: boolean }) => {
      const silent = opts?.silent ?? false;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [shopR, ordersR, agentsR, analyticsR, jobsR] = await Promise.all([
          api.request<{ data?: ShopInfo }>('GET', '/api/v1/shops/me'),
          api.request<{ data?: OrderRow[] }>('GET', '/api/v1/shops/me/orders?limit=200'),
          api.request<{ data?: AgentRow[] }>('GET', '/api/v1/shops/me/agents'),
          api.request<{
            data?: Analytics;
            error?: {
              code?: string;
              message?: string;
              details?: { upgradeHint?: string; renewalRoute?: string };
            };
          }>('GET', '/api/v1/shops/me/analytics'),
          // Operations KPIs (printing now / needs review). Best-effort: a
          // failure degrades those two cards to "—" — the dashboard's
          // other numbers never depended on it.
          api.request<{ data?: { jobs?: JobRow[] } | JobRow[] }>('GET', '/api/v1/shops/me/jobs').catch(() => null),
        ]);
        if (shopR.status === 200 && shopR.data?.data) {
          setShop(shopR.data.data);
          if (typeof window !== 'undefined' && window.localStorage.getItem(OPEN_KEY) === null) {
            setOpen(Boolean(shopR.data.data.isActive));
          }
        } else if (shopR.status === 404) {
          // Google-sign-in UX fix (2026-12-05): a shopless owner (first
          // Google sign-in) has no shop row — GET /shops/me 404s. Instead
          // of the broken "Could not load orders (404)" dashboard, send
          // them to the register wizard's finish-setup mode to create
          // their shop.
          window.location.href = '/shop/register?mode=finish';
          return;
        }
        if (ordersR.status === 200 && ordersR.data?.data) setOrders(ordersR.data.data);
        else if (ordersR.status === 401) setError('Session expired. Please log in again.');
        else if (!silent) {
          // Phase 10 fix (swallowed load errors): an orders 500 used to
          // leave stale numbers looking live with zero feedback.
          setError(`Could not load orders (server returned ${ordersR.status}).`);
        }
        if (agentsR.status === 200 && agentsR.data?.data) setAgents(agentsR.data.data);
        if (jobsR && jobsR.status === 200 && jobsR.data?.data) {
          const d = jobsR.data.data;
          setJobs(Array.isArray(d) ? d : d.jobs ?? []);
        } else {
          setJobs([]);
        }
        if (analyticsR.status === 200 && analyticsR.data?.data) { setAnalytics(analyticsR.data.data); setAnalyticsBlocked(false); setAnalyticsUpsell(null); }
        else if (analyticsR.status === 403) {
          // Phase H: distinguish an ENTITLEMENT denial (plan does not
          // include analytics — render the upsell card with the server's
          // payload) from any other 403 (still degrades to em-dashes).
          setAnalyticsBlocked(true);
          setAnalyticsUpsell(
            analyticsR.data?.error?.code === 'ENTITLEMENT_REQUIRED'
              ? (analyticsR.data.error.details ?? null)
              : null,
          );
        }
      } catch (err) {
        // Silent refreshes keep the last-good data on screen; a failed
        // background refresh surfaces the offline badge rather than wiping
        // the dashboard.
        if (!silent) setError(err instanceof Error ? err.message : 'Network error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (!api.token) return;
    void load();
  }, [api.token, load]);

  // Feature 8: realtime shop-channel listener. When an order:new / order:ready
  // (or order.paid / order.cancelled) event arrives via socket.io, refetch the
  // dashboard data SILENTLY (Phase 10: no loading flicker — the refetch is
  // idempotent, the server is the source of truth, and the previous values
  // stay visible until the fresh ones land). Falls back to the mount-time
  // load() above when the relay is unavailable.
  const realtime = useShopRealtime(api.token, () => { void load({ silent: true }); });

  // Connection-status badge (Phase 10 fix: EXPLICIT offline state — the
  // badge previously disappeared when disconnected, leaving the shopkeeper
  // with no signal that updates had stopped).
  const realtimeBadge = realtime.authed ? (
    <span className="inline-flex items-center gap-1 align-middle text-[11px] font-medium" style={{ color: 'var(--color-success, #16a34a)' }} title="Live updates connected" aria-label="Live updates connected">
      <Wifi className="size-3" aria-hidden="true" /> Live
    </span>
  ) : realtime.connected ? (
    <span className="inline-flex items-center gap-1 align-middle text-[11px] font-medium text-[var(--label-2)]" title="Authenticating..." aria-label="Connecting to live updates">
      <Wifi className="size-3" aria-hidden="true" /> Connecting
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 align-middle text-[11px] font-semibold text-[var(--label-2)]" title="Live updates disconnected — data refreshes when you reload" aria-label="Live updates offline">
      <WifiOff className="size-3 text-[var(--warning-text)]" aria-hidden="true" /> Offline
    </span>
  );

  // ── Derived metrics (real data only) ──
  const paymentQueue = useMemo(
    // payment_submitted = the customer submitted a UTR and is waiting on
    // the shopkeeper — that IS the payment-action queue (awaiting_payment
    // alone missed every submitted payment).
    () =>
      orders.filter(
        (o) => o.status === 'awaiting_payment' || o.status === 'payment_submitted',
      ),
    [orders],
  );
const todaysOrders = useMemo(
    () => orders.filter((o) => isToday(o.createdAt, shop?.timezone ?? undefined)),
    // Phase 10: include shop?.timezone in deps — when the shop profile
    // arrives after the orders (one fetch retried), "today" no longer
    // recomputes against the default zone until the next orders change.
    [orders, shop?.timezone],
  );
  // ("Collected so far" moved into the "Today's money" strip below —
  // moneyToday.collected uses the same verified-not-refunded definition.)
  // ── 7-day revenue trend (audit fix 2026-12) ──
  // The analytics endpoint now returns `dailyRevenue`: the last 7
  // SHOP-TIMEZONE days of PAID revenue + order counts, zero-filled,
  // oldest → newest. Server-side bucketing means the card agrees with the
  // reports page's day boundaries even when the browser runs in another
  // timezone. Amounts stay integer paise end-to-end; only display goes
  // through formatINRFromPaise.
  const trend = useMemo(() => {
    const rows = analytics?.dailyRevenue ?? [];
    let totalPaise = 0;
    let orders = 0;
    const data = rows.map((d) => {
      totalPaise += d.revenuePaise ?? 0;
      orders += d.orders ?? 0;
      return {
        date: d.date,
        // Weekday label for the tz-local calendar date the SERVER bucketed
        // by — parsed at UTC midnight so the weekday matches the key.
        label: new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en-IN', {
          weekday: 'short',
          timeZone: 'UTC',
        }),
        revenuePaise: d.revenuePaise ?? 0,
        orders: d.orders ?? 0,
      };
    });
    return { data, totalPaise, orders };
  }, [analytics]);
  const stuckPrinting = useMemo(() => {
    const tenMinAgo = Date.now() - 10 * 60 * 1000;
    return orders.filter(
      (o) => o.status === 'printing' && new Date(o.createdAt).getTime() < tenMinAgo,
    );
  }, [orders]);
  // ── Operations KPIs (spec §5) ──
  // In-progress ORDERS: the paid→printing lifecycle that still needs work
  // before pickup. Open across ALL days (yesterday's stuck order matters
  // as much as today's) — the orders list's 200-row window is the bound.
  const inProgressOrders = useMemo(
    () =>
      orders.filter((o) =>
        o.status === 'paid' ||
        o.status === 'queued' ||
        o.status === 'printing' ||
        o.status === 'partially_printed',
      ),
    [orders],
  );
  // Completed TODAY (shop timezone): handed to the customer.
  const completedToday = useMemo(
    () =>
      todaysOrders.filter(
        (o) => o.status === 'ready' || o.status === 'collected' || o.status === 'paid_on_pickup',
      ),
    [todaysOrders],
  );
  // Jobs actively printing + jobs needing a human (from the jobs API).
  const activeJobs = useMemo(() => jobs.filter((j) => ACTIVE_JOB_STATUSES.has(j.status)), [jobs]);
  const needsReviewJobs = useMemo(() => jobs.filter((j) => REVIEW_JOB_STATUSES.has(j.status)), [jobs]);
  // ── Today's money (C5: keep gross ≠ collected ≠ outstanding ≠ refunded) ──
  // The daily-report route's definitions, computed client-side from the
  // already-fetched orders list so the dashboard works on every plan:
  //   gross       = every order placed today (all statuses — the day's
  //                 total order value, exactly like reports/daily)
  //   collected   = verified payments MINUS succeeded refunds (net money
  //                 kept; the refund service never sets status='refunded',
  //                 so refundedPaise — attached by the orders route — is
  //                 the honest source)
  //   outstanding = awaiting payment + payment-submitted
  //   refunded    = succeeded refunds on today's orders (whenever the
  //                 refund happened — the strip is scoped to today's
  //                 orders and labeled as such)
  const moneyToday = useMemo(() => {
    let gross = 0;
    let collected = 0;
    let outstanding = 0;
    let refunded = 0;
    for (const o of todaysOrders) {
      gross += o.totalAmountPaise ?? 0;
      const refundedOnOrder = o.refundedPaise ?? 0;
      refunded += refundedOnOrder;
      if (o.paidAt !== null) {
        // Net of refunds — refunded money left the till.
        collected += Math.max(0, (o.totalAmountPaise ?? 0) - refundedOnOrder);
      } else if (o.status === 'awaiting_payment' || o.status === 'payment_submitted') {
        outstanding += o.totalAmountPaise ?? 0;
      }
    }
    return { gross, collected, outstanding, refunded };
  }, [todaysOrders]);
  const offlineAgents = useMemo(
    () => agents.filter((a) => a.isEnabled && !a.isOnline),
    [agents],
  );
  // PC-first delivery status: the same live presence the dispatcher gate
  // uses decides where new uploads land. Told to the shopkeeper at a glance
  // instead of being an invisible protocol detail.
  const onlineAgents = useMemo(
    () => agents.filter((a) => a.isEnabled && a.isOnline),
    [agents],
  );
  const nextInQueue = useMemo(() => {
    // The print queue: confirmed payments land in 'queued' (the task
    // builder runs paid → queued); 'paid' is the transient in-between.
    const queued = orders.filter(
      (o) =>
        o.status === 'paid' ||
        o.status === 'queued' ||
        o.status === 'awaiting_payment',
    );
    queued.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    return queued.slice(0, 5);
  }, [orders]);
  const alertsEmpty =
    paymentQueue.length === 0 && offlineAgents.length === 0 && stuckPrinting.length === 0;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <ShopPageHeader
        title="Today"
        description={
          <>
            {shop ? shop.name : 'Your shop'} · Live view of orders, payments and printers.{' '}
            {realtimeBadge}
          </>
        }
        actions={
          <PrimaryButton onClick={() => router.push('/shop/walk-in')}>
            <Plus className="size-4" aria-hidden="true" /> Add walk-in
          </PrimaryButton>
        }
      />

      {error ? (
        <Group>
          <p role="alert" className="text-sm text-[var(--danger-text)]">{error}</p>
          <div className="mt-3">
            <TintedButton onClick={() => void load()}>Try again</TintedButton>
          </div>
        </Group>
      ) : null}

      {/* Subscription status strip — a compact plan+status pill the
          shopkeeper needs at a glance. (The offer banner lives in the
          right rail below so marketing never interrupts the data flow.) */}
      <SubscriptionStrip />

      {/* KPI grid — eight real operational metrics (spec §5), every card a
          click-through to the page where the work happens. Values stay as
          "—" (never a guess) while loading or when a source is unavailable
          (jobs cards degrade gracefully if the jobs fetch failed; the file
          counts ride the plan's analytics entitlement). */}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4" role="status" aria-live="polite">
        <Link href="/shop/orders" className="rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`${todaysOrders.length} orders today — open orders`}>
          <Group>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--label-2)]">Orders today</p>
              <span className="grid size-7 place-items-center rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-tint-text)]" aria-hidden="true">
                <ClipboardList className="size-4" strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
              {loading ? <SkeletonBox width={64} height={28} /> : <CountUp value={todaysOrders.length} />}
            </div>
          </Group>
        </Link>
        <Link href="/shop/payments" className="rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`${paymentQueue.length} payments awaiting you — open payments`}>
          <Group>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--label-2)]">Awaiting you</p>
              <span
                className={`grid size-7 place-items-center rounded-[8px] ${paymentQueue.length > 0 ? 'bg-[var(--warning-tint)] text-[var(--warning-text)]' : 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'}`}
                aria-hidden="true"
              >
                <Clock className="size-4" strokeWidth={1.75} />
              </span>
            </div>
            <div className={`mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums ${paymentQueue.length > 0 ? 'text-[var(--warning-text)]' : 'text-[var(--label)]'}`}>
              {loading ? <SkeletonBox width={64} height={28} /> : <CountUp value={paymentQueue.length} />}
            </div>
            <p className="text-[11px] text-[var(--label-3)]">payments to confirm</p>
          </Group>
        </Link>
        <Link href="/shop/orders" className="rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`${inProgressOrders.length} orders in progress`}>
          <Group>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--label-2)]">In progress</p>
              <span className="grid size-7 place-items-center rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-tint-text)]" aria-hidden="true">
                <Hourglass className="size-4" strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
              {loading ? <SkeletonBox width={64} height={28} /> : <CountUp value={inProgressOrders.length} />}
            </div>
            <p className="text-[11px] text-[var(--label-3)]">paid → printing</p>
          </Group>
        </Link>
        <Link href="/shop/orders" className="rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`${completedToday.length} orders completed today`}>
          <Group>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--label-2)]">Done today</p>
              <span className="grid size-7 place-items-center rounded-[8px] bg-[var(--success-tint)] text-[var(--success)]" aria-hidden="true">
                <CheckCircle2 className="size-4" strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
              {loading ? <SkeletonBox width={64} height={28} /> : <CountUp value={completedToday.length} />}
            </div>
          </Group>
        </Link>
        <Link href="/shop/print-jobs" className="rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`${activeJobs.length} jobs printing now`}>
          <Group>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--label-2)]">Printing now</p>
              <span className="grid size-7 place-items-center rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-tint-text)]" aria-hidden="true">
                <Printer className="size-4" strokeWidth={1.75} />
              </span>
            </div>
            <div className="mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
              {loading ? <SkeletonBox width={64} height={28} /> : <CountUp value={activeJobs.length} />}
            </div>
            <p className="text-[11px] text-[var(--label-3)]">on your printers</p>
          </Group>
        </Link>
        <Link href="/shop/print-jobs" className="rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`${needsReviewJobs.length} jobs need review`}>
          <Group>
            <div className="flex items-start justify-between gap-2">
              <p className="text-xs font-semibold text-[var(--label-2)]">Needs review</p>
              <span
                className={`grid size-7 place-items-center rounded-[8px] ${needsReviewJobs.length > 0 ? 'bg-[var(--danger-tint)] text-[var(--danger-text)]' : 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'}`}
                aria-hidden="true"
              >
                <AlertTriangle className="size-4" strokeWidth={1.75} />
              </span>
            </div>
            <div className={`mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums ${needsReviewJobs.length > 0 ? 'text-[var(--danger-text)]' : 'text-[var(--label)]'}`}>
              {loading ? <SkeletonBox width={64} height={28} /> : <CountUp value={needsReviewJobs.length} />}
            </div>
            <p className="text-[11px] text-[var(--label-3)]">failed or uncertain</p>
          </Group>
        </Link>
        <Group>
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--label-2)]">B&amp;W files</p>
            <span className="grid size-7 place-items-center rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-tint-text)]" aria-hidden="true">
              <Contrast className="size-4" strokeWidth={1.75} />
            </span>
          </div>
          <div className="mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
            {loading ? <SkeletonBox width={64} height={28} /> : analytics?.popular?.bw == null ? <span className="text-[var(--label-3)]">—</span> : <CountUp value={analytics.popular.bw} />}
          </div>
        </Group>
        <Group>
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--label-2)]">Colour files</p>
            <span className="grid size-7 place-items-center rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-tint-text)]" aria-hidden="true">
              <Palette className="size-4" strokeWidth={1.75} />
            </span>
          </div>
          <div className="mt-1 min-h-[32px] text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
            {loading ? <SkeletonBox width={64} height={28} /> : analytics?.popular?.color == null ? <span className="text-[var(--label-3)]">—</span> : <CountUp value={analytics.popular.color} />}
          </div>
        </Group>
      </div>

      {/* Today's money — the C5 separation: gross ≠ collected ≠ outstanding
          ≠ refunded, never one number pretending to be another. Computed
          from the same orders fetch as the KPI cards, in the shop's
          timezone (isToday), with the daily-report route's definitions. */}
      <Group title="Today's money">
        {loading ? (
          <div className="flex flex-col gap-2 py-2" role="status">
            <SkeletonSecondary />
            <SkeletonSecondary />
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="text-[28px] font-semibold leading-none tabular-nums text-[var(--label)]">
                {formatINRFromPaise(moneyToday.collected)}
              </p>
              <p className="text-sm text-[var(--label-2)]">collected so far today</p>
            </div>
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Link href="/shop/reports" className="rounded-[10px] border border-[var(--hairline)] px-3 py-2 transition-colors hover:border-[var(--accent)]" aria-label={`Gross order value today ${formatINRFromPaise(moneyToday.gross)} — open reports`}>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--label-3)]">Gross</dt>
                <dd className="text-[15px] font-semibold tabular-nums text-[var(--label)]">{formatINRFromPaise(moneyToday.gross)}</dd>
                <dd className="text-[11px] text-[var(--label-3)]">every order placed today</dd>
              </Link>
              <Link href="/shop/payments" className="rounded-[10px] border border-[var(--hairline)] px-3 py-2 transition-colors hover:border-[var(--accent)]" aria-label={`Outstanding today ${formatINRFromPaise(moneyToday.outstanding)} — open payments`}>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--label-3)]">Outstanding</dt>
                <dd className="text-[15px] font-semibold tabular-nums text-[var(--label)]">{formatINRFromPaise(moneyToday.outstanding)}</dd>
                <dd className="text-[11px] text-[var(--label-3)]">awaiting payment</dd>
              </Link>
              <Link href="/shop/orders" className="rounded-[10px] border border-[var(--hairline)] px-3 py-2 transition-colors hover:border-[var(--accent)]" aria-label={`Refunded on today's orders ${formatINRFromPaise(moneyToday.refunded)} — open orders`}>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-[var(--label-3)]">Refunded</dt>
                <dd className="text-[15px] font-semibold tabular-nums text-[var(--label)]">{formatINRFromPaise(moneyToday.refunded)}</dd>
                <dd className="text-[11px] text-[var(--label-3)]">returned on today&apos;s orders</dd>
              </Link>
            </dl>
            <p className="text-[11px] leading-relaxed text-[var(--label-3)]">
              Gross counts every order placed today; collected counts verified payments
              minus refunds; outstanding is still awaiting payment. All figures cover
              today&apos;s orders in your shop&apos;s timezone.
            </p>
          </div>
        )}
      </Group>

      {/* PC-first delivery status — live agent presence decides where new
          uploads land (exactly what the dispatcher gate enforces server-side).
          Hidden while loading and when no device is paired (the "Needs you"
          section already nudges pairing then). */}
      {!loading && agents.length > 0 ? (
        onlineAgents.length > 0 ? (
          <div
            className="flex items-start gap-3 rounded-[14px] border border-[var(--success-tint)] bg-[var(--success-tint)] px-4 py-3"
            role="status"
          >
            <Wifi className="mt-0.5 size-5 shrink-0 text-[var(--success)]" strokeWidth={1.75} aria-hidden="true" />
            <p className="min-w-0 text-sm text-[var(--label)]">
              <span className="font-semibold">
                Shop PC online — uploads go straight to the PC
                {' '}
                ({onlineAgents.length} online
                {offlineAgents.length > 0 ? ` · ${offlineAgents.length} offline` : ''}).
              </span>{' '}
              <span className="text-[var(--label-2)]">
                Every new document is pulled onto the PC&apos;s own storage within seconds and printed from the local copy — the cloud keeps the backup.{' '}
                <Link href="/shop/devices" className="underline underline-offset-2">Devices</Link>
              </span>
            </p>
          </div>
        ) : (
          <div
            className="flex items-start gap-3 rounded-[14px] border border-[var(--warning-tint)] bg-[var(--warning-tint)] px-4 py-3"
            role="status"
          >
            <WifiOff className="mt-0.5 size-5 shrink-0 text-[var(--warning-text)]" strokeWidth={1.75} aria-hidden="true" />
            <p className="min-w-0 text-sm text-[var(--label)]">
              <span className="font-semibold">
                Shop PC offline — the cloud is holding uploads ({offlineAgents.length} offline).
              </span>{' '}
              <span className="text-[var(--label-2)]">
                Nothing is lost: new uploads wait in the cloud and sync to the PC the moment it reconnects.{' '}
                <Link href="/shop/devices" className="underline underline-offset-2">Check devices</Link>
              </span>
            </p>
          </div>
        )
      ) : null}

      {/* Main two-column body on desktop: operations (2/3) + controls (1/3). */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:items-start">
        <div className="flex flex-col gap-4 lg:col-span-2 min-w-0">
          {/* Needs you — the shopkeeper's action queue. New payments, offline
              printers and stuck prints, each linking to where it is fixed. */}
          <Group title="Needs you">
            <div aria-live="polite" aria-atomic="false">
              {loading ? (
                <div className="flex flex-col gap-2 py-2" role="status">
                  <SkeletonSecondary />
                  <SkeletonSecondary />
                </div>
              ) : alertsEmpty ? (
                <p className="py-3 text-sm text-[var(--label-2)]">
                  All clear — no payments to confirm, no printer problems, no stuck prints.
                </p>
              ) : (
                <ul className="flex flex-col">
                  {paymentQueue.length > 0 ? (
                    <li>
                      <Link
                        href="/shop/payments"
                        className="flex min-h-[48px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-2 text-[15px] text-[var(--label)] hover:text-[var(--accent)] transition-colors"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--warning-tint)] text-[var(--warning-text)]" aria-hidden="true">
                            <CreditCard className="size-4" strokeWidth={1.75} />
                          </span>
                          <span className="min-w-0">
                            {paymentQueue.length} payment{paymentQueue.length === 1 ? '' : 's'} to confirm
                            <span className="block truncate text-xs text-[var(--label-2)]">
                              {paymentQueue.slice(0, 3).map((o) => o.tokenNumber ?? o.customerToken).join(', ')}
                              {paymentQueue.length > 3 ? ` +${paymentQueue.length - 3} more` : ''}
                            </span>
                          </span>
                        </span>
                        <span className="rounded-full bg-[var(--warning-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--warning-text)]">
                          Review
                        </span>
                      </Link>
                    </li>
                  ) : null}
                  {agents.length === 0 ? (
                    <li>
                      <Link
                        href="/shop/devices"
                        className="flex min-h-[48px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-2 text-[15px] text-[var(--label)] hover:text-[var(--accent)] transition-colors"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--danger-tint)] text-[var(--danger-text)]" aria-hidden="true">
                            <Printer className="size-4" strokeWidth={1.75} />
                          </span>
                          No printer connected yet
                        </span>
                        <span className="rounded-full bg-[var(--danger-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--danger-text)]">
                          Fix
                        </span>
                      </Link>
                    </li>
                  ) : (
                    offlineAgents.map((a) => (
                      <li key={a.id}>
                        <Link
                          href="/shop/devices"
                          className="flex min-h-[48px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-2 text-[15px] text-[var(--label)] hover:text-[var(--accent)] transition-colors"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--danger-tint)] text-[var(--danger-text)]" aria-hidden="true">
                              <Printer className="size-4" strokeWidth={1.75} />
                            </span>
                            <span className="truncate">{a.printerName ?? a.name} is offline</span>
                          </span>
                          <span className="rounded-full bg-[var(--danger-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--danger-text)]">
                            Fix
                          </span>
                        </Link>
                      </li>
                    ))
                  )}
                  {stuckPrinting.map((o) => (
                    <li key={o.id}>
                      {/* Links to Print Jobs — that page owns the
                          "it printed / it did not print" resolution workflow
                          for jobs whose physical outcome is unknown. */}
                      <Link
                        href="/shop/print-jobs"
                        className="flex min-h-[48px] items-center justify-between gap-3 py-2 text-[15px] text-[var(--label)] hover:text-[var(--accent)] transition-colors"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--danger-tint)] text-[var(--danger-text)]" aria-hidden="true">
                            <ClipboardList className="size-4" strokeWidth={1.75} />
                          </span>
                          <span className="truncate">Order {o.tokenNumber ?? o.customerToken} did not print</span>
                        </span>
                        <span className="rounded-full bg-[var(--danger-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--danger-text)]">
                          Fix
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Group>

          {/* Next in queue — the oldest unpaid/paid orders waiting to move. */}
          <Group title="Next in queue">
            {loading ? (
              <div className="flex flex-col gap-2 py-2" role="status">
                <SkeletonSecondary />
                <SkeletonSecondary />
                <SkeletonSecondary />
              </div>
            ) : nextInQueue.length === 0 ? (
              <EmptyState
                icon={<Inbox className="size-7" />}
                title="Nothing in the queue"
                description="New orders will appear here once customers pay."
                action={{ label: 'Add a walk-in order', onClick: () => router.push('/shop/walk-in') }}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[440px] text-left">
                  <thead>
                    <tr className="text-xs text-[var(--label-2)]">
                      <th scope="col" className="py-2 pr-2 font-medium">Customer</th>
                      <th scope="col" className="py-2 pr-2 font-medium">Total</th>
                      <th scope="col" className="py-2 pr-2 font-medium">Status</th>
                      <th scope="col" className="py-2 font-medium hidden sm:table-cell">Waiting</th>
                    </tr>
                  </thead>
                  <tbody>
                    {nextInQueue.map((o) => (
                      <tr key={o.id} className="border-t border-[var(--hairline)]">
                        <td className="py-3 pr-2">
                          <Link
                            href={`/shop/orders/${o.id}`}
                            className="text-[15px] font-medium text-[var(--label)] hover:text-[var(--accent)] hover:underline transition-colors"
                          >
                            {o.customerPhone ?? 'Walk-in'} · {o.tokenNumber ?? o.customerToken}
                          </Link>
                        </td>
                        <td className="py-3 pr-2 text-[15px] tabular-nums text-[var(--label)]">
                          {formatINRFromPaise(o.totalAmountPaise)}
                        </td>
                        <td className="py-3 pr-2">
                          <StatusPill status={orderPillStatus(o.status)} label={orderStatusLabel(o.status)} />
                        </td>
                        <td className="py-3 text-sm text-[var(--label-2)] hidden sm:table-cell">{timeAgoShort(o.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-3 flex justify-end">
              <Link href="/shop/orders">
                <TintedButton>See all orders</TintedButton>
              </Link>
            </div>
          </Group>
        </div>

        {/* Right rail — shop controls. */}
        <div className="flex flex-col gap-4 min-w-0">
          <OfferBanner />
          <Group title="Shop status">
            <div className="flex flex-col gap-1">
              <div className="flex min-h-[48px] items-center justify-between gap-3">
                <span className="text-[15px] text-[var(--label)]">Open for orders</span>
                <Switch checked={open} onChange={setOpen} aria-label="Open for orders" />
              </div>
              <div className="flex min-h-[48px] items-center justify-between gap-3 border-t border-[var(--hairline)] pt-1">
                <span className="text-[15px] text-[var(--label)]">Accepting new orders</span>
                <Switch checked={accepting} onChange={setAccepting} aria-label="Accepting new orders" />
              </div>
              <p className="pt-1 text-xs leading-relaxed text-[var(--label-2)]">
                Both switches save to your shop&apos;s server profile immediately.
                &ldquo;Open for orders&rdquo; controls whether your storefront accepts
                new customer orders; &ldquo;Accepting new orders&rdquo; is the queue
                gate your online catalogue respects.
                {shop ? ` Current server state: ${shop.isActive ? 'open' : 'closed'}.` : ''}
              </p>
              {saveError ? (
                <p role="alert" className="pt-1 text-xs font-medium text-[var(--danger-text)]">
                  {saveError}
                </p>
              ) : null}
            </div>
          </Group>

          {analyticsBlocked ? (
            /* Entitlement denial — an ACTIONABLE upsell card with the
             * server's own upgrade hint + renewal route. Metrics stay
             * honest (—) but the shopkeeper knows what unlocks them. */
            <Group>
              <div className="flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent-tint)] text-[var(--accent-tint-text)]" aria-hidden="true">
                    <Lock className="size-4" strokeWidth={1.75} />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-[var(--label)]">
                      Analytics is a paid feature
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--label-2)]">
                      {analyticsUpsell?.upgradeHint ??
                        'Your current plan does not include the analytics dashboard. Renew or upgrade to see page counts, revenue and peak hours.'}
                    </p>
                  </div>
                </div>
                <Link href={analyticsUpsell?.renewalRoute ?? '/shop/billing'} className="shrink-0">
                  <TintedButton className="w-full">View plans &amp; upgrade</TintedButton>
                </Link>
              </div>
            </Group>
          ) : (
            <>
              {/* Last 7 days — a quiet revenue sparkline (audit fix). The
                  numbers come from the SAME analytics fetch as the page
                  counts, so the card rides the plan gate with them and
                  shows a skeleton while that request is in flight. Kept
                  deliberately small — the operations queue stays this
                  page's hero; this is the ambient Stripe-style trend. */}
              <Group title="Last 7 days">
                {loading ? (
                  <div className="flex flex-col gap-2 py-1" role="status">
                    <SkeletonBox width={104} height={26} />
                    <SkeletonBox height={110} width="100%" />
                  </div>
                ) : trend.data.length === 0 ? (
                  <p className="py-6 text-sm text-[var(--label-2)]">
                    Collected revenue appears here once orders are paid.
                  </p>
                ) : (
                  <div className="flex flex-col">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-[22px] font-semibold leading-tight tabular-nums text-[var(--label)]">
                        {formatINRFromPaise(trend.totalPaise)}
                      </p>
                      <p className="text-xs text-[var(--label-2)]">
                        {trend.orders} order{trend.orders === 1 ? '' : 's'}
                      </p>
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--label-2)]">Collected revenue by day</p>
                    <div
                      className="mt-2 h-[110px] w-full"
                      role="img"
                      aria-label={`Daily collected revenue for the last 7 days: ${formatINRFromPaise(trend.totalPaise)} total across ${trend.orders} orders.`}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={trend.data} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                          <defs>
                            <linearGradient id="dashTrendFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor={TREND_GREEN} stopOpacity={0.32} />
                              <stop offset="100%" stopColor={TREND_GREEN} stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <XAxis
                            dataKey="label"
                            tick={{ fontSize: 11, fill: '#586783' }}
                            axisLine={{ stroke: '#E2E8F0' }}
                            tickLine={false}
                            interval={0}
                          />
                          <Tooltip content={<TrendTooltip />} cursor={{ stroke: '#E2E8F0', strokeWidth: 1 }} />
                          <Area
                            type="monotone"
                            dataKey="revenuePaise"
                            name="Collected"
                            stroke={TREND_GREEN}
                            strokeWidth={2}
                            fill="url(#dashTrendFill)"
                            dot={false}
                            activeDot={{ r: 4, fill: TREND_GREEN, stroke: '#fff', strokeWidth: 2 }}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
              </Group>
              <Group>
                <p className="text-xs leading-relaxed text-[var(--label-2)]">
                  Page counts come from your plan&apos;s analytics. When analytics is
                  unavailable the page figures show &ldquo;—&rdquo; rather than a
                  guessed number.
                </p>
              </Group>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
