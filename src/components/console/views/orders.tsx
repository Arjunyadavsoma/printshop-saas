'use client';

/**
 * PRINTELYX operator console — Orders view.
 *
 * Full order management: search, status/payment/date filters, and the
 * order detail drawer with the real lifecycle actions. Filter counts come
 * from the API so chips never lie.
 */

import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, ChevronRight } from 'lucide-react';
import {
  CountTabs, EmptyState, ErrorState, PageHeader, RelativeTime, SearchInput,
  SectionCard, TableSkeleton, money,
} from '../kit';
import { OrderStatus, PaymentStatus, PrintStatus } from '../status';
import { useConsole, useConsoleFetch } from '../data';
import { OrderDetailDrawer } from './order-detail';
import type { OrdersResponse } from '../types';

type StatusTab = 'all' | 'awaiting_payment' | 'paid' | 'printing' | 'ready' | 'collected' | 'closed';

export function OrdersView() {
  const { ordersSearchSeed, setOrdersSearchSeed, refreshBootstrap } = useConsole();
  const [tab, setTab] = useState<StatusTab>('all');
  const [payment, setPayment] = useState('all');
  const [days, setDays] = useState('30');
  const [search, setSearch] = useState(ordersSearchSeed);
  const [selected, setSelected] = useState<string | null>(null);

  // Topbar search seeds this view's search.
  useEffect(() => {
    if (ordersSearchSeed !== search) {
      setSearch(ordersSearchSeed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordersSearchSeed]);

  const url = useMemo(() => {
    const params = new URLSearchParams();
    const status = tab === 'closed' ? 'cancelled' : tab;
    if (status !== 'all') params.set('status', status);
    if (payment !== 'all') params.set('payment', payment);
    if (search.trim()) params.set('search', search.trim());
    params.set('days', days);
    return `/api/console/orders?${params.toString()}`;
  }, [tab, payment, search, days]);

  const { data, error, loading, refetch } = useConsoleFetch<OrdersResponse>(url);
  // "closed" also includes refunded — the API counts them separately.
  const counts = data?.counts;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Orders"
        description="Every order across counter and online channels"
      />

      {/* Filter bar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <CountTabs
            aria-label="Filter by status"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'all', label: 'All', count: counts?.all },
              { id: 'awaiting_payment', label: 'Awaiting payment', count: counts?.awaiting_payment },
              { id: 'paid', label: 'To print', count: counts?.paid },
              { id: 'printing', label: 'Printing', count: counts?.printing },
              { id: 'ready', label: 'Ready', count: counts?.ready },
              { id: 'collected', label: 'Collected', count: counts?.collected },
              {
                id: 'closed',
                label: 'Closed',
                count: (counts?.cancelled ?? 0) + (counts?.refunded ?? 0),
              },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            value={search}
            onChange={(v) => { setSearch(v); setOrdersSearchSeed(v); }}
            placeholder="Search order, customer, phone or pickup code…"
            className="min-w-[220px] flex-1 sm:max-w-xs"
          />
          <label className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--px-ink-3)]">
            Payment
            <select
              value={payment}
              onChange={(e) => setPayment(e.target.value)}
              aria-label="Filter by payment status"
              className="h-[var(--px-control-h)] rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-2 text-[13px] font-bold text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none"
            >
              <option value="all">All</option>
              <option value="unpaid">Unpaid</option>
              <option value="paid">Paid</option>
              <option value="refunded">Refunded</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--px-ink-3)]">
            Period
            <select
              value={days}
              onChange={(e) => setDays(e.target.value)}
              aria-label="Filter by time period"
              className="h-[var(--px-control-h)] rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-2 text-[13px] font-bold text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none"
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </select>
          </label>
        </div>
      </div>

      <SectionCard>
        {loading && !data ? (
          <TableSkeleton rows={8} cols={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={refetch} />
        ) : !data || data.orders.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="size-5" />}
            title={search ? 'No matching orders' : 'No orders in this view'}
            description={
              search
                ? `Nothing matches "${search}" with these filters — try clearing the search.`
                : 'Try a different status tab or extend the time period.'
            }
            action={
              search ? (
                <button
                  type="button"
                  onClick={() => { setSearch(''); setOrdersSearchSeed(''); }}
                  className="text-[13px] font-bold text-[var(--px-primary)] hover:underline"
                >
                  Clear search
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Mobile: stacked cards — 8 columns do not fit 390px */}
            <ul className="divide-y divide-[var(--px-border)] md:hidden">
              {data.orders.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(o.id)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5">
                        <span className="px-num whitespace-nowrap text-[13px] font-bold text-[var(--px-ink)]">
                          {o.orderNumber ?? o.id.slice(0, 8)}
                        </span>
                        {o.urgent && (
                          <span className="flex-none rounded-full px-1.5 text-[10px] font-bold leading-4"
                            style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
                            URGENT
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 truncate text-[12px] text-[var(--px-ink-3)]">
                        {o.customerName ?? 'Walk-in'} · <RelativeTime iso={o.placedAt} />
                      </p>
                      <p className="mt-1 flex items-center gap-1.5">
                        <OrderStatus status={o.status} />
                        <PaymentStatus status={o.paymentStatus} />
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="px-num text-[13px] font-bold text-[var(--px-ink)]">
                        {money(o.totalAmountPaise)}
                      </span>
                      <PrintStatus status={o.printStatus} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            {/* Desktop: full table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="px-table">
                <caption className="sr-only">Orders</caption>
                <thead>
                  <tr>
                    <th scope="col">Order</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Placed</th>
                    <th scope="col" className="text-right">Amount</th>
                    <th scope="col">Payment</th>
                    <th scope="col">Print</th>
                    <th scope="col">Status</th>
                    <th scope="col"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((o) => (
                    <tr
                      key={o.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelected(o.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter') setSelected(o.id); }}
                    >
                      <td className="font-bold text-[var(--px-ink)]">
                        <span className="flex items-center gap-1.5">
                          <span className="px-num whitespace-nowrap">{o.orderNumber ?? o.id.slice(0, 8)}</span>
                          {o.urgent && (
                            <span className="flex-none rounded-full px-1.5 text-[10px] font-bold leading-4"
                              style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
                              URGENT
                            </span>
                          )}
                        </span>
                        <span className="text-[11px] font-normal text-[var(--px-ink-4)]">
                          {o.itemCount} file{o.itemCount === 1 ? '' : 's'} · {o.totalPages} pages
                        </span>
                      </td>
                      <td>
                        <span className="block max-w-[150px] truncate font-bold text-[var(--px-ink-2)]">
                          {o.customerName ?? 'Walk-in'}
                        </span>
                        <span className="px-num block text-[11px] text-[var(--px-ink-4)]">{o.customerPhone ?? ''}</span>
                      </td>
                      <td><RelativeTime iso={o.placedAt} /></td>
                      <td className="px-num text-right font-bold text-[var(--px-ink)]">{money(o.totalAmountPaise)}</td>
                      <td><PaymentStatus status={o.paymentStatus} /></td>
                      <td><PrintStatus status={o.printStatus} /></td>
                      <td><OrderStatus status={o.status} /></td>
                      <td aria-hidden="true">
                        <ChevronRight className="size-4 text-[var(--px-ink-4)]" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SectionCard>

      <OrderDetailDrawer
        orderId={selected}
        open={selected != null}
        onOpenChange={(v) => { if (!v) setSelected(null); }}
        onChanged={() => { void refetch(); void refreshBootstrap(); }}
      />
    </div>
  );
}
