'use client';

/**
 * PRINTELYX operator console — Business reports.
 *
 * Revenue and order trends over a chosen window, plus status mix, top
 * customers and payment methods. The revenue chart is hand-rolled with
 * plain divs (no chart library): crisp at any width, tabular numbers,
 * hover tooltips via native title attributes. All data comes from
 * /api/console/reports — nothing is fabricated.
 */

import { useState } from 'react';
import {
  Banknote, BarChart3, ClipboardList, FileText, PackageCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  CardsSkeleton, CountTabs, EmptyState, ErrorState, MetricCard, PageHeader,
  SectionCard, money,
} from '../kit';
import { OrderStatus } from '../status';
import { useConsoleFetch } from '../data';
import type { ReportsResponse } from '../types';

type Range = '7' | '14' | '30';

const RANGE_TABS: { id: Range; label: string }[] = [
  { id: '7', label: '7 days' },
  { id: '14', label: '14 days' },
  { id: '30', label: '30 days' },
];

const METHOD_LABELS: Record<string, string> = {
  upi: 'UPI',
  counter: 'Counter',
  cash: 'Cash',
  card: 'Card',
  wallet: 'Wallet',
};

function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? method.charAt(0).toUpperCase() + method.slice(1);
}

function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short',
  });
}

/** Smallest “nice” step (1, 1.5, 2, 2.5, 5 × 10^n) ≥ raw, for clean axis ticks. */
function niceStep(raw: number): number {
  if (raw <= 0) return 1;
  const base = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 1.5, 2, 2.5, 5, 7.5, 10]) {
    if (m * base >= raw) return m * base;
  }
  return 10 * base;
}

export function ReportsView() {
  const [days, setDays] = useState<Range>('7');
  const { data, error, loading, refetch } = useConsoleFetch<ReportsResponse>(
    `/api/console/reports?days=${days}`,
  );

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="px-skeleton h-7 w-64" />
        <CardsSkeleton count={4} />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2"><div className="px-skeleton h-64" /></div>
          <div className="space-y-4">
            <div className="px-skeleton h-24" />
            <div className="px-skeleton h-40" />
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return <ErrorState message={error} onRetry={() => void refetch()} />;
  }

  if (!data) return null;
  const { totals, days: daily, byStatus, byPaymentMethod, topCustomers } = data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        description="Revenue and order trends for your shop"
        actions={
          <CountTabs
            tabs={RANGE_TABS}
            value={days}
            onChange={setDays}
            aria-label="Report range"
          />
        }
      />

      {totals.orders === 0 ? (
        <SectionCard>
          <EmptyState
            icon={<BarChart3 className="size-5" />}
            title="No orders in this period"
            description={`No orders were placed in the last ${days} days. Try a longer range.`}
            action={
              days !== '30' ? (
                <Button variant="outline" size="sm" onClick={() => setDays('30')}>
                  View last 30 days
                </Button>
              ) : undefined
            }
          />
        </SectionCard>
      ) : (
        <>
          {/* ── Range metrics ── */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MetricCard
              label="Orders"
              value={totals.orders}
              hint={`In the last ${days} days`}
              icon={<ClipboardList className="size-4" />}
            />
            <MetricCard
              label="Revenue"
              value={money(totals.revenuePaise)}
              tone="success"
              hint="Order value across the range"
              icon={<Banknote className="size-4" />}
            />
            <MetricCard
              label="Collected"
              value={totals.collected}
              hint="Orders picked up by customers"
              icon={<PackageCheck className="size-4" />}
            />
            <MetricCard
              label="Pages printed"
              value={totals.pages}
              hint="Sheets across all jobs"
              icon={<FileText className="size-4" />}
            />
          </div>

          {/* ── Revenue chart + breakdowns ── */}
          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard
              className="lg:col-span-2 lg:self-start"
              title="Revenue"
              description={`Daily order value · last ${days} days`}
            >
              <RevenueChart days={daily} totals={totals} />
            </SectionCard>

            <div className="space-y-4">
              <SectionCard title="By status" description="Order outcomes in range">
                {Object.keys(byStatus).length === 0 ? (
                  <p className="px-4 py-3 text-[12px] text-[var(--px-ink-3)]">No orders in range.</p>
                ) : (
                  <ul className="divide-y divide-[var(--px-border)]">
                    {Object.entries(byStatus)
                      .sort((a, b) => b[1] - a[1])
                      .map(([status, count]) => (
                        <li key={status} className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <OrderStatus status={status} />
                          <span className="px-num text-[13px] font-bold text-[var(--px-ink)]">{count}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </SectionCard>

              <SectionCard title="Top customers" description="Highest spend in range">
                {topCustomers.length === 0 ? (
                  <p className="px-4 py-3 text-[12px] text-[var(--px-ink-3)]">No customers in range.</p>
                ) : (
                  <ol className="divide-y divide-[var(--px-border)]">
                    {topCustomers.map((c, i) => (
                      <li key={`${c.name}-${i}`} className="flex items-center gap-3 px-4 py-2.5">
                        <span
                          className="px-num flex size-6 flex-none items-center justify-center rounded-full text-[11px] font-bold"
                          style={{ background: 'var(--px-neutral-soft)', color: 'var(--px-ink-2)' }}
                          aria-hidden="true"
                        >
                          {i + 1}
                        </span>
                        <p className="min-w-0 flex-1 truncate text-[13px] font-bold text-[var(--px-ink)]">{c.name}</p>
                        <span className="px-num flex-none text-[12px] text-[var(--px-ink-3)]">
                          {c.orders} {c.orders === 1 ? 'order' : 'orders'}
                        </span>
                        <span className="px-num flex-none text-[13px] font-bold text-[var(--px-ink)]">
                          {money(c.spentPaise)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </SectionCard>

              <SectionCard title="Payment methods" description="How customers paid">
                {Object.keys(byPaymentMethod).length === 0 ? (
                  <p className="px-4 py-3 text-[12px] text-[var(--px-ink-3)]">No payments in range.</p>
                ) : (
                  <ul className="divide-y divide-[var(--px-border)]">
                    {Object.entries(byPaymentMethod)
                      .sort((a, b) => b[1] - a[1])
                      .map(([method, count]) => (
                        <li key={method} className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <span className="text-[13px] font-bold text-[var(--px-ink)]">
                            {methodLabel(method)}
                          </span>
                          <span className="px-num text-[13px] text-[var(--px-ink-2)]">
                            {count} {count === 1 ? 'payment' : 'payments'}
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
              </SectionCard>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Revenue bar chart (div-based, no chart library) ──────────────────

function RevenueChart({
  days, totals,
}: {
  days: ReportsResponse['days'];
  totals: ReportsResponse['totals'];
}) {
  const maxRevenue = Math.max(...days.map((d) => d.revenuePaise), 1);
  const stepPaise = niceStep(maxRevenue / 4);
  const axisMax = Math.max(Math.ceil(maxRevenue / stepPaise) * stepPaise, stepPaise * 4);
  const ticks = [1, 2, 3, 4].map((k) => k * stepPaise);
  // Sparse date ticks (~half a dozen) so they never crowd or clip on phones.
  const labelEvery = Math.max(1, Math.ceil(days.length / 6));
  const best = days.reduce((a, b) => (b.revenuePaise > a.revenuePaise ? b : a), days[0]);
  const avgPerDay = Math.round(totals.revenuePaise / Math.max(days.length, 1));

  return (
    <div className="p-4">
      <div className="flex gap-2">
        {/* Y-axis labels, aligned with the gridlines */}
        <div className="relative h-44 w-12 flex-none" aria-hidden="true">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-1 translate-y-1/2 whitespace-nowrap text-[10px] leading-3 text-[var(--px-ink-4)]"
              style={{ bottom: `${(t / axisMax) * 100}%` }}
            >
              {money(t)}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {/* Horizontal gridlines */}
          <div className="absolute inset-0" aria-hidden="true">
            {ticks.map((t) => (
              <div
                key={t}
                className="absolute inset-x-0 border-t border-[var(--px-border)]"
                style={{ bottom: `${(t / axisMax) * 100}%` }}
              />
            ))}
          </div>

          {/* Bars — one per day, height proportional to revenue */}
          <div
            className="relative flex h-44 items-end gap-1"
            role="img"
            aria-label={`Bar chart of daily revenue for the last ${days.length} days: ${money(totals.revenuePaise)} across ${totals.orders} orders, best day ${dayLabel(best.date)} at ${money(best.revenuePaise)}.`}
          >
            {days.map((d) => (
              <div key={d.date} className="flex h-full min-w-0 flex-1 items-end">
                <div
                  className="w-full rounded-t-[3px] transition-opacity hover:opacity-80"
                  style={{
                    height: `${(d.revenuePaise / axisMax) * 100}%`,
                    minHeight: 2,
                    background: 'var(--px-primary)',
                  }}
                  title={`${dayLabel(d.date)} · ${money(d.revenuePaise)} · ${d.orders} ${d.orders === 1 ? 'order' : 'orders'}`}
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Date labels under the bars */}
      <div className="mt-1.5 flex gap-2">
        <div className="w-12 flex-none" aria-hidden="true" />
        <div className="flex min-w-0 flex-1 gap-1">
          {days.map((d, i) => (
            <div key={d.date} className="min-w-0 flex-1 text-center">
              {i % labelEvery === 0 || i === days.length - 1 ? (
                <span className="whitespace-nowrap text-[10px] leading-3 text-[var(--px-ink-3)]">
                  {dayLabel(d.date)}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* Total legend row */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--px-border)] pt-3">
        <span className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--px-ink-2)]">
          <span
            className="h-2.5 w-2.5 flex-none rounded-[2px]"
            style={{ background: 'var(--px-primary)' }}
            aria-hidden="true"
          />
          Daily revenue
        </span>
        <span className="text-[12px] text-[var(--px-ink-3)]">
          Total <span className="px-num font-bold text-[var(--px-ink)]">{money(totals.revenuePaise)}</span>
        </span>
        <span className="text-[12px] text-[var(--px-ink-3)]">
          Best day <span className="px-num font-bold text-[var(--px-ink)]">{money(best.revenuePaise)}</span>
        </span>
        <span className="text-[12px] text-[var(--px-ink-3)]">
          Avg / day <span className="px-num font-bold text-[var(--px-ink)]">{money(avgPerDay)}</span>
        </span>
      </div>
    </div>
  );
}
