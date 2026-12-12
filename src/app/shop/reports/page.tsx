'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ShopPageHeader } from '@/components/clear/shop-page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { CardSkeleton, TableSkeleton } from '@/components/shared/loading-skeleton';
import { OrderStatusBadge, ORDER_STATUS_CONFIG } from '@/components/shared/status-indicator';
import { formatINRFromPaise } from '@platform/utils';
import { formatDate } from '@/lib/utils';
import { zonedWindowStart, getZonedDayBounds } from '@/lib/utils/timezone';
import {
  Loader2,
  RefreshCw,
  Download,
  IndianRupee,
  Clock,
  RotateCcw,
  Receipt,
  Users,
  FileBarChart,
  Calendar,
  TrendingUp,
  TrendingDown,
  ShoppingBag,
  Trophy,
  Zap,
  ArrowUpRight,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';

/**
 * Reports & analytics page — premium dashboard redesign.
 *
 * All metrics are derived CLIENT-SIDE from the orders list
 * (`GET /api/v1/shops/me/orders?limit=200`). The dedicated analytics
 * endpoint may be gated (HTTP 403) on the free tier, so we deliberately
 * avoid depending on it — the shopkeeper gets a useful report regardless
 * of their subscription.
 *
 * Visualizations (recharts):
 *   - Revenue trend area chart (daily collected revenue, gradient fill)
 *   - Orders by status donut chart (colour-coded by lifecycle stage)
 *   - Daily volume bar chart (orders per day, violet bars)
 *   - Hourly distribution bar chart (peak-hour heatmap)
 *   - Top customers with horizontal value bars
 *
 * Branding: steel-blue (#334E68) + brand green (#15803D) — the shopkeeper
 * visual identity. Charts use violet accents with semantic status colours.
 */

type DateRange = 'today' | '7d' | '30d' | 'all';

interface OrderRow {
  id: string;
  customerToken: string;
  tokenNumber?: string | null;
  /** The FULL order status machine (aligned with ORDER_STATUSES — the old
   * narrow union hid payment_submitted/queued/partially_printed/… from
   * the type checker, which is exactly how the divergent paid-definitions
   * went unnoticed). */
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

interface CustomerAgg {
  phone: string;
  totalOrders: number;
  totalValuePaise: number;
  lastOrderAt: string;
}

const RANGE_LABEL: Record<DateRange, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  all: 'All time',
};

/** Status colours for charts — aligned with ORDER_STATUS_CONFIG variants. */
const STATUS_COLORS: Record<string, string> = {
  awaiting_payment: '#D97706',
  paid: '#0EA5E9',
  printing: '#15803D',
  ready: '#22C55E',
  collected: '#16A34A',
  cancelled: '#DC2626',
  refunded: '#94A3B8',
};

const BRAND_GREEN = '#15803D';
const GREEN_SOFT = '#6EE7A8';
const STEEL = '#334E68';

/** True if the ISO timestamp falls inside the selected range — CALENDAR
 * days in the SHOP's timezone (audit C8: was browser-local / rolling
 * 24h multiples, disagreeing with the dashboard's calendar-day "today"). */
function withinRange(iso: string, range: DateRange, tz: string): boolean {
  if (range === 'all') return true;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  const days = range === 'today' ? 1 : range === '7d' ? 7 : 30;
  return t >= zonedWindowStart(tz, days).getTime();
}

/** Statuses that represent successfully collected revenue — ALIGNED with
 * the analytics route's COLLECTED_STATUSES (audit C1 unification: the old
 * set {paid, printing, ready, collected} excluded queued /
 * partially_printed / paid_on_pickup, so the reports page understated
 * collected revenue relative to the dashboard and the analytics API). */
const COLLECTED_STATUSES = new Set([
  'paid',
  'queued',
  'printing',
  'partially_printed',
  'ready',
  'collected',
  'paid_on_pickup',
]);

/** Custom tooltip for recharts — shopkeeper styled. */
function ChartTooltip({ active, payload, label, formatter }: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number; color?: string; payload?: Record<string, unknown> }>;
  label?: string;
  formatter?: (v: number) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-[var(--shop-border)] bg-[var(--shop-surface)] px-3 py-2 shadow-lg">
      {label && (
        <p className="mb-1 text-xs font-medium text-[var(--shop-ink-3)]">{label}</p>
      )}
      {payload.map((entry, i) => (
        <div key={i} className="flex items-center gap-2 text-sm">
          {entry.color && (
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: entry.color }}
              aria-hidden="true"
            />
          )}
          <span className="font-medium text-[var(--shop-ink)]">
            {formatter && typeof entry.value === 'number' ? formatter(entry.value) : entry.value}
          </span>
          {entry.name && (
            <span className="text-[var(--shop-ink-3)]">{entry.name}</span>
          )}
        </div>
      ))}
    </div>
  );
}

export default function ReportsPage() {
  const api = useApiClient();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<DateRange>('30d');
  // C8: the shop's timezone — every calendar bucket below uses it.
  const [shopTz, setShopTz] = useState<string>('Asia/Kolkata');

  useEffect(() => {
    document.title = 'Reports · Printelyx';
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [r, shopR] = await Promise.all([
          api.request<{
            data?: OrderRow[];
            error?: { message?: string };
          }>('GET', '/api/v1/shops/me/orders?limit=200'),
          // Best-effort timezone fetch (C8) — falls back to the product
          // default zone, never blocks the report.
          api
            .request<{ data?: { timezone?: string | null } }>('GET', '/api/v1/shops/me')
            .catch(() => null),
        ]);
        if (shopR && shopR.status === 200 && shopR.data?.data?.timezone) {
          setShopTz(shopR.data.data.timezone);
        }
        if (r.status === 200 && r.data?.data) {
          setOrders(r.data.data);
        } else if (r.status === 401) {
          setError('Session expired. Please log in again.');
        } else {
          setError(r.data?.error?.message ?? 'Could not load orders for the report.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Network error');
      } finally {
        if (silent) setRefreshing(false);
        else setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // ── Filter orders by the selected date range ──
  const rangedOrders = useMemo(
    () => orders.filter((o) => withinRange(o.createdAt, range, shopTz)),
    [orders, range, shopTz],
  );

  // Per-day aggregation of the ranged orders (orders + collected) —
  // tz-LOCAL day keys (was toISOString().slice(0,10) = UTC days, which
  // put every pre-5:30am IST order on the previous day).
  const daily = useMemo(() => {
    const dayKeyOf = new Intl.DateTimeFormat('en-CA', {
      timeZone: shopTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const map = new Map<string, { date: string; orders: number; collectedPaise: number; revenuePaise: number }>();
    for (const o of rangedOrders) {
      const key = dayKeyOf.format(new Date(o.createdAt));
      const row = map.get(key) ?? { date: key, orders: 0, collectedPaise: 0, revenuePaise: 0 };
      row.orders += 1;
      if (COLLECTED_STATUSES.has(o.status)) {
        row.collectedPaise += Math.max(0, o.totalAmountPaise - (o.refundedPaise ?? 0));
        row.revenuePaise += o.totalAmountPaise;
      }
      map.set(key, row);
    }
    return Array.from(map.values()).sort((a, b) => (a.date < b.date ? -1 : 1));
  }, [rangedOrders, shopTz]);

  // ── Hourly distribution (peak-hour heatmap) — tz-LOCAL hours (was
  // browser-local getHours, the C8 twin of the analytics route's old
  // getUTCHours bug that shifted Kolkata orders 5h30m). ──
  const hourly = useMemo(() => {
    const hourOf = new Intl.DateTimeFormat('en-GB', {
      timeZone: shopTz,
      hour: '2-digit',
      hour12: false,
    });
    const buckets = new Array(24).fill(0) as number[];
    for (const o of rangedOrders) {
      const h = parseInt(hourOf.format(new Date(o.createdAt)), 10);
      buckets[Number.isNaN(h) ? 0 : h % 24] = (buckets[Number.isNaN(h) ? 0 : h % 24] ?? 0) + 1;
    }
    return buckets.map((count, hour) => ({ hour: `${hour}:00`, hourShort: `${hour}h`, count }));
  }, [rangedOrders, shopTz]);
  const maxHourly = useMemo(() => Math.max(...hourly.map((h) => h.count), 1), [hourly]);
  const peakHour = useMemo(() => {
    const idx = hourly.findIndex((h) => h.count === maxHourly);
    return idx >= 0 ? idx : null;
  }, [hourly, maxHourly]);

  // ── Revenue summary — collected is NET of refunds (the refund service
  // never sets Order.status='refunded'; refundedPaise is the truth) ──
  const summary = useMemo(() => {
    let collectedPaise = 0;
    let pendingPaise = 0;
    let refundedPaise = 0;
    let paidCount = 0;
    let pendingCount = 0;
    let refundedCount = 0;
    for (const o of rangedOrders) {
      const refundedOnOrder = o.refundedPaise ?? 0;
      if (refundedOnOrder > 0) {
        refundedPaise += refundedOnOrder;
        refundedCount += 1;
      }
      if (o.status === 'awaiting_payment' || o.status === 'payment_submitted') {
        pendingPaise += o.totalAmountPaise;
        pendingCount += 1;
      } else if (COLLECTED_STATUSES.has(o.status)) {
        collectedPaise += Math.max(0, o.totalAmountPaise - refundedOnOrder);
        paidCount += 1;
      }
    }
    return { paidPaise: collectedPaise, pendingPaise, refundedPaise, paidCount, pendingCount, refundedCount };
  }, [rangedOrders]);

  // ── Previous-period comparison (for trend arrows) — the SAME tz-local
  // calendar windows, shifted one period back (C8). ──
  const prevSummary = useMemo(() => {
    const days = range === 'today' ? 1 : range === '7d' ? 7 : range === '30d' ? 30 : null;
    if (days === null) return null; // no comparison for all-time
    // Current window start in tz; the previous window is the `days` days
    // before that. zonedWindowStart walks day keys, so subtracting
    // days*24h from the current start and re-deriving the day start keeps
    // DST-observing zones correct.
    const curStart = zonedWindowStart(shopTz, days);
    const prevStartDate = new Date(curStart.getTime() - days * 24 * 60 * 60 * 1000);
    const prevDayKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: shopTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(prevStartDate);
    const prevStart = getZonedDayBounds(prevDayKey, shopTz).start.getTime();
    const prevEnd = curStart.getTime() - 1;
    const prevOrders = orders.filter((o) => {
      const t = new Date(o.createdAt).getTime();
      return t >= prevStart && t <= prevEnd;
    });
    let paidPaise = 0;
    for (const o of prevOrders) {
      if (COLLECTED_STATUSES.has(o.status)) {
        paidPaise += Math.max(0, o.totalAmountPaise - (o.refundedPaise ?? 0));
      }
    }
    return { paidPaise, paidCount: prevOrders.filter((o) => COLLECTED_STATUSES.has(o.status)).length };
  }, [orders, range, shopTz]);

  const revenueTrendPct = useMemo(() => {
    if (!prevSummary || prevSummary.paidPaise === 0) return null;
    return Math.round(((summary.paidPaise - prevSummary.paidPaise) / prevSummary.paidPaise) * 100);
  }, [summary, prevSummary]);

  // ── Orders by status breakdown (for donut) ──
  const statusBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of rangedOrders) {
      counts.set(o.status, (counts.get(o.status) ?? 0) + 1);
    }
    const known = Object.keys(ORDER_STATUS_CONFIG).filter((s) => counts.has(s));
    const unknown = Array.from(counts.keys()).filter((s) => !ORDER_STATUS_CONFIG[s]);
    return [...known, ...unknown]
      .map((status) => ({
        status,
        count: counts.get(status) ?? 0,
        color: STATUS_COLORS[status] ?? '#94A3B8',
      }))
      .sort((a, b) => b.count - a.count);
  }, [rangedOrders]);

  // ── Top customers by order value ──
  const customerAgg = useMemo(() => {
    const map = new Map<string, CustomerAgg>();
    for (const o of rangedOrders) {
      const phone = (o.customerPhone ?? '').trim();
      if (!phone) continue;
      const existing = map.get(phone);
      if (existing) {
        existing.totalOrders += 1;
        existing.totalValuePaise += o.totalAmountPaise;
        if (new Date(o.createdAt).getTime() > new Date(existing.lastOrderAt).getTime()) {
          existing.lastOrderAt = o.createdAt;
        }
      } else {
        map.set(phone, {
          phone,
          totalOrders: 1,
          totalValuePaise: o.totalAmountPaise,
          lastOrderAt: o.createdAt,
        });
      }
    }
    return map;
  }, [rangedOrders]);

  const topCustomers = useMemo(
    () =>
      Array.from(customerAgg.values())
        .sort((a, b) => b.totalValuePaise - a.totalValuePaise)
        .slice(0, 10),
    [customerAgg],
  );
  const uniqueCustomers = customerAgg.size;
  const topCustomerMaxPaise = useMemo(
    () => topCustomers.reduce((m, c) => Math.max(m, c.totalValuePaise), 0),
    [topCustomers],
  );

  // ── CSV export of the ranged orders ──
  const exportCSV = () => {
    if (rangedOrders.length === 0) return;
    const rows = [
      ['Token', 'Customer Phone', 'Status', 'Amount (INR)', 'Paid At', 'Created At'],
      ...rangedOrders.map((o) => [
        o.tokenNumber ?? o.customerToken,
        o.customerPhone ?? '',
        o.status,
        (o.totalAmountPaise / 100).toFixed(2),
        o.paidAt ?? '',
        o.createdAt,
      ]),
    ];
    const csv = rows
      .map((r) =>
        r
          .map((c) => {
            const raw = String(c).replace(/"/g, '""');
            const safe = /^[=+\-@]/.test(raw) ? ` ${raw}` : raw;
            return `"${safe}"`;
          })
          .join(','),
      )
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const aovPaise = summary.paidCount > 0 ? Math.round(summary.paidPaise / summary.paidCount) : 0;
  const refundRate = rangedOrders.length > 0 ? Math.round((summary.refundedCount / rangedOrders.length) * 100) : 0;
  const completionRate = rangedOrders.length > 0
    ? Math.round(((summary.paidCount) / rangedOrders.length) * 100)
    : 0;

  // ── Render: loading ──
  if (loading) {
    return (
      <div className="space-y-6">
        <ShopPageHeader
          title="Reports & Analytics"
          description="Revenue, order status, and top customers for the selected period."
        />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <TableSkeleton rows={6} cols={4} />
      </div>
    );
  }

  // ── Render: hard error (no data loaded) ──
  if (error && orders.length === 0) {
    return (
      <div className="space-y-6">
        <ShopPageHeader
          title="Reports & Analytics"
          description="Revenue, order status, and top customers for the selected period."
        />
        <Card className="border-danger/30 bg-danger-soft">
          <CardHeader>
            <CardTitle className="text-base text-danger">
              Couldn&apos;t load the report
            </CardTitle>
            <CardDescription className="text-danger">{error}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => void load()}
              variant="outline"
              size="sm"
              className="min-h-[44px] gap-1.5"
            >
              <RefreshCw className="size-4" /> Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ShopPageHeader
        title="Reports & Analytics"
        description="Revenue, order status, and top customers for the selected period."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={range} onValueChange={(v) => setRange(v as DateRange)}>
              <SelectTrigger
                size="sm"
                className="min-h-[44px] w-[150px] gap-1.5"
                aria-label="Filter by date range"
              >
                <Calendar className="size-4 opacity-70" aria-hidden="true" />
                <SelectValue placeholder="Date range" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="all">All time</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load(true)}
              disabled={refreshing}
              className="min-h-[44px] gap-1.5"
              aria-label="Refresh report"
            >
              {refreshing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={exportCSV}
              disabled={rangedOrders.length === 0}
              className="min-h-[44px] gap-1.5"
              aria-label="Download CSV"
            >
              <Download className="size-4" />
              <span className="hidden sm:inline">CSV</span>
            </Button>
          </div>
        }
      />

      {error && (
        <Card className="border-warning/30 bg-warning-soft">
          <CardContent className="flex flex-col gap-2 p-4 text-sm text-warning-foreground sm:flex-row sm:items-center sm:justify-between">
            <span role="alert">{error}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={refreshing}
              className="min-h-[36px] gap-1.5"
            >
              <RefreshCw className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Range context banner */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <FileBarChart className="size-4" aria-hidden="true" />
        <span>
          Showing <span className="font-medium text-foreground tabular-nums">{rangedOrders.length}</span>{' '}
          order{rangedOrders.length === 1 ? '' : 's'} for{' '}
          <span className="font-medium text-foreground">{RANGE_LABEL[range]}</span>.
        </span>
      </div>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* HERO KPI STRIP — 4 premium stat cards with trend indicators      */}
      {/* ════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiCard
          label="Total Revenue"
          value={formatINRFromPaise(summary.paidPaise)}
          subtitle={`${summary.paidCount} paid order${summary.paidCount === 1 ? '' : 's'}`}
          icon={<IndianRupee className="size-5" aria-hidden="true" />}
          accent={STEEL}
          trend={revenueTrendPct}
        />
        <KpiCard
          label="Pending Revenue"
          value={formatINRFromPaise(summary.pendingPaise)}
          subtitle={`${summary.pendingCount} awaiting payment`}
          icon={<Clock className="size-5" aria-hidden="true" />}
          accent="#D97706"
        />
        <KpiCard
          label="Avg Order Value"
          value={formatINRFromPaise(aovPaise)}
          subtitle={`${completionRate}% completion rate`}
          icon={<ShoppingBag className="size-5" aria-hidden="true" />}
          accent={BRAND_GREEN}
        />
        <KpiCard
          label="Unique Customers"
          value={String(uniqueCustomers)}
          subtitle={`${rangedOrders.length} total order${rangedOrders.length === 1 ? '' : 's'}`}
          icon={<Users className="size-5" aria-hidden="true" />}
          accent="#0EA5E9"
        />
      </div>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* REVENUE TREND + STATUS DONUT — two-column on desktop             */}
      {/* ════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Revenue trend area chart — spans 2 columns */}
        <Card className="bg-surface lg:col-span-2">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <TrendingUp className="size-4 text-brand" aria-hidden="true" />
                  Revenue Trend
                </CardTitle>
                <CardDescription className="text-sm text-muted-foreground">
                  Daily collected revenue — {RANGE_LABEL[range]}
                </CardDescription>
              </div>
              {revenueTrendPct !== null && (
                <TrendBadge pct={revenueTrendPct} />
              )}
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            {daily.length === 0 ? (
              <EmptyState
                className="py-12"
                icon={<TrendingUp className="size-6" />}
                title="No revenue data"
                description="Collected revenue appears here once orders are paid."
              />
            ) : (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={daily} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="revGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={BRAND_GREEN} stopOpacity={0.35} />
                        <stop offset="100%" stopColor={BRAND_GREEN} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickFormatter={(v: string) => {
                        const d = new Date(v);
                        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
                      }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                      minTickGap={32}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickFormatter={(v: number) => `₹${(v / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`}
                      axisLine={false}
                      tickLine={false}
                      width={64}
                    />
                    <Tooltip
                      content={<ChartTooltip formatter={(v) => formatINRFromPaise(v)} />}
                    />
                    <Area
                      type="monotone"
                      dataKey="collectedPaise"
                      name="Collected"
                      stroke={BRAND_GREEN}
                      strokeWidth={2.5}
                      fill="url(#revGradient)"
                      dot={false}
                      activeDot={{ r: 5, fill: BRAND_GREEN, stroke: '#fff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Orders by status donut */}
        <Card className="bg-surface">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Receipt className="size-4 text-brand" aria-hidden="true" />
              Order Status
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              Distribution across lifecycle
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            {rangedOrders.length === 0 ? (
              <EmptyState
                className="py-12"
                icon={<Receipt className="size-6" />}
                title="No orders"
                description="Orders appear here once customers place them."
              />
            ) : (
              <>
                <div className="relative h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={statusBreakdown}
                        dataKey="count"
                        nameKey="status"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={78}
                        paddingAngle={2}
                        stroke="none"
                      >
                        {statusBreakdown.map((entry) => (
                          <Cell key={entry.status} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        content={<ChartTooltip />}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-bold tabular-nums text-foreground">
                      {rangedOrders.length}
                    </span>
                    <span className="text-xs text-muted-foreground">orders</span>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5">
                  {statusBreakdown.slice(0, 5).map(({ status, count, color }) => (
                    <div key={status} className="flex items-center gap-2 text-sm">
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                        aria-hidden="true"
                      />
                      <span className="flex-1 truncate text-muted-foreground">
                        {ORDER_STATUS_CONFIG[status]?.label ?? status}
                      </span>
                      <span className="font-medium tabular-nums text-foreground">{count}</span>
                      <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">
                        {rangedOrders.length > 0 ? Math.round((count / rangedOrders.length) * 100) : 0}%
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* DAILY VOLUME BAR + HOURLY HEATMAP — two-column on desktop        */}
      {/* ════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Daily orders bar chart */}
        <Card className="bg-surface">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <FileBarChart className="size-4 text-brand" aria-hidden="true" />
              Daily Order Volume
            </CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              Number of orders received per day
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            {daily.length === 0 ? (
              <EmptyState
                className="py-12"
                icon={<FileBarChart className="size-6" />}
                title="No orders in this period"
                description="Try a wider date range."
              />
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={daily} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={BRAND_GREEN} stopOpacity={0.95} />
                        <stop offset="100%" stopColor={GREEN_SOFT} stopOpacity={0.7} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      tickFormatter={(v: string) => {
                        const d = new Date(v);
                        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
                      }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      width={32}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ fill: '#F1EFFF', fillOpacity: 0.5 }}
                    />
                    <Bar
                      dataKey="orders"
                      name="Orders"
                      fill="url(#barGradient)"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={42}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Hourly distribution */}
        <Card className="bg-surface">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <Zap className="size-4 text-brand" aria-hidden="true" />
                  Peak Hours
                </CardTitle>
                <CardDescription className="text-sm text-muted-foreground">
                  When customers place orders
                </CardDescription>
              </div>
              {peakHour !== null && hourly[peakHour]?.count > 0 && (
                <div className="rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand">
                  Peak: {peakHour}:00 — {peakHour + 1}:00
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent className="pt-2">
            {rangedOrders.length === 0 ? (
              <EmptyState
                className="py-12"
                icon={<Zap className="size-6" />}
                title="No data"
                description="Hourly distribution appears with order data."
              />
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourly} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="hourShort"
                      tick={{ fontSize: 10, fill: '#64748B' }}
                      axisLine={{ stroke: '#E2E8F0' }}
                      tickLine={false}
                      interval={2}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      allowDecimals={false}
                      axisLine={false}
                      tickLine={false}
                      width={32}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ fill: '#F1EFFF', fillOpacity: 0.5 }}
                    />
                    <Bar
                      dataKey="count"
                      name="Orders"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={20}
                    >
                      {hourly.map((entry, i) => (
                        <Cell
                          key={i}
                          fill={i === peakHour ? STEEL : GREEN_SOFT}
                          fillOpacity={entry.count === 0 ? 0.25 : 1}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* TOP CUSTOMERS — with visual value bars                            */}
      {/* ════════════════════════════════════════════════════════════════ */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Trophy className="size-4 text-brand" aria-hidden="true" />
            Top Customers by Order Value
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            The 10 customers who spent the most in this period.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {topCustomers.length === 0 ? (
            <EmptyState
              className="px-4 py-12"
              icon={<Users className="size-6" />}
              title="No customer data yet"
              description="Customers with a phone number appear here once they place an order."
            />
          ) : (
            <div className="space-y-1 p-4 pt-0">
              {topCustomers.map((c, idx) => {
                const pct = topCustomerMaxPaise > 0 ? Math.round((c.totalValuePaise / topCustomerMaxPaise) * 100) : 0;
                const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : null;
                return (
                  <div
                    key={c.phone}
                    className="group flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-muted/50"
                  >
                    <div className="flex w-7 shrink-0 items-center justify-center">
                      {medal ? (
                        <span className="text-base" aria-hidden="true">{medal}</span>
                      ) : (
                        <span className="text-sm font-medium tabular-nums text-muted-foreground">{idx + 1}</span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-sm tabular-nums text-foreground">
                          {c.phone}
                        </span>
                        <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                          {formatINRFromPaise(c.totalValuePaise)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              background: idx === 0
                                ? `linear-gradient(90deg, ${STEEL}, ${BRAND_GREEN})`
                                : BRAND_GREEN,
                            }}
                            aria-hidden="true"
                          />
                        </div>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {c.totalOrders} order{c.totalOrders === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ════════════════════════════════════════════════════════════════ */}
      {/* PERIOD TOTALS — compact stat grid                                  */}
      {/* ════════════════════════════════════════════════════════════════ */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <TrendingUp className="size-4 text-brand" aria-hidden="true" />
            Period Snapshot
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            A quick snapshot of {RANGE_LABEL[range].toLowerCase()}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatTile
              label="Total Orders"
              value={String(rangedOrders.length)}
              icon={<ShoppingBag className="size-4" aria-hidden="true" />}
            />
            <StatTile
              label="Avg Paid Order"
              value={formatINRFromPaise(aovPaise)}
              icon={<IndianRupee className="size-4" aria-hidden="true" />}
            />
            <StatTile
              label="Unique Customers"
              value={String(uniqueCustomers)}
              icon={<Users className="size-4" aria-hidden="true" />}
            />
            <StatTile
              label="Refund Rate"
              value={`${refundRate}%`}
              icon={<RotateCcw className="size-4" aria-hidden="true" />}
              tone={refundRate > 5 ? 'warning' : 'neutral'}
            />
          </div>
          {/* Detailed per-day table — collapsible reference */}
          {daily.length > 0 && (
            <details className="mt-4 group">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
                <ArrowUpRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />
                Detailed daily breakdown
              </summary>
              <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                <Table className="min-w-[480px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Day</TableHead>
                      <TableHead className="text-right">Orders</TableHead>
                      <TableHead className="pr-4 text-right">Collected</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {daily.map((d) => (
                      <TableRow key={d.date}>
                        <TableCell className="pl-4 text-sm">{formatDate(d.date)}</TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {d.orders}
                        </TableCell>
                        <TableCell className="pr-4 text-right font-mono font-medium tabular-nums">
                          {formatINRFromPaise(d.collectedPaise)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/* ── Local UI helpers ────────────────────────────────────────────────── */

/** Premium KPI card with icon, large value, trend badge. */
function KpiCard({
  label,
  value,
  subtitle,
  icon,
  accent,
  trend,
}: {
  label: string;
  value: string;
  subtitle: string;
  icon: React.ReactNode;
  accent: string;
  trend?: number | null;
}) {
  return (
    <Card className="bg-surface overflow-hidden">
      <CardContent className="relative p-5">
        {/* Accent stripe */}
        <div
          className="absolute inset-x-0 top-0 h-1"
          style={{ backgroundColor: accent }}
          aria-hidden="true"
        />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-muted-foreground">{label}</p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-foreground lg:text-[28px]">
              {value}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
          </div>
          <div
            className="flex size-10 shrink-0 items-center justify-center rounded-xl"
            style={{ backgroundColor: `${accent}1A`, color: accent }}
            aria-hidden="true"
          >
            {icon}
          </div>
        </div>
        {trend !== undefined && trend !== null && (
          <div className="mt-3 flex items-center gap-1.5">
            <TrendBadge pct={trend} small />
            <span className="text-xs text-muted-foreground">vs previous period</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Trend badge — green up arrow / red down arrow. */
function TrendBadge({ pct, small }: { pct: number; small?: boolean }) {
  const isUp = pct >= 0;
  const Icon = isUp ? TrendingUp : TrendingDown;
  const tone = isUp ? 'text-success' : 'text-danger';
  const bg = isUp ? 'bg-success-soft' : 'bg-danger-soft';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${tone} ${bg} ${small ? '' : 'px-2.5 py-1'}`}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {isUp ? '+' : ''}{pct}%
    </span>
  );
}

/** Compact stat tile for the period snapshot grid. */
function StatTile({
  label,
  value,
  icon,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  icon: React.ReactNode;
  tone?: 'neutral' | 'warning';
}) {
  return (
    <div
      className={[
        'rounded-lg border bg-card p-3',
        tone === 'warning' ? 'border-warning/30' : 'border-border',
      ].join(' ')}
    >
      <div className="flex items-center gap-1.5 text-muted-foreground">
        {icon}
        <p className="text-xs font-medium">{label}</p>
      </div>
      <p className="mt-1.5 text-lg font-semibold tabular-nums text-foreground">
        {value}
      </p>
    </div>
  );
}
