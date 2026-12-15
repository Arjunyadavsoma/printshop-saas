'use client';

/**
 * /shop/orders — spec screens 22 (list/table) + 23 (kanban).
 *
 * Clear ShopShell provides the chrome; this page renders only content.
 *
 * Three views over the same real data (GET /api/v1/shops/me/orders):
 *   - Mobile (< lg): segmented tabs Waiting / Printing / Done / All.
 *   - Desktop: a Table / Kanban toggle with an All / Unpaid filter.
 *
 * Honest gaps (the list endpoint returns the Order domain only):
 *   - Table columns "Split" and "Printing on": the list API returns no
 *     per-file split and no printer assignment. Both columns show "—";
 *     the footnote points at the order detail page for the real split.
 *   - Cancelled / refunded orders are excluded from the kanban and the
 *     Waiting/Printing/Done tabs; the mobile "All" tab and the desktop
 *     table's "All orders" filter include them.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatINRFromPaise } from '@platform/utils';
import { useApiClient } from '@/components/portal/use-api-client';
import { orderPillStatus, orderStatusLabel, timeAgoShort } from '@/components/portal/order-format';
import { useShopRealtime } from '@/lib/hooks/use-shop-realtime';
import { zonedWindowStart } from '@/lib/utils/timezone';
import {
  Group,
  SegmentedControl,
  StatusPill,
  TintedButton,
  PrimaryButton,
  EmptyState,
  Input,
  ShopPageHeader,
  ShopSelect,
  SkeletonSecondary,
} from '@/components/clear';
import { ClipboardList, Plus } from 'lucide-react';

interface OrderRow {
  id: string;
  customerToken: string;
  orderNumber?: string | null;
  tokenNumber?: string | null;
  customerName?: string | null;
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
  /** Sum of SUCCEEDED refunds (attached by the list route). */
  refundedPaise?: number;
  createdAt: string;
  paidAt: string | null;
  customerPhone?: string | null;
}

type MobileTab = 'waiting' | 'printing' | 'done' | 'all';
type DesktopView = 'table' | 'kanban';
type Column = 'awaiting' | 'queued' | 'printing' | 'ready';

// Desktop kanban board columns (key → bucket in `buckets`, label → column header).
const COLUMN_DEFS: { key: Column; label: string }[] = [
  { key: 'awaiting', label: 'Awaiting payment' },
  { key: 'queued', label: 'Queued' },
  { key: 'printing', label: 'Printing' },
  { key: 'ready', label: 'Ready / collected' },
];

function bucketFor(status: OrderRow['status']): Column | null {
  switch (status) {
    case 'awaiting_payment':
    case 'payment_submitted':
      // payment_submitted = the customer submitted a UTR — it needs the
      // shopkeeper's confirmation, so it belongs with the payment-action
      // column (previously it fell to `default` and vanished from the
      // kanban entirely).
      return 'awaiting';
    case 'draft':
      return null; // walk-in drafts are not on the board until placed
    case 'paid':
    case 'queued':
      return 'queued';
    case 'printing':
    case 'partially_printed':
      return 'printing';
    case 'ready':
    case 'paid_on_pickup':
    case 'collected':
      return 'ready';
    default:
      return null;
  }
}

export default function ShopOrdersPage() {
  const api = useApiClient();
  const router = useRouter();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<MobileTab>('waiting');
  const [view, setView] = useState<DesktopView>('table');
  const [search, setSearch] = useState('');
  const [tableFilter, setTableFilter] = useState<'all' | 'unpaid'>('all');
  // Feature 6.7: date + payment + sort filters
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  // C8: the shop's timezone — "today" must mean the SHOP's calendar day
  // (the dashboard + analytics + daily-report definition), not the
  // browser's rolling 24h window.
  const [shopTz, setShopTz] = useState<string | null>(null);
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'paid' | 'unpaid' | 'refunded'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');

  useEffect(() => {
    document.title = 'Orders · Printelyx';
  }, []);

  // The customers directory links here as /shop/orders?phone=<number> so a
  // row click filters to that customer's orders. Seed the search box from
  // the URL once on mount (window access must stay client-side).
  useEffect(() => {
    const phone = new URLSearchParams(window.location.search).get('phone');
    if (phone) setSearch(phone);
  }, []);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    // Silent refresh (realtime/polling) keeps the current rows on screen.
    if (!opts?.silent) setLoading(true);
    if (!opts?.silent) setError(null);
    try {
      // Phase 12 [FIX] — no limit=200 client-side cap: the list now pages
      // through the server's real pagination (200 rows/page is the API's
      // per-call maximum) until `total` is reached, so every order in the
      // shop is present for the tabs/filters/kanban. The 2000-row ceiling
      // is a sanity guard for pathological shops — the count label still
      // shows what is actually shown, so the cap is visible, never silent.
      const PAGE = 200;
      const MAX_ROWS = 2000;
      const all: OrderRow[] = [];
      let offset = 0;
      let total = Infinity;
      while (offset < total && offset < MAX_ROWS) {
        const r = await api.request<{ data?: OrderRow[] }>(
          'GET',
          `/api/v1/shops/me/orders?limit=${PAGE}&offset=${offset}`,
        );
        if (r.status === 401) {
          router.replace('/shop/login');
          return;
        }
        if (r.status !== 200 || !r.data?.data) {
          if (!opts?.silent) setError('Could not load orders.');
          return;
        }
        all.push(...r.data.data);
        // The envelope reports the true total count in `meta.pagination`
        // (ok(data, { pagination }) → { success, data, meta: { pagination } }).
        const pagination = (r.data as { meta?: { pagination?: { total?: number } } }).meta?.pagination;
        total = typeof pagination?.total === 'number' ? pagination.total : all.length;
        offset += PAGE;
        if (r.data.data.length < PAGE) break; // last page — no more rows
      }
      setOrders(all.slice(0, MAX_ROWS));
      // Best-effort timezone fetch (C8) — a failure falls back to the
      // product default zone, never blocks the orders list.
      const shopR = await api
        .request<{ data?: { timezone?: string | null } }>('GET', '/api/v1/shops/me')
        .catch(() => null);
      if (shopR && shopR.status === 200 && shopR.data?.data?.timezone) {
        setShopTz(shopR.data.data.timezone);
      }
    } catch (err) {
      if (!opts?.silent) setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [api, router]);

  useEffect(() => {
    if (!api.token) return;
    void load();
  }, [api.token, load]);

  // ── Realtime: order lifecycle events (new/paid/ready/cancelled) refresh
  // the board silently. Falls back to a 30s poll while the relay is down.
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  const realtime = useShopRealtime(api.token, () => { void loadRef.current({ silent: true }); });

  // Live badge in the header mirrors connection state (same pattern as the
  // dashboard + print queue board).
  const realtimeBadge = realtime.authed ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--success-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success-text)]" title="Live updates connected">
      <span className="relative flex size-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-current" /></span>
      Live
    </span>
  ) : realtime.connected ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-tint-text)]">Connecting…</span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--label-2)]" title="Live relay unreachable — refreshing every 30s">30s refresh</span>
  );

  useEffect(() => {
    if (!api.token || realtime.authed) return;
    const t = setInterval(() => { void loadRef.current({ silent: true }); }, 30000);
    return () => clearInterval(t);
  }, [api.token, realtime.authed]);

  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    let result = orders;
    // Text search
    if (q) {
      result = result.filter((o) => {
        if ((o.tokenNumber ?? '').toLowerCase().includes(q)) return true;
        if ((o.orderNumber ?? '').toLowerCase().includes(q)) return true;
        if ((o.customerPhone ?? '').toLowerCase().includes(q)) return true;
        if ((o.customerName ?? '').toLowerCase().includes(q)) return true;
        if (digits && (o.customerPhone ?? '').replace(/\D/g, '').includes(digits)) return true;
        return false;
      });
    }
    // Date filter (Feature 6.7)
    if (dateFilter !== 'all') {
      // C8: CALENDAR-day windows in the SHOP's timezone (the dashboard /
      // analytics / daily-report definition) — not rolling 24h multiples
      // in the browser's zone. "Today" = the shop's today; "7d" = the 7
      // tz-local calendar days ending today.
      const tz = shopTz ?? 'Asia/Kolkata';
      const days = dateFilter === 'today' ? 1 : dateFilter === '7d' ? 7 : 30;
      const cutoff = zonedWindowStart(tz, days).getTime();
      result = result.filter((o) => new Date(o.createdAt).getTime() >= cutoff);
    }
    // Payment filter (Feature 6.7). "Refunded" = real refund records —
    // the refund service never sets Order.status='refunded' (refunds live
    // on the Refund model), so refundedPaise is the honest signal.
    if (paymentFilter !== 'all') {
      if (paymentFilter === 'paid') result = result.filter((o) => o.paidAt !== null);
      else if (paymentFilter === 'unpaid') result = result.filter((o) => o.paidAt === null && (o.refundedPaise ?? 0) === 0);
      else if (paymentFilter === 'refunded') result = result.filter((o) => (o.refundedPaise ?? 0) > 0);
    }
    // Sort (Feature 6.7) — applied ONCE here; every view below inherits it.
    result = [...result].sort((a, b) => {
      if (sortBy === 'newest') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      if (sortBy === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (sortBy === 'amount_desc') return b.totalAmountPaise - a.totalAmountPaise;
      return a.totalAmountPaise - b.totalAmountPaise;
    });
    return result;
  }, [orders, search, dateFilter, paymentFilter, sortBy, shopTz]);

  const mobileRows = useMemo(() => {
    switch (tab) {
      case 'waiting':
        // Payment-action queue: unpaid orders AND submitted payments
        // awaiting the shopkeeper's confirmation.
        return searched.filter(
          (o) => o.status === 'awaiting_payment' || o.status === 'payment_submitted',
        );
      case 'printing':
        // Work in progress: paid (payment confirmed, awaiting job
        // creation) + queued + printing + partially printed. Phase 12
        // [FIX]: `paid` was previously missing from every mobile tab — a
        // paid-but-not-yet-printed order was only reachable via “All”,
        // while the desktop kanban shows it in its Queued column.
        return searched.filter(
          (o) =>
            o.status === 'paid' ||
            o.status === 'queued' ||
            o.status === 'printing' ||
            o.status === 'partially_printed',
        );
      case 'done':
        return searched.filter(
          (o) =>
            o.status === 'ready' ||
            o.status === 'paid_on_pickup' ||
            o.status === 'collected',
        );
      case 'all':
        return searched;
      default:
        return [];
    }
  }, [searched, tab]);

  // The sort in `searched` is authoritative — no re-sorting here (the old
  // re-sort silently discarded the Sort-by control on desktop).
  const tableRows = useMemo(() => {
    if (tableFilter === 'unpaid')
      return searched.filter(
        (o) => o.status === 'awaiting_payment' || o.status === 'payment_submitted',
      );
    return searched;
  }, [searched, tableFilter]);

  const buckets = useMemo(() => {
    const map: Record<Column, OrderRow[]> = { awaiting: [], queued: [], printing: [], ready: [] };
    for (const o of searched) {
      const c = bucketFor(o.status);
      if (c) map[c].push(o);
    }
    // `searched` already carries the user's sort — buckets inherit it.
    return map;
  }, [searched]);

  const hiddenCount = useMemo(
    () => orders.filter((o) => o.status === 'cancelled' || o.status === 'refunded').length,
    [orders],
  );

  const counts = useMemo(
    () => ({
      waiting: orders.filter(
        (o) => o.status === 'awaiting_payment' || o.status === 'payment_submitted',
      ).length,
      printing: orders.filter(
        (o) =>
          o.status === 'paid' ||
          o.status === 'queued' ||
          o.status === 'printing' ||
          o.status === 'partially_printed',
      ).length,
      done: orders.filter(
        (o) =>
          o.status === 'ready' ||
          o.status === 'paid_on_pickup' ||
          o.status === 'collected',
      ).length,
      all: orders.length,
    }),
    [orders],
  );

  return (
    <div className="flex flex-col gap-4">
      <ShopPageHeader
        title="Orders"
        badge={realtimeBadge}
        description={
          <span aria-live="polite">
            {loading ? 'Loading…' : `${orders.length} order${orders.length === 1 ? '' : 's'}`}
            {hiddenCount > 0 ? ` · ${hiddenCount} cancelled or refunded` : ''}
          </span>
        }
        actions={
          /* onClick + router.push — a <Link> wrapping a <button> is invalid
             nested-interactive HTML (double tab stop, double activation). */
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

      {/* Search + filters — one toolbar, one select vocabulary */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:gap-3">
        <div className="min-w-0 flex-1 lg:max-w-sm">
          <Input
            label="Search orders"
            value={search}
            onChange={setSearch}
            placeholder="Name, phone, order number or code"
          />
        </div>
        <div className="flex flex-wrap items-end gap-2 sm:gap-3">
          <ShopSelect
            width="auto"
            label="Date"
            value={dateFilter}
            onChange={(v) => setDateFilter(v as typeof dateFilter)}
            options={[
              { value: 'all', label: 'All time' },
              { value: 'today', label: 'Today' },
              { value: '7d', label: 'Last 7 days' },
              { value: '30d', label: 'Last 30 days' },
            ]}
          />
          <ShopSelect
            width="auto"
            label="Payment"
            value={paymentFilter}
            onChange={(v) => setPaymentFilter(v as typeof paymentFilter)}
            options={[
              { value: 'all', label: 'All payments' },
              { value: 'paid', label: 'Paid' },
              { value: 'unpaid', label: 'Unpaid' },
              { value: 'refunded', label: 'Refunded' },
            ]}
          />
          <ShopSelect
            width="auto"
            label="Sort by"
            value={sortBy}
            onChange={(v) => setSortBy(v as typeof sortBy)}
            options={[
              { value: 'newest', label: 'Newest first' },
              { value: 'oldest', label: 'Oldest first' },
              { value: 'amount_desc', label: 'Amount: high to low' },
              { value: 'amount_asc', label: 'Amount: low to high' },
            ]}
          />
          <span aria-live="polite" className="pb-2 text-[13px] tabular-nums text-[var(--label-2)]">
            {loading ? '…' : `${searched.length} shown`}
          </span>
        </div>
      </div>

      {/* ── Mobile list (< lg): segmented tabs ── */}
      <div className="flex flex-col gap-4 lg:hidden">
        <SegmentedControl
          ariaLabel="Order status filter"
          value={tab}
          onChange={(v) => setTab(v as MobileTab)}
          options={[
            { value: 'waiting', label: `Waiting ${counts.waiting}` },
            { value: 'printing', label: `Printing ${counts.printing}` },
            { value: 'done', label: `Done ${counts.done}` },
            { value: 'all', label: `All ${counts.all}` },
          ]}
        />
        <Group padding="rows">
          {loading ? (
            <div className="flex flex-col gap-2 py-2" role="status">
              <SkeletonSecondary />
              <SkeletonSecondary />
              <SkeletonSecondary />
              <SkeletonSecondary />
            </div>
          ) : mobileRows.length === 0 ? (
            <div className="px-1 py-4">
              <EmptyState
                icon={<ClipboardList className="size-7" />}
                title="No orders here"
                description={
                  tab === 'waiting'
                    ? 'No payments waiting for confirmation.'
                    : tab === 'printing'
                      ? 'Nothing printing right now.'
                      : tab === 'done'
                        ? 'No finished orders yet.'
                        : search
                          ? 'Nothing matches that search.'
                          : 'Orders will appear here once customers order.'
                }
              />
            </div>
          ) : (
            mobileRows.map((o) => (
              <Link
                key={o.id}
                href={`/shop/orders/${o.id}`}
                className="flex min-h-[56px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-2 last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-medium text-[var(--label)]">
                    {o.customerName || o.customerPhone || 'Walk-in'}
                  </span>
                  <span className="block truncate text-sm text-[var(--label-2)]">
                    Order {o.tokenNumber ?? o.customerToken} · {formatINRFromPaise(o.totalAmountPaise)} · {timeAgoShort(o.createdAt)}
                  </span>
                </span>
                <StatusPill status={orderPillStatus(o.status)} label={orderStatusLabel(o.status)} />
              </Link>
            ))
          )}
        </Group>
      </div>

      {/* ── Desktop (>= lg): table / kanban toggle ── */}
      <div className="hidden flex-col gap-4 lg:flex">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl
            ariaLabel="Orders view"
            value={view}
            onChange={(v) => setView(v as DesktopView)}
            options={[
              { value: 'table', label: 'Table' },
              { value: 'kanban', label: 'Kanban' },
            ]}
          />
          {view === 'table' ? (
            <SegmentedControl
              ariaLabel="Table filter"
              value={tableFilter}
              onChange={(v) => setTableFilter(v as 'all' | 'unpaid')}
              options={[
                { value: 'all', label: 'All orders' },
                { value: 'unpaid', label: 'Unpaid' },
              ]}
            />
          ) : null}
        </div>

        {view === 'table' ? (
          <Group>
            {loading ? (
              <div className="flex flex-col gap-2 py-2" role="status">
                <SkeletonSecondary />
                <SkeletonSecondary />
                <SkeletonSecondary />
                <SkeletonSecondary />
                <SkeletonSecondary />
                <SkeletonSecondary />
              </div>
            ) : tableRows.length === 0 ? (
              <EmptyState
                icon={<ClipboardList className="size-7" />}
                title="No orders found"
                description={
                  search
                    ? 'Nothing matches that search.'
                    : tableFilter === 'unpaid'
                      ? 'No unpaid orders.'
                      : 'Orders will appear here once customers order.'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left">
                  <thead>
                    <tr className="text-xs text-[var(--label-2)]">
                      <th scope="col" className="py-2 pr-2 font-medium">Customer</th>
                      <th scope="col" className="py-2 pr-2 text-right font-medium">Total</th>
                      <th scope="col" className="py-2 pr-2 font-medium">Status</th>
                      <th scope="col" className="py-2 font-medium">Age</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((o) => (
                      <tr key={o.id} className="border-t border-[var(--hairline)]">
                        <td className="py-3 pr-2">
                          <Link
                            href={`/shop/orders/${o.id}`}
                            className="text-[15px] font-medium text-[var(--label)] hover:text-[var(--accent)] hover:underline transition-colors"
                          >
                            {o.customerName || o.customerPhone || 'Walk-in'}
                          </Link>
                          <span className="block text-xs text-[var(--label-2)]">
                            Order {o.tokenNumber ?? o.customerToken}
                          </span>
                        </td>
                        <td className="py-3 pr-2 text-right text-[15px] tabular-nums text-[var(--label)]">
                          {formatINRFromPaise(o.totalAmountPaise)}
                        </td>
                        <td className="py-3 pr-2">
                          <StatusPill status={orderPillStatus(o.status)} label={orderStatusLabel(o.status)} />
                        </td>
                        <td className="py-3 text-sm text-[var(--label-2)]">
                          {timeAgoShort(o.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="pt-3 text-xs text-[var(--label-2)]">
                  Split and printer show on the order detail page — open an order to see its colour / B&amp;W split.
                </p>
              </div>
            )}
          </Group>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 items-start gap-3">
            {loading
              ? COLUMN_DEFS.map((col) => (
                  <div key={col.key} className="rounded-[var(--radius-group)] bg-[var(--fill)] p-3" aria-hidden="true">
                    <div className="px-1 pb-2">
                      <SkeletonSecondary width="short" />
                    </div>
                    <div className="flex flex-col gap-2">
                      <div className="rounded-[var(--radius-input)] bg-[var(--surface)] p-3"><SkeletonSecondary /></div>
                      <div className="rounded-[var(--radius-input)] bg-[var(--surface)] p-3"><SkeletonSecondary /></div>
                    </div>
                  </div>
                ))
              : COLUMN_DEFS.map((col) => {
              const rows = buckets[col.key];
              return (
                <div
                  key={col.key}
                  className="rounded-[var(--radius-group)] bg-[var(--fill)] p-3"
                >
                  <div className="flex items-center justify-between px-1 pb-2">
                    <h2 className="text-sm font-semibold text-[var(--label)]">{col.label}</h2>
                    <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[var(--label-2)]">
                      {rows.length}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {rows.length === 0 ? (
                      <p className="px-1 py-3 text-center text-sm text-[var(--label-2)]">
                        No orders
                      </p>
                    ) : (
                      rows.map((o) => (
                        <Link
                          key={o.id}
                          href={`/shop/orders/${o.id}`}
                          className="rounded-[var(--radius-input)] bg-[var(--surface)] p-3 shadow-sm hover:shadow transition-shadow"
                        >
                          <span className="block truncate text-[15px] font-medium text-[var(--label)]">
                            {o.customerName || o.customerPhone || 'Walk-in'}
                          </span>
                          <span className="mt-0.5 block truncate text-sm text-[var(--label-2)]">
                            Order {o.tokenNumber ?? o.customerToken} · {formatINRFromPaise(o.totalAmountPaise)} · {timeAgoShort(o.createdAt)}
                          </span>
                          <span className="mt-2 block">
                            <StatusPill status={orderPillStatus(o.status)} label={orderStatusLabel(o.status)} />
                          </span>
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
