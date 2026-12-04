'use client';

/**
 * PRINTELYX operator console — Customers directory.
 *
 * Everyone who ever ordered from the shop: order counts, average ticket,
 * lifetime value and recency. Search matches name, phone and email
 * server-side; totals track the current result set. All data comes from
 * /api/console/customers — nothing is fabricated.
 */

import { useEffect, useState } from 'react';
import { Banknote, SearchX, UserCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DetailDrawer, EmptyState, ErrorState, KeyValue, MetricCard, PageHeader,
  RelativeTime, SearchInput, SectionCard, TableSkeleton, dateTime, money,
} from '../kit';
import { useConsoleFetch } from '../data';
import type { CustomerRowDTO, CustomersResponse } from '../types';

export function CustomersView() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<CustomerRowDTO | null>(null);

  // Debounce keystrokes so the API is hit once per pause, not per letter.
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const url = `/api/console/customers${query ? `?search=${encodeURIComponent(query)}` : ''}`;
  const { data, error, loading, refetch } = useConsoleFetch<CustomersResponse>(url);

  // Keep the last successful payload on screen while a new search loads,
  // so typing never flashes the whole page back to skeletons.
  const [last, setLast] = useState<CustomersResponse | null>(null);
  useEffect(() => {
    if (data) setLast(data);
  }, [data]);
  const current = data ?? last;

  if (loading && !current) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="px-skeleton h-7 w-64" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="px-card space-y-2 p-4">
              <div className="px-skeleton h-3 w-24" />
              <div className="px-skeleton h-6 w-20" />
            </div>
          ))}
        </div>
        <div className="px-card overflow-hidden">
          <TableSkeleton rows={6} cols={6} />
        </div>
      </div>
    );
  }

  if (error && !current) {
    return <ErrorState message={error} onRetry={() => void refetch()} />;
  }

  if (!current) return null;
  const { customers, totals } = current;

  return (
    <div className="space-y-5">
      <PageHeader title="Customers" description="People who ordered from your shop" />

      <div
        aria-busy={loading}
        className={loading ? 'space-y-5 opacity-60 transition-opacity' : 'space-y-5 transition-opacity'}
      >
        {/* ── Directory metrics ── */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <MetricCard
            label="Customers"
            value={totals.customers}
            hint={query ? `Matching “${query}”` : 'Everyone who has ordered'}
            icon={<Users className="size-4" />}
          />
          <MetricCard
            label="Active customers"
            value={totals.active}
            hint="With at least one order"
            icon={<UserCheck className="size-4" />}
          />
          <MetricCard
            label="Lifetime revenue"
            value={money(totals.lifetimeRevenuePaise)}
            tone="success"
            hint="Total spent across all orders"
            icon={<Banknote className="size-4" />}
          />
        </div>

        {/* ── Directory table ── */}
        <SectionCard
          title="Directory"
          description="Tap a row for the customer summary"
          actions={
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search name, phone or email"
              className="w-full sm:w-64"
            />
          }
        >
          {error && (
            <div
              role="alert"
              className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[var(--px-radius-sm)] border px-3 py-2 text-[12px]"
              style={{
                background: 'var(--px-danger-soft)',
                borderColor: 'var(--px-danger-border)',
                color: 'var(--px-danger-ink)',
              }}
            >
              <span>Couldn’t refresh customers — showing previous results.</span>
              <button type="button" onClick={() => void refetch()} className="font-bold underline">
                Retry
              </button>
            </div>
          )}

          {customers.length === 0 ? (
            <EmptyState
              icon={<SearchX className="size-5" />}
              title="No customers found"
              description={
                query
                  ? `Nothing matches “${query}”. Adjust your search or clear it to see every customer.`
                  : 'No customers yet — they appear here as soon as someone places an order.'
              }
              action={
                query ? (
                  <Button variant="outline" size="sm" onClick={() => setSearch('')}>
                    Clear search
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="px-table">
                <caption className="sr-only">Customers</caption>
                <thead>
                  <tr>
                    <th scope="col">Customer</th>
                    <th scope="col">Phone</th>
                    <th scope="col" className="text-right">Orders</th>
                    <th scope="col" className="text-right">Avg order</th>
                    <th scope="col" className="text-right">Lifetime value</th>
                    <th scope="col">Last order</th>
                  </tr>
                </thead>
                <tbody>
                  {customers.map((c) => (
                    <tr
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`View ${c.name}`}
                      onClick={() => setSelected(c)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') setSelected(c);
                      }}
                    >
                      <td>
                        <p className="text-[13px] font-bold leading-5 text-[var(--px-ink)]">{c.name}</p>
                        <p className="text-[11px] leading-4 text-[var(--px-ink-3)]">{c.email ?? 'No email'}</p>
                      </td>
                      <td className="whitespace-nowrap">{c.phone ?? '—'}</td>
                      <td className="px-num text-right">{c.ordersCount}</td>
                      <td className="px-num text-right">{money(c.avgOrderPaise)}</td>
                      <td className="px-num text-right font-bold text-[var(--px-ink)]">
                        {money(c.totalSpentPaise)}
                      </td>
                      <td><RelativeTime iso={c.lastOrderAt} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      {/* ── Customer summary drawer ── */}
      <DetailDrawer
        open={selected != null}
        onOpenChange={(v) => {
          if (!v) setSelected(null);
        }}
        eyebrow="Customer"
        title={selected?.name ?? 'Customer'}
      >
        {selected && (
          <div className="px-fade-in">
            <section aria-label="Customer summary">
              <h3 className="px-eyebrow mb-2">Summary</h3>
              <div className="px-card px-4 py-1">
                <dl className="my-1">
                  <KeyValue label="Phone">{selected.phone ?? '—'}</KeyValue>
                  <KeyValue label="Email">{selected.email ?? '—'}</KeyValue>
                  <KeyValue label="Orders">
                    <span className="px-num">{selected.ordersCount}</span>
                  </KeyValue>
                  <KeyValue label="Avg order">
                    <span className="px-num">{money(selected.avgOrderPaise)}</span>
                  </KeyValue>
                  <KeyValue label="Lifetime value">
                    <span className="px-num">{money(selected.totalSpentPaise)}</span>
                  </KeyValue>
                  <KeyValue label="Last order">
                    <span className="px-num">{dateTime(selected.lastOrderAt)}</span>
                  </KeyValue>
                </dl>
              </div>
            </section>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
