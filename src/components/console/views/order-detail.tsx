'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — order detail drawer.
 *
 * Shared by Overview, Orders and Queue views. Fetches the full order
 * (files, jobs, timeline) from /api/console/orders/[id] and exposes the
 * real lifecycle actions backed by the server-side state machine.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Ban, CheckCircle2, CircleDollarSign, FileText, Printer,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DetailDrawer, KeyValue, ColorModeChip, Chip, ActivityTimeline, money,
  formatBytes, dateTime, useApiAction, ConfirmDialog,
} from '../kit';
import { OrderStatus, PaymentStatus, PrintStatus, JobStatus } from '../status';
import { fetchJson } from '../data';
import type { OrderDetailResponse, OrderRowDTO } from '../types';

export function OrderDetailDrawer({
  orderId, open, onOpenChange, onChanged,
}: {
  orderId: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onChanged?: () => void;
}) {
  const [detail, setDetail] = useState<OrderDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { busy, run } = useApiAction();

  const load = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchJson<OrderDetailResponse>(`/api/console/orders/${orderId}`);
      setDetail(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load order');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const act = (action: string) =>
    run(async () => {
      const res = await authFetch(`/api/console/orders/${orderId}/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      return res;
    }, {
      onDone: () => {
        void load();
        onChanged?.();
      },
    });

  const order: OrderRowDTO | null = detail?.order ?? null;

  const footer = () => {
    if (!order) return null;
    switch (order.status) {
      case 'awaiting_payment':
        return (
          <div className="flex items-center justify-between gap-2">
            <Button
              size="sm" disabled={busy}
              onClick={() => void act('confirm_payment')}
              className="h-8 bg-[var(--px-primary)] text-[13px] hover:bg-[var(--px-primary-hover)]"
            >
              <CircleDollarSign className="size-4" aria-hidden="true" /> Confirm payment
            </Button>
            <Button
              size="sm" variant="outline" disabled={busy}
              onClick={() => setConfirmCancel(true)}
              className="h-8 border-[var(--px-danger-border)] text-[13px] text-[var(--px-danger-ink)] hover:bg-[var(--px-danger-soft)]"
            >
              <Ban className="size-4" aria-hidden="true" /> Cancel order
            </Button>
          </div>
        );
      case 'paid':
        return (
          <div className="flex items-center justify-between gap-2">
            <Button
              size="sm" disabled={busy}
              onClick={() => void act('start_print')}
              className="h-8 bg-[var(--px-primary)] text-[13px] hover:bg-[var(--px-primary-hover)]"
            >
              <Printer className="size-4" aria-hidden="true" /> Start printing
            </Button>
            <Button
              size="sm" variant="outline" disabled={busy}
              onClick={() => setConfirmCancel(true)}
              className="h-8 border-[var(--px-danger-border)] text-[13px] text-[var(--px-danger-ink)] hover:bg-[var(--px-danger-soft)]"
            >
              <Ban className="size-4" aria-hidden="true" /> Cancel order
            </Button>
          </div>
        );
      case 'printing':
        return (
          <Button
            size="sm" disabled={busy}
            onClick={() => void act('mark_ready')}
            className="h-8 w-full bg-[var(--px-primary)] text-[13px] hover:bg-[var(--px-primary-hover)]"
          >
            <CheckCircle2 className="size-4" aria-hidden="true" /> Mark ready for pickup
          </Button>
        );
      case 'ready':
        return (
          <Button
            size="sm" disabled={busy}
            onClick={() => void act('complete')}
            className="h-8 w-full bg-[var(--px-primary)] text-[13px] hover:bg-[var(--px-primary-hover)]"
          >
            <CheckCircle2 className="size-4" aria-hidden="true" /> Mark collected
          </Button>
        );
      default:
        return (
          <p className="text-center text-[12px] text-[var(--px-ink-3)]">
            This order is closed — no further actions available.
          </p>
        );
    }
  };

  return (
    <>
      <DetailDrawer
        open={open}
        onOpenChange={onOpenChange}
        eyebrow={order?.orderNumber ? `Order ${order.orderNumber}` : 'Order'}
        title={order?.customerName ?? 'Loading…'}
        wide
        footer={footer()}
      >
        {loading && !detail && (
          <div className="space-y-3" aria-busy="true">
            <div className="px-skeleton h-4 w-2/3" />
            <div className="px-skeleton h-20 w-full" />
            <div className="px-skeleton h-32 w-full" />
          </div>
        )}
        {error && (
          <div className="px-card p-4 text-[13px] text-[var(--px-danger-ink)]" role="alert">
            {error}
          </div>
        )}
        {order && detail && (
          <div className="space-y-5 px-fade-in">
            {/* Status summary */}
            <div className="flex flex-wrap items-center gap-2">
              <OrderStatus status={order.status} urgent={order.urgent} />
              <PaymentStatus status={order.paymentStatus} />
              <PrintStatus status={order.printStatus} />
            </div>

            {/* Pickup code callout */}
            {order.pickupCode && order.status === 'ready' && (
              <div
                className="flex items-center justify-between rounded-[var(--px-radius)] border px-4 py-3"
                style={{ background: 'var(--px-success-soft)', borderColor: 'var(--px-success-border)' }}
              >
                <span className="text-[12px] font-bold" style={{ color: 'var(--px-success-ink)' }}>
                  Ready for pickup — give the customer this code
                </span>
                <span className="px-num text-[20px] font-bold" style={{ color: 'var(--px-success-ink)' }}>
                  {order.pickupCode}
                </span>
              </div>
            )}

            {/* Summary */}
            <section aria-label="Order summary">
              <h3 className="px-eyebrow mb-2">Summary</h3>
              <div className="px-card px-4 py-1">
                <dl className="my-1">
                  <KeyValue label="Amount">{money(order.totalAmountPaise)}</KeyValue>
                  <KeyValue label="Placed">{dateTime(order.placedAt)}</KeyValue>
                  {order.paidAt && <KeyValue label="Paid">{dateTime(order.paidAt)}</KeyValue>}
                  {order.readyAt && <KeyValue label="Ready">{dateTime(order.readyAt)}</KeyValue>}
                  {order.collectedAt && <KeyValue label="Collected">{dateTime(order.collectedAt)}</KeyValue>}
                  <KeyValue label="Phone">{order.customerPhone ?? '—'}</KeyValue>
                  {order.pickupCode && order.status !== 'ready' && (
                    <KeyValue label="Pickup code">{order.pickupCode}</KeyValue>
                  )}
                </dl>
              </div>
            </section>

            {/* Files */}
            <section aria-label="Files">
              <h3 className="px-eyebrow mb-2">Files ({detail.files.length})</h3>
              <div className="space-y-2">
                {detail.files.map((f) => (
                  <div key={f.id} className="px-card flex items-center gap-3 p-3">
                    <span className="flex size-8 flex-none items-center justify-center rounded-[var(--px-radius-sm)] bg-[var(--px-primary-soft)] text-[var(--px-primary)]">
                      <FileText className="size-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold">{f.originalFilename}</p>
                      <p className="text-[12px] text-[var(--px-ink-3)]">
                        {f.pageCount ?? '?'} pages × {f.copies} · {formatBytes(f.sizeBytes)} · {f.paperSize.toUpperCase()}
                        {f.duplex ? ' · duplex' : ''}
                      </p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-1">
                      <ColorModeChip mode={f.colorMode} />
                      <span className="px-num text-[12px] font-bold">{money(f.pricePaise)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Print jobs */}
            {detail.jobs.length > 0 && (
              <section aria-label="Print jobs">
                <h3 className="px-eyebrow mb-2">Print jobs ({detail.jobs.length})</h3>
                <div className="space-y-2">
                  {detail.jobs.map((j) => (
                    <div key={j.id} className="px-card p-3">
                      <div className="flex items-center justify-between gap-2">
                        <JobStatus status={j.status} isHeld={j.isHeld} />
                        <span className="px-num text-[11px] text-[var(--px-ink-4)]">{dateTime(j.queuedAt)}</span>
                      </div>
                      <p className="mt-1.5 text-[12px] text-[var(--px-ink-2)]">
                        {j.printerName ?? 'No printer assigned'}
                        {j.deviceName ? ` · ${j.deviceName}` : ''}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Chip>{j.colorMode === 'COLOR' ? 'Color' : 'B&W'}</Chip>
                        {j.sheetCount && <Chip>{j.sheetCount} sheets</Chip>}
                        {j.copies && <Chip>{j.copies} copies</Chip>}
                        {j.attempts > 1 && <Chip title="Retries">Attempt {j.attempts}</Chip>}
                      </div>
                      {j.lastError && (
                        <p className="mt-2 rounded-[var(--px-radius-sm)] px-2 py-1.5 text-[12px] leading-4"
                          style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
                          {j.lastError}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Timeline */}
            <section aria-label="Order activity">
              <h3 className="px-eyebrow mb-2">Activity</h3>
              <div className="px-card p-4">
                <ActivityTimeline
                  items={detail.events.map((e) => ({
                    id: e.id,
                    title: EVENT_LABELS[e.type] ?? e.type,
                    detail: eventDetail(e.type, e.data),
                    actor: e.actorType,
                    at: e.createdAt,
                    tone: e.type === 'order_cancelled' || e.type === 'order_refunded' ? 'danger' : e.type === 'order_ready' ? 'success' : 'default',
                  }))}
                />
              </div>
            </section>
          </div>
        )}
      </DetailDrawer>

      {/* Cancel confirmation */}
      {order && (order.status === 'awaiting_payment' || order.status === 'paid') && (
        <ConfirmDialog
          open={confirmCancel}
          onOpenChange={setConfirmCancel}
          title={`Cancel ${order.orderNumber ?? 'this order'}?`}
          description="Queued print jobs will be cancelled. This cannot be undone."
          confirmLabel={busy ? 'Cancelling…' : 'Cancel order'}
          destructive
          busy={busy}
          onConfirm={async () => {
            setConfirmCancel(false);
            await act('cancel');
          }}
        />
      )}
    </>
  );
}

const EVENT_LABELS: Record<string, string> = {
  order_created: 'Order placed',
  payment_confirmed: 'Payment confirmed',
  print_started: 'Printing started',
  print_completed: 'Printing completed',
  order_ready: 'Ready for pickup',
  order_collected: 'Collected',
  order_cancelled: 'Order cancelled',
  order_refunded: 'Refunded',
};

function eventDetail(type: string, data: unknown): string | undefined {
  const d = (data ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'payment_confirmed':
      return typeof d.amountPaise === 'number' ? `${money(d.amountPaise)} via ${d.method ?? 'UPI'}` : undefined;
    case 'order_ready':
      return typeof d.pickupCode === 'string' ? `Pickup code ${d.pickupCode}` : undefined;
    case 'order_cancelled':
    case 'order_refunded':
      return typeof d.reason === 'string' ? d.reason : undefined;
    case 'print_started':
      return typeof d.jobsDispatched === 'number' ? `${d.jobsDispatched} job(s) dispatched` : undefined;
    default:
      return undefined;
  }
}
