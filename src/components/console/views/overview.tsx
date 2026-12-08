'use client';

/**
 * PRINTELYX operator console — Overview dashboard.
 *
 * The shopkeeper's first screen: today's business metrics, operational
 * health (devices, printers, queue), recent orders and recent activity.
 * Every number comes from /api/console/bootstrap — nothing is fabricated.
 */

import { useState } from 'react';
import {
  AlertTriangle, Banknote, CheckCircle2, ClipboardList, Clock,
  ListOrdered, MonitorSmartphone, Printer, TrendingUp, XCircle,
} from 'lucide-react';
import {
  CardsSkeleton, EmptyState, ErrorState, MetricCard, PageHeader,
  RelativeTime, SectionCard, TableSkeleton, money,
} from '../kit';
import { DeviceStatus, JobStatus, OrderStatus, PaymentStatus, PrintStatus } from '../status';
import { CountUp } from '@/components/interactions/count-up';
import { useConsole } from '../data';
import { OrderDetailDrawer } from './order-detail';
import type { OrderRowDTO } from '../types';

export function OverviewView() {
  const { bootstrap, bootstrapError, bootstrapLoading, refreshBootstrap, setView } = useConsole();
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);

  if (bootstrapLoading && !bootstrap) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="px-skeleton h-7 w-64" />
        <CardsSkeleton count={6} />
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-3"><div className="px-skeleton h-72" /></div>
          <div className="lg:col-span-2"><div className="px-skeleton h-72" /></div>
        </div>
      </div>
    );
  }

  if (bootstrapError && !bootstrap) {
    return <ErrorState message={bootstrapError} onRetry={() => void refreshBootstrap()} />;
  }

  if (!bootstrap) return null;
  const { summary, shop, owner } = bootstrap;
  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Good ${greeting()}, ${owner?.name?.split(' ')[0] ?? 'there'}`}
        description={`${today} · ${shop.name} · ${shop.city ?? ''}`}
        actions={
          <span
            className="flex h-8 items-center gap-2 rounded-full border px-3 text-[12px] font-bold"
            style={
              shop.acceptingOrders
                ? { background: 'var(--px-success-soft)', borderColor: 'var(--px-success-border)', color: 'var(--px-success-ink)' }
                : { background: 'var(--px-neutral-soft)', borderColor: 'var(--px-neutral-border)', color: 'var(--px-neutral-ink)' }
            }
          >
            <span className={shop.acceptingOrders ? 'px-live-dot px-dot' : 'px-dot'}
              style={{ background: shop.acceptingOrders ? '#12b76a' : '#98a2b3' }} aria-hidden="true" />
            {shop.acceptingOrders ? 'Accepting orders' : 'Orders paused'}
          </span>
        }
      />

      {/* ── Business metrics ── */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <MetricCard label="Orders today" value={<CountUp value={summary.today.orders} />} hint="Placed since midnight" icon={<ClipboardList className="size-4" />} />
        <MetricCard
          label="Pending"
          value={<CountUp value={summary.pending.orders} />}
          tone={summary.pending.orders > 0 ? 'warning' : 'default'}
          hint={`${summary.pending.awaitingPayment} unpaid · ${summary.pending.toPrint} to print`}
          icon={<Clock className="size-4" />}
        />
        <MetricCard label="Completed today" value={<CountUp value={summary.today.completed} />} hint="Collected by customers" icon={<CheckCircle2 className="size-4" />} />
        <MetricCard label="Revenue today" value={money(summary.today.revenuePaise)} tone="success" hint="Confirmed payments" icon={<Banknote className="size-4" />} />
        <MetricCard
          label="Queue"
          value={<CountUp value={summary.jobs.pending + summary.jobs.active} />}
          hint={`${summary.jobs.pending} waiting · ${summary.jobs.active} printing`}
          icon={<ListOrdered className="size-4" />}
        />
        <MetricCard
          label="Failed jobs"
          value={<CountUp value={summary.jobs.failed + summary.jobs.unknown} />}
          tone={summary.jobs.failed + summary.jobs.unknown > 0 ? 'danger' : 'default'}
          hint={`${summary.jobs.failed} failed · ${summary.jobs.unknown} unknown`}
          icon={<XCircle className="size-4" />}
        />
      </div>

      {/* ── Recent orders + live queue ── */}
      <div className="grid gap-4 lg:grid-cols-5">
        <SectionCard
          className="lg:col-span-3"
          title="Recent orders"
          description="Tap a row for the full order"
          actions={
            <button
              type="button"
              onClick={() => setView('orders')}
              className="text-[12px] font-bold text-[var(--px-primary)] hover:underline"
            >
              View all →
            </button>
          }
        >
          {bootstrap.recentOrders.length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="size-5" />}
              title="No orders yet"
              description="New orders appear here the moment customers place them."
            />
          ) : (
          <>
            {/* Mobile: stacked order cards (a 6-column table does not fit 390px) */}
            <ul className="divide-y divide-[var(--px-border)] md:hidden">
              {bootstrap.recentOrders.map((o) => (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(o.id)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5">
                        <span className="px-num truncate text-[13px] font-bold text-[var(--px-ink)]">
                          {o.orderNumber ?? o.id.slice(0, 8)}
                        </span>
                        {o.urgent && <UrgentPill />}
                      </p>
                      <p className="mt-0.5 truncate text-[12px] text-[var(--px-ink-3)]">
                        {o.customerName ?? 'Walk-in'} · <RelativeTime iso={o.placedAt} />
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
                <caption className="sr-only">Recent orders</caption>
                <thead>
                  <tr>
                    <th scope="col">Order</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Placed</th>
                    <th scope="col" className="text-right">Amount</th>
                    <th scope="col">Payment</th>
                    <th scope="col">Print</th>
                  </tr>
                </thead>
                <tbody>
                  {bootstrap.recentOrders.map((o) => (
                    <tr key={o.id} role="button" tabIndex={0} onClick={() => setSelectedOrder(o.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter') setSelectedOrder(o.id); }}>
                      <td className="font-bold text-[var(--px-ink)]">
                        <span className="flex items-center gap-1.5">
                          <span className="px-num whitespace-nowrap">{o.orderNumber ?? o.id.slice(0, 8)}</span>
                          {o.urgent && <UrgentPill />}
                        </span>
                      </td>
                      <td className="max-w-[160px] truncate">{o.customerName ?? 'Walk-in'}</td>
                      <td><RelativeTime iso={o.placedAt} /></td>
                      <td className="px-num text-right font-bold text-[var(--px-ink)]">{money(o.totalAmountPaise)}</td>
                      <td><PaymentStatus status={o.paymentStatus} /></td>
                      <td><PrintStatus status={o.printStatus} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        </SectionCard>

        <SectionCard
          className="lg:col-span-2"
          title="Live print queue"
          description="Active and waiting jobs across all devices"
          actions={
            <button
              type="button"
              onClick={() => setView('queue')}
              className="text-[12px] font-bold text-[var(--px-primary)] hover:underline"
            >
              Open queue →
            </button>
          }
        >
          {bootstrap.queuePreview.length === 0 ? (
            <EmptyState
              icon={<ListOrdered className="size-5" />}
              title="Queue is clear"
              description="Paid orders land here waiting for printers."
            />
          ) : (
            <ul className="divide-y divide-[var(--px-border)]">
              {bootstrap.queuePreview.map((j) => (
                <li key={j.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-bold leading-5">{j.filename ?? 'Job'}</p>
                    <p className="text-[11px] text-[var(--px-ink-3)]">
                      {j.orderNumber} · {j.printerName ?? 'Unassigned'}
                      {j.deviceName ? ` · ${j.deviceName}` : ''}
                    </p>
                  </div>
                  <JobStatus status={j.status} isHeld={j.isHeld} />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* ── Shop floor health ── */}
      <div className="grid gap-4 lg:grid-cols-5">
        <SectionCard
          className="lg:col-span-3"
          title="Devices"
          description={`${summary.devices.online} online · ${summary.devices.offline} offline · ${summary.printers.online} of ${summary.printers.total} printers ready`}
          actions={
            <button
              type="button"
              onClick={() => setView('devices')}
              className="text-[12px] font-bold text-[var(--px-primary)] hover:underline"
            >
              Manage →
            </button>
          }
        >
          <ul className="divide-y divide-[var(--px-border)]">
            {bootstrap.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                <span
                  className="flex size-8 flex-none items-center justify-center rounded-[var(--px-radius-sm)]"
                  style={{ background: d.kind === 'MOBILE' ? 'var(--px-violet-soft)' : 'var(--px-primary-soft)', color: d.kind === 'MOBILE' ? 'var(--px-violet)' : 'var(--px-primary)' }}
                  aria-hidden="true"
                >
                  <MonitorSmartphone className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold leading-5">{d.name}</p>
                  <p className="text-[11px] text-[var(--px-ink-3)]">
                    {d.appVersion ? `v${d.appVersion} · ` : ''}
                    {d.printerCount} printer{d.printerCount === 1 ? '' : 's'}
                    {d.activeJobs > 0 ? ` · ${d.activeJobs} active job${d.activeJobs === 1 ? '' : 's'}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <DeviceStatus isOnline={d.isOnline} isEnabled={d.isEnabled} />
                  <span className="text-[11px] text-[var(--px-ink-4)]"><RelativeTime iso={d.lastSeenAt} /></span>
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>

        <SectionCard
          className="lg:col-span-2"
          title="Printer fleet"
          description="Defaults route new jobs automatically"
          actions={
            <button
              type="button"
              onClick={() => setView('printers')}
              className="text-[12px] font-bold text-[var(--px-primary)] hover:underline"
            >
              Manage →
            </button>
          }
        >
          <div className="space-y-3 p-4">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="px-card-inset py-2.5">
                <p className="px-num text-[18px] font-bold text-[var(--px-ink)]">{summary.printers.online}</p>
                <p className="px-eyebrow">Ready</p>
              </div>
              <div className="px-card-inset py-2.5">
                <p className="px-num text-[18px] font-bold text-[var(--px-ink)]">{summary.printers.warnings}</p>
                <p className="px-eyebrow">Warnings</p>
              </div>
              <div className="px-card-inset py-2.5">
                <p className="px-num text-[18px] font-bold text-[var(--px-ink)]">
                  {summary.printers.offline + summary.printers.disabled}
                </p>
                <p className="px-eyebrow">Off/Dis</p>
              </div>
            </div>
            <div className="space-y-1.5">
              {summary.printers.defaultBw && (
                <p className="flex items-center gap-2 text-[12px] text-[var(--px-ink-2)]">
                  <Printer className="size-3.5 text-[var(--px-ink-4)]" aria-hidden="true" />
                  Default B&W: <span className="font-bold">{summary.printers.defaultBw}</span>
                </p>
              )}
              {summary.printers.defaultColor && (
                <p className="flex items-center gap-2 text-[12px] text-[var(--px-ink-2)]">
                  <Printer className="size-3.5 text-[var(--px-ink-4)]" aria-hidden="true" />
                  Default color: <span className="font-bold">{summary.printers.defaultColor}</span>
                </p>
              )}
            </div>
            {summary.printers.warnings > 0 && (
              <p className="flex items-start gap-2 rounded-[var(--px-radius-sm)] px-2.5 py-2 text-[12px] leading-4"
                style={{ background: 'var(--px-warning-soft)', color: 'var(--px-warning-ink)' }}>
                <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
                {summary.printers.warnings} printer{summary.printers.warnings === 1 ? '' : 's'} reported a warning — check Printers.
              </p>
            )}
          </div>
        </SectionCard>
      </div>

      {/* ── Recent activity ── */}
      <SectionCard
        title="Recent activity"
        description="Latest events from your shop"
        actions={
          <button
            type="button"
            onClick={() => setView('notifications')}
            className="text-[12px] font-bold text-[var(--px-primary)] hover:underline"
          >
            All notifications →
          </button>
        }
      >
        <ul className="divide-y divide-[var(--px-border)]">
          {bootstrap.notifications.slice(0, 6).map((n) => (
            <li key={n.id} className={('flex items-start gap-3 px-4 py-3 ' + (n.read ? '' : 'bg-[var(--px-primary-soft)]/40'))}>
              <span className="mt-0.5 flex size-7 flex-none items-center justify-center rounded-full"
                style={{ background: n.read ? 'var(--px-neutral-soft)' : 'var(--px-primary-soft)', color: n.read ? 'var(--px-ink-3)' : 'var(--px-primary)' }}
                aria-hidden="true">
                <TrendingUp className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold leading-5">{n.title}</p>
                <p className="text-[12px] leading-4 text-[var(--px-ink-3)]">{n.body}</p>
              </div>
              <RelativeTime iso={n.createdAt} className="flex-none text-[11px] text-[var(--px-ink-4)]" />
            </li>
          ))}
        </ul>
      </SectionCard>

      <OrderDetailDrawer
        orderId={selectedOrder}
        open={selectedOrder != null}
        onOpenChange={(v) => { if (!v) setSelectedOrder(null); }}
        onChanged={() => void refreshBootstrap()}
      />
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  return 'evening';
}

/** Urgent flag — a proper pill, never bare colored text. */
function UrgentPill() {
  return (
    <span
      className="flex-none rounded-full px-1.5 text-[10px] font-bold leading-4"
      style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}
    >
      URGENT
    </span>
  );
}

export type { OrderRowDTO };
