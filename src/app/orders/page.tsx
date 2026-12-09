'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, FileText, Loader2, Printer, RotateCcw, Search, X } from 'lucide-react';
import { AppScreen, CircularIconButton } from '@/components/clear/app-screen';
import { AppCard, ChevronRow, IconTile, OrderProgress } from '@/components/clear/app-ui';
import { SegmentedControl } from '@/components/clear/segmented-control';
import {
  readRecentOrders, forgetOrder, type RecentOrderSummary,
} from '@/lib/customer/recent-orders';
import { mapToPill, statusLabel, isTerminalStatus } from '@/lib/customer/order-status-mapping';
import { useApiClient } from '@/components/portal/use-api-client';

const OTP_ENABLED = process.env.NEXT_PUBLIC_OTP_ENABLED === 'true';

/**
 * /orders — "Orders" (Dec 2026 app-screen redesign, reference: Orders@2x).
 *
 * Real data, two sources merged into one list (most recent first, deduped
 * by tracking token — the device entry wins because it carries the pickup
 * code snapshot):
 *   - Signed in as a customer: order history from the server
 *     (GET /api/v1/customer/orders) — orders placed while signed in,
 *     across all devices.
 *   - This device: recent orders from localStorage (guest orders and
 *     anything placed on this device before signing in).
 *
 * Layout per the reference: large "Orders" title + circular search button,
 * Active / Past segmented control, live order cards (icon tile, status line,
 * pickup code, 4-step progress bar), an "Earlier" section of finished
 * orders, and a "Find an order" row into /track.
 */

interface AccountOrder {
  token: string;
  orderNumber: string | null;
  shopName: string | null;
  shopSlug: string | null;
  status: string;
  totalAmountPaise: number;
  placedAt: string;
}

/** One merged row — either a device entry or an account entry. */
type OrderRow = {
  token: string;
  orderNumber: string | null;
  shopName: string;
  /** For the reorder FILES_EXPIRED fallback link back to /s/[slug]. */
  shopSlug: string | null;
  pickupCode: string | null;
  totalPaise: number | null;
  status: string;
  placedAt: string;
};

/** Per-row state for the compact Reorder action (keyed by tracking token). */
type RowReorderState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'expired'; shopSlug: string | null };

const ACTIVE_STATUSES = new Set([
  'draft', 'awaiting_payment', 'payment_submitted', 'paid', 'queued',
  'printing', 'partially_printed', 'ready', 'paid_on_pickup',
]);

/** Lifecycle position 1–4 for the card progress bar (placed → paid → printing → ready). */
function progressFilled(status: string): number {
  switch (status) {
    case 'draft':
    case 'awaiting_payment':
    case 'payment_submitted':
      return 1;
    case 'paid':
    case 'queued':
      return 2;
    case 'printing':
    case 'partially_printed':
      return 3;
    case 'ready':
    case 'paid_on_pickup':
    case 'collected':
      return 4;
    default:
      return 1;
  }
}

export default function MyOrdersPage() {
  const router = useRouter();
  const [deviceOrders, setDeviceOrders] = useState<RecentOrderSummary[] | null>(null);
  const [accountOrders, setAccountOrders] = useState<AccountOrder[] | null>(null);
  const [tab, setTab] = useState<'active' | 'past'>('active');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [reorderState, setReorderState] = useState<Record<string, RowReorderState>>({});
  const api = useApiClient();
  const signedInAsCustomer = Boolean(api.ready && api.token && api.role === 'customer');

  useEffect(() => { setDeviceOrders(readRecentOrders()); }, []);

  useEffect(() => {
    if (!signedInAsCustomer) {
      setAccountOrders(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const r = await api.request<{ data?: { orders?: AccountOrder[] }; error?: { message?: string } }>(
          'GET',
          '/api/v1/customer/orders',
        );
        if (!cancelled && r.status === 200 && r.data?.data) {
          setAccountOrders(r.data.data.orders ?? []);
        }
      } catch {
        // Server history is a bonus on top of the device list — a failed
        // fetch leaves the device list as the whole page, like guests see.
        if (!cancelled) setAccountOrders([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedInAsCustomer, api]);

  // Merged, deduped, newest-first list. Device entries win collisions
  // (they carry the pickup-code snapshot); account rows fill the rest.
  const rows: OrderRow[] | null = useMemo(() => {
    if (deviceOrders === null) return null; // still reading storage
    const byToken = new Map<string, OrderRow>();
    for (const o of accountOrders ?? []) {
      byToken.set(o.token, {
        token: o.token,
        orderNumber: o.orderNumber,
        shopName: o.shopName ?? 'Print shop',
        shopSlug: o.shopSlug ?? null,
        pickupCode: null,
        totalPaise: o.totalAmountPaise ?? null,
        status: o.status,
        placedAt: o.placedAt,
      });
    }
    for (const o of deviceOrders) {
      byToken.set(o.token, {
        token: o.token,
        orderNumber: o.orderNumber,
        shopName: o.shopName,
        shopSlug: o.shopSlug ?? null,
        pickupCode: o.pickupCode ?? null,
        totalPaise: o.totalPaise ?? null,
        status: o.status,
        placedAt: o.placedAt,
      });
    }
    return [...byToken.values()].sort((a, b) => (b.placedAt ?? '').localeCompare(a.placedAt ?? ''));
  }, [deviceOrders, accountOrders]);

  const q = query.trim().toLowerCase();
  // Plain derivations — the merged list is small (≤ 40 device + account
  // rows), so useMemo would only add complexity.
  const matches = (o: OrderRow) =>
    q === '' ||
    (o.orderNumber ?? '').toLowerCase().includes(q) ||
    o.shopName.toLowerCase().includes(q);

  const activeOrders = (rows ?? []).filter((o) => ACTIVE_STATUSES.has(o.status) && matches(o));
  const pastOrders = (rows ?? []).filter((o) => !ACTIVE_STATUSES.has(o.status) && matches(o));

  const onForget = (token: string) => {
    if (!window.confirm('Remove this order from your list? The order itself is not affected.')) return;
    forgetOrder(token);
    setDeviceOrders(readRecentOrders());
  };

  /* ── One-tap reorder (finished rows only) ──
     POST /api/v1/o/[token]/reorder — the row already carries the tracking
     token (the credential), so the compact action needs nothing else. On
     success the customer is routed straight to the NEW order's tracking
     page to pay. On FILES_EXPIRED the action collapses into a note with a
     link back to the shop (slug from the error payload, falling back to
     the row's saved slug). The server also dedupes: a second tap inside 10
     minutes just returns the same open reorder. */
  const onReorderRow = async (o: OrderRow) => {
    if (reorderState[o.token]?.kind === 'loading') return;
    setReorderState((s) => ({ ...s, [o.token]: { kind: 'loading' } }));
    try {
      const res = await fetch(`/api/v1/o/${o.token}/reorder`, { method: 'POST' });
      const d = await res.json();
      if (!res.ok) {
        if (d?.error?.code === 'FILES_EXPIRED') {
          const details = (d.error.details ?? {}) as { shopSlug?: unknown };
          setReorderState((s) => ({
            ...s,
            [o.token]: {
              kind: 'expired',
              shopSlug: typeof details.shopSlug === 'string' ? details.shopSlug : o.shopSlug,
            },
          }));
          return;
        }
        throw new Error(d?.error?.message ?? 'Could not reorder');
      }
      router.push(`/o/${d.data.token}`);
    } catch (e) {
      setReorderState((s) => ({
        ...s,
        [o.token]: { kind: 'error', message: e instanceof Error ? e.message : 'Could not reorder' },
      }));
    }
  };

  /* ── Card renderers ── */

  const activeCard = (o: OrderRow) => (
    <AppCard key={o.token} className="p-4">
      <Link
        href={`/o/${o.token}`}
        className="flex items-center gap-3.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]"
      >
        <IconTile tone="accent">
          <Printer className="size-5" strokeWidth={2} />
        </IconTile>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[15px] font-bold leading-tight text-[var(--label)]">
            {o.orderNumber ? `Order ${o.orderNumber}` : o.shopName}
          </span>
          <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">
            {statusLabel(o.status)} · {o.shopName}
          </span>
        </span>
        {o.pickupCode ? (
          <span className="flex shrink-0 flex-col items-end gap-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--label-3)]">
              Pickup code
            </span>
            <span className="text-[20px] font-bold leading-none tracking-[0.04em] text-[var(--label)] tabular-nums">
              {o.pickupCode}
            </span>
          </span>
        ) : (
          <span className="shrink-0 text-[13px] text-[var(--label-2)]">{statusLabel(o.status)}</span>
        )}
      </Link>
      <div className="mt-3.5">
        <OrderProgress filled={progressFilled(o.status)} />
      </div>
    </AppCard>
  );

  const pastRow = (o: OrderRow) => {
    // Reorder is only offered where the row's status is KNOWN to be
    // terminal (collected / cancelled / failed / expired) — the server
    // re-validates eligibility + retention anyway, so a stale row can at
    // worst surface a friendly server error.
    const rs = reorderState[o.token];
    return (
    <AppCard key={o.token} className="overflow-hidden">
      <div className="flex items-center">
        <Link
          href={`/o/${o.token}`}
          className="flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]"
        >
          <IconTile tone="gray">
            <FileText className="size-5" strokeWidth={2} />
          </IconTile>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[15px] font-bold leading-tight text-[var(--label)]">
              {o.orderNumber ? `Order ${o.orderNumber}` : o.shopName}
            </span>
            <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">
              {o.shopName}
              {o.totalPaise != null ? ` · ₹${Math.round(o.totalPaise / 100)}` : ''}
            </span>
          </span>
          <span className="shrink-0 text-[13px] text-[var(--label-2)]">{statusLabel(o.status)}</span>
          <ChevronRight className="size-5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
        </Link>
        {/* Remove-from-this-device — kept from the previous design (device rows only). */}
        {deviceOrders?.some((d) => d.token === o.token) && (
          <button
            type="button"
            onClick={() => onForget(o.token)}
            aria-label={`Remove ${o.orderNumber ?? 'this order'} from your list`}
            className="mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--label-3)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--label)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {/* ── Compact one-tap reorder (terminal rows) ── */}
      {isTerminalStatus(o.status) && (
        <div className="border-t border-[var(--hairline)] px-4 py-2">
          {rs?.kind === 'expired' ? (
            <p className="py-1 text-[12px] leading-relaxed text-[var(--label-2)]">
              Files no longer available — shops keep order files for a limited time after pickup.
              {rs.shopSlug && (
                <>
                  {' '}
                  <a
                    href={`/s/${rs.shopSlug}`}
                    className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    Start a new order at {o.shopName}
                  </a>.
                </>
              )}
            </p>
          ) : (
            <div className="flex min-h-[44px] items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void onReorderRow(o)}
                disabled={rs?.kind === 'loading'}
                className="inline-flex items-center gap-1.5 rounded-[8px] text-[14px] font-semibold text-[var(--accent)] transition-colors hover:text-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50"
              >
                {rs?.kind === 'loading'
                  ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  : <RotateCcw className="size-4" aria-hidden="true" />}
                Reorder
              </button>
              <span className="text-[12px] text-[var(--label-3)]">Same files & settings</span>
            </div>
          )}
          {rs?.kind === 'error' && (
            <p className="pb-1 text-[12px] text-[#C0392B]" role="alert">{rs.message}</p>
          )}
        </div>
      )}
    </AppCard>
    );
  };

  const loading = rows === null;

  return (
    <AppScreen
      title="Orders"
      titleTrailing={
        <CircularIconButton
          label="Search orders"
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setQuery('');
          }}
          expanded={searchOpen}
        >
          {searchOpen ? <X className="size-5" /> : <Search className="size-5" />}
        </CircularIconButton>
      }
    >
      {/* Search — revealed by the circular button, filters both lists */}
      {searchOpen && (
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[var(--label-3)]" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by order number or shop"
            aria-label="Search orders"
            autoFocus
            className="h-11 w-full rounded-[14px] bg-[var(--fill)] pl-10 pr-10 text-[15px] text-[var(--label)] placeholder:text-[var(--label-3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          />
          {query !== '' && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-[var(--label-2)] hover:bg-[var(--surface)]"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Active / Past segmented control — capped on desktop so two options
          don't stretch across the whole canvas */}
      <div className="mt-5 lg:max-w-[320px]">
        <SegmentedControl
          ariaLabel="Order filter"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'past', label: 'Past' },
          ]}
          value={tab}
          onChange={(v) => setTab(v as 'active' | 'past')}
        />
      </div>

      {loading ? (
        <div className="mt-6 space-y-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0" aria-busy="true" aria-live="polite">
          <div className="h-[104px] animate-pulse rounded-[16px] bg-[var(--surface)]" />
          <div className="h-[104px] animate-pulse rounded-[16px] bg-[var(--surface)]" />
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-6 space-y-4">
          <AppCard className="px-4 py-8 text-center">
            <p className="text-[15px] font-bold text-[var(--label)]">No orders yet</p>
            <p className="mx-auto mt-1 max-w-[300px] text-[13px] leading-relaxed text-[var(--label-2)]">
              Scan a shop&apos;s QR code to start your first print order.
            </p>
            <Link
              href="/find-a-shop"
              className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-[14px] bg-[var(--accent)] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
            >
              Find a shop
            </Link>
          </AppCard>
        </div>
      ) : q !== '' && activeOrders.length === 0 && pastOrders.length === 0 ? (
        <AppCard className="mt-6 px-4 py-8 text-center">
          <p className="text-[15px] font-bold text-[var(--label)]">No orders match “{query.trim()}”</p>
          <p className="mt-1 text-[13px] text-[var(--label-2)]">Try the order number or the shop name.</p>
        </AppCard>
      ) : (
        <div className="mt-6 space-y-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
          {/* ── Active tab: live orders, then "Earlier" with past orders ── */}
          {tab === 'active' && (
            <>
              {activeOrders.length > 0 ? (
                activeOrders.map(activeCard)
              ) : (
                <AppCard className="px-4 py-6 text-center">
                  <p className="text-[14px] font-semibold text-[var(--label)]">No active orders</p>
                  <p className="mt-1 text-[13px] text-[var(--label-2)]">
                    Everything you&apos;ve ordered has been collected.
                  </p>
                </AppCard>
              )}

              {pastOrders.length > 0 && (
                <>
                  <h2 className="px-1 pt-3 text-[17px] font-bold text-[var(--label)] lg:col-span-2">Earlier</h2>
                  {pastOrders.map(pastRow)}
                </>
              )}
            </>
          )}

          {/* ── Past tab: finished orders only ── */}
          {tab === 'past' && (
            pastOrders.length > 0 ? (
              pastOrders.map(pastRow)
            ) : (
              <AppCard className="px-4 py-6 text-center">
                <p className="text-[14px] font-semibold text-[var(--label)]">No past orders yet</p>
                <p className="mt-1 text-[13px] text-[var(--label-2)]">
                  Collected orders appear here.
                </p>
              </AppCard>
            )
          )}

          {/* Find-an-order row → /track — full-width footer row on desktop */}
          {q === '' && (
            <AppCard className="lg:col-span-2">
              <ChevronRow
                href="/track"
                tile={
                  <IconTile tone="accent">
                    <Search className="size-5" strokeWidth={2} />
                  </IconTile>
                }
                title="Find an order"
                subtitle="Use a tracking link or order number"
              />
            </AppCard>
          )}
        </div>
      )}

      {/* Phone lookup availability note (deployment-gated, kept from the previous design). */}
      {OTP_ENABLED && !loading && rows.length > 0 && (
        <AppCard className="mt-4 px-4 py-3">
          <p className="text-[13px] text-[var(--label-2)]">
            Look up orders by phone is enabled on this deployment.
          </p>
        </AppCard>
      )}

      <p className="mt-5 px-1 text-[12px] leading-relaxed text-[var(--label-3)]">
        Orders stay on this device for 30 days. Open your order link to see an older one.
      </p>
    </AppScreen>
  );
}
