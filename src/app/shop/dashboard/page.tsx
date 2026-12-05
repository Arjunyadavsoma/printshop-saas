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
  EmptyState,
} from '@/components/clear';
import { ClipboardList, Printer, CreditCard, Plus, Inbox, Wifi, WifiOff } from 'lucide-react';

const OPEN_KEY = 'printshop:shop-open';
const ACCEPTING_KEY = 'printshop:shop-accepting';

interface OrderRow {
  id: string;
  customerToken: string;
  tokenNumber?: string | null;
  status:
    | 'awaiting_payment'
    | 'paid'
    | 'printing'
    | 'ready'
    | 'collected'
    | 'cancelled'
    | 'refunded';
  totalAmountPaise: number;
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

interface Analytics {
  popular?: { color?: number; bw?: number };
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

function timeAgoShort(iso: string): string {
  try {
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  } catch {
    return '';
  }
}

function statusPillStatus(
  s: OrderRow['status'],
): 'pending' | 'printing' | 'ready' | 'collected' | 'error' {
  switch (s) {
    case 'awaiting_payment':
      return 'pending';
    // Phase 10 fix (issue: red status for paid orders): a PAID order is
    // money-received and queued for print — the sky "in flight" accent
    // pill, NEVER the red error pill. The missing case previously fell
    // through to default: 'error'.
    case 'paid':
      return 'printing';
    case 'printing':
      return 'printing';
    case 'ready':
      return 'ready';
    case 'collected':
      return 'collected';
    default:
      return 'error';
  }
}

function statusLabel(s: OrderRow['status']): string {
  switch (s) {
    case 'awaiting_payment':
      return 'To confirm';
    case 'paid':
      return 'Queued';
    case 'printing':
      return 'Printing';
    case 'ready':
      return 'Ready';
    case 'collected':
      return 'Collected';
    case 'cancelled':
      return 'Cancelled';
    case 'refunded':
      return 'Refunded';
    default:
      return s;
  }
}

export default function ShopDashboardPage() {
  const api = useApiClient();
  const router = useRouter();
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [agents, setAgents] = useState<AgentRow[]>([]);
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
        const [shopR, ordersR, agentsR, analyticsR] = await Promise.all([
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
    <span className="inline-flex items-center gap-1 align-middle text-[11px] font-medium text-[var(--label-3)]" title="Live updates disconnected — data refreshes when you reload" aria-label="Live updates offline">
      <WifiOff className="size-3" aria-hidden="true" /> Offline
    </span>
  );

  // ── Derived metrics (real data only) ──
  const paymentQueue = useMemo(
    () => orders.filter((o) => o.status === 'awaiting_payment'),
    [orders],
  );
const todaysOrders = useMemo(
    () => orders.filter((o) => isToday(o.createdAt, shop?.timezone ?? undefined)),
    // Phase 10: include shop?.timezone in deps — when the shop profile
    // arrives after the orders (one fetch retried), "today" no longer
    // recomputes against the default zone until the next orders change.
    [orders, shop?.timezone],
  );
  const collectedTodayPaise = useMemo(
    () =>
      todaysOrders
        // Phase 10: refunded money was returned — counting it inflates
        // "Collected so far". Paid-and-refunded orders leave the takings.
        .filter((o) => o.paidAt !== null && o.status !== 'refunded')
        .reduce((acc, o) => acc + o.totalAmountPaise, 0),
    [todaysOrders],
  );
  const stuckPrinting = useMemo(() => {
    const tenMinAgo = Date.now() - 10 * 60 * 1000;
    return orders.filter(
      (o) => o.status === 'printing' && new Date(o.createdAt).getTime() < tenMinAgo,
    );
  }, [orders]);
  const offlineAgents = useMemo(
    () => agents.filter((a) => a.isEnabled && !a.isOnline),
    [agents],
  );
  const nextInQueue = useMemo(() => {
    const queued = orders.filter((o) => o.status === 'paid' || o.status === 'awaiting_payment');
    queued.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    return queued.slice(0, 5);
  }, [orders]);
  const alertsEmpty =
    paymentQueue.length === 0 && offlineAgents.length === 0 && stuckPrinting.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-[var(--label)]">Today</h1>
          <p className="text-sm text-[var(--label-2)]">
            {shop ? shop.name : 'Your shop'} · Manage orders, payments and printers. {realtimeBadge}
          </p>
        </div>
        <Link href="/shop/walk-in">
          <TintedButton>
            <Plus className="size-4" aria-hidden="true" /> Add walk-in
          </TintedButton>
        </Link>
      </div>

      {error ? (
        <Group>
          <p className="text-sm text-[var(--danger-text)]">{error}</p>
          <div className="mt-3">
            <TintedButton onClick={() => void load()}>Try again</TintedButton>
          </div>
        </Group>
      ) : null}

      {/* Phase I.4 — subscription status strip (plan + status → /shop/billing)
          + offer banner (once per session, 14-day dismissal cooldown). Both
          degrade to nothing when the billing surface is unavailable. */}
      <SubscriptionStrip />
      <OfferBanner />

      {/* Toggles */}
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
          {/* Phase 10 fix (issue: stale device-only copy): the toggles DO
              persist to the server (PATCH /api/v1/shops/me accepts isActive +
              acceptingOrders since Feature 6.7) — the old caption wrongly
              claimed they were device-only. */}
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

      {/* Alerts — Phase 10 fix: aria-live announces dynamic changes (new
          payments, offline printers, stuck prints) to screen readers. */}
      <Group title="Needs you">
        <div aria-live="polite" aria-atomic="false">
        {loading ? (
          <p className="text-sm text-[var(--label-2)]">Checking…</p>
        ) : alertsEmpty ? (
          <p className="text-sm text-[var(--label-2)]">
            All clear — no payments to confirm, no printer problems, no stuck prints.
          </p>
        ) : (
          <ul className="flex flex-col">
            {paymentQueue.length > 0 ? (
              <li>
                <Link
                  href="/shop/payments"
                  className="flex min-h-[48px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-1 text-[15px] text-[var(--label)]"
                >
                  <span className="flex items-center gap-2">
                    <CreditCard className="size-4 text-[var(--label-2)]" aria-hidden="true" />
                    {/* Phase 10 fix (issue: payment alerts losing order
                        identity) — the alert names the orders waiting. */}
                    {paymentQueue.length} payment{paymentQueue.length === 1 ? '' : 's'} to confirm
                    <span className="text-xs text-[var(--label-2)]">
                      ({paymentQueue.slice(0, 3).map((o) => o.tokenNumber ?? o.customerToken).join(', ')}
                      {paymentQueue.length > 3 ? ` +${paymentQueue.length - 3} more` : ''})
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
                  className="flex min-h-[48px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-1 text-[15px] text-[var(--label)]"
                >
                  <span className="flex items-center gap-2">
                    <Printer className="size-4 text-[var(--label-2)]" aria-hidden="true" />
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
                    className="flex min-h-[48px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-1 text-[15px] text-[var(--label)]"
                  >
                    <span className="flex items-center gap-2">
                      <Printer className="size-4 text-[var(--label-2)]" aria-hidden="true" />
                      {a.printerName ?? a.name} is offline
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
                <Link
                  href={`/shop/orders/${o.id}`}
                  className="flex min-h-[48px] items-center justify-between gap-3 py-1 text-[15px] text-[var(--label)]"
                >
                  <span className="flex items-center gap-2">
                    <ClipboardList className="size-4 text-[var(--label-2)]" aria-hidden="true" />
                    Order {o.tokenNumber ?? o.customerToken} did not print
                  </span>
                  <span className="rounded-full bg-[var(--danger-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--danger-text)]">
                    Reprint
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        </div>
      </Group>

      {/* Stats — Phase 10: aria-live so updated counts are announced.
          Count micro-interaction (MicroKit "count up" adapted): the three
          count stats count up ONCE on first load (480ms ease-out,
          reduced-motion aware, instant on later live updates — no repeated
          animation on realtime refreshes). The money stat stays static —
          financial values are never animated. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="status" aria-live="polite">
        <Group>
          <p className="text-xs text-[var(--label-2)]">Orders today</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--label)]">
            {loading ? '—' : <CountUp value={todaysOrders.length} />}
          </p>
        </Group>
        <Group>
          <p className="text-xs text-[var(--label-2)]">Collected so far</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--label)]">
            {loading ? '—' : formatINRFromPaise(collectedTodayPaise)}
          </p>
        </Group>
        <Group>
          <p className="text-xs text-[var(--label-2)]">B&amp;W pages</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--label)]">
            {loading || analytics?.popular?.bw == null ? '—' : <CountUp value={analytics.popular.bw} />}
          </p>
        </Group>
        <Group>
          <p className="text-xs text-[var(--label-2)]">Colour pages</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--label)]">
            {loading || analytics?.popular?.color == null ? '—' : <CountUp value={analytics.popular.color} />}
          </p>
        </Group>
      </div>
      {/* Phase 10 fix (issue: invalid nested paragraph markup): the footnote
          was a <p> containing another <p> (analyticsBlocked) — invalid HTML
          that browsers implicitly close, breaking the layout. Now a div with
          proper <p> children. */}
      <div className="-mt-1 text-xs leading-relaxed text-[var(--label-2)]">
        {analyticsBlocked ? (
          /* Phase H (fixes the analytics-403 UX): the entitlement denial is
           * an ACTIONABLE upsell card, not a dead-end — the server's 403
           * carries error.code ENTITLEMENT_REQUIRED + an upsell payload
           * (upgradeHint, renewalRoute); the card links straight to
           * /shop/billing. Em-dash metrics remain honest (no fabricated
           * data), but the shopkeeper now knows exactly what unlocks them. */
          <div className="mb-2 flex flex-col gap-3 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span aria-hidden="true" className="mt-0.5 text-base">🔒</span>
              <div>
                <p className="text-sm font-semibold text-[var(--label)]">
                  Analytics is a Starter feature — upgrade to unlock
                </p>
                <p className="mt-0.5 text-xs text-[var(--label-2)]">
                  {analyticsUpsell?.upgradeHint ??
                    'Your current plan does not include the analytics dashboard. Renew or upgrade to see page counts, revenue and peak hours.'}
                </p>
              </div>
            </div>
            <Link href={analyticsUpsell?.renewalRoute ?? '/shop/billing'} className="shrink-0">
              <TintedButton>View plans &amp; upgrade</TintedButton>
            </Link>
          </div>
        ) : null}
        <p>
          Page counts come from the analytics endpoint, which has no per-day
          breakdown — if it is unavailable the page figures show “—” rather
          than a guessed number.
        </p>
      </div>

      {/* Next in queue */}
      <Group title="Next in queue">
        {loading ? (
          <p className="text-sm text-[var(--label-2)]">Loading orders…</p>
        ) : nextInQueue.length === 0 ? (
          /* Phase 10 fix (issue: walk-in CTA full-page reload): client-side
             navigation instead of window.location.href. */
          <EmptyState
            icon={<Inbox className="size-7" />}
            title="Nothing in the queue"
            description="New orders will appear here once customers pay."
            action={{ label: 'Add a walk-in order', onClick: () => router.push('/shop/walk-in') }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left">
              <thead>
                <tr className="text-xs text-[var(--label-2)]">
                  <th className="py-2 pr-2 font-medium">Customer</th>
                  <th className="py-2 pr-2 font-medium">Total</th>
                  <th className="py-2 pr-2 font-medium">Status</th>
                  <th className="py-2 font-medium">Waiting</th>
                </tr>
              </thead>
              <tbody>
                {nextInQueue.map((o) => (
                  <tr key={o.id} className="border-t border-[var(--hairline)]">
                    <td className="py-3 pr-2">
                      <Link
                        href={`/shop/orders/${o.id}`}
                        className="text-[15px] font-medium text-[var(--label)] hover:underline"
                      >
                        {o.customerPhone ?? 'Walk-in'} · {o.tokenNumber ?? o.customerToken}
                      </Link>
                    </td>
                    <td className="py-3 pr-2 text-[15px] tabular-nums text-[var(--label)]">
                      {formatINRFromPaise(o.totalAmountPaise)}
                    </td>
                    <td className="py-3 pr-2">
                      <StatusPill status={statusPillStatus(o.status)} label={statusLabel(o.status)} />
                    </td>
                    <td className="py-3 text-sm text-[var(--label-2)]">{timeAgoShort(o.createdAt)}</td>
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
  );
}
