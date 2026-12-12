'use client';

/**
 * /shop/orders/[id] — spec screen 24: order detail.
 *
 * Clear ShopShell provides the chrome; this page renders only content.
 *
 * Data + actions (all real):
 *   - GET /api/v1/shops/me/orders/{id} → order + files.
 *   - Confirm / Reject payment → POST /api/v1/shops/me/orders/{id}/confirm-payment
 *     { action: 'confirm', method } / { action: 'reject', reason }.
 *   - After payment: Start printing → POST …/start; Mark ready → POST …/ready;
 *     Mark collected → POST …/complete. (All no-body POSTs.)
 *   - Activity timeline (C3 fix) → GET …/activity — the audit-log-derived
 *     chronological feed that existed as an API with no UI consumer.
 *   - Cancel order (C4 fix) → POST …/cancel { reason? } — the race-safe,
 *     agent-aware cancel route that existed with no UI consumer.
 *   - Refund (C4 fix, owner-only) → POST …/refund { amountPaise, reason }
 *     — the idempotent refund service (un-refunded-balance check) that
 *     existed with no UI consumer.
 *
 * Honest gaps:
 *   - Screenshot: the order record carries no payment screenshot (no
 *     field, no upload endpoint), so the card says "No screenshot was
 *     attached" instead of a dead "View" link.
 *   - Printer names in the print-split card: the order has no printer
 *     assignment, so sets are labelled "Colour printer" / "B&W printer"
 *     (the spec's own wording) rather than invented device names.
 *   - Gmail UTR verification: no gmail / check-utr code exists anywhere
 *     in this clone's shop pages (searched — zero hits), so there was
 *     nothing to preserve here. If the Gmail branch lands, its
 *     check-utr hook belongs on the payment card.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { formatINRFromPaise } from '@platform/utils';
import { useApiClient } from '@/components/portal/use-api-client';
import { orderPillStatus, orderStatusLabel } from '@/components/portal/order-format';
import {
  Group,
  StatusPill,
  PrimaryButton,
  TintedButton,
  DestructiveButton,
  Input,
  EmptyState,
  ShopSelect,
  SkeletonSecondary,
} from '@/components/clear';
import { FileText, ArrowLeft, Printer, History, Undo2, Ban } from 'lucide-react';

/** One row of the merged activity feed (GET …/activity) — audit actions
 * + order lifecycle events (incl. customer actions and refunds). */
interface ActivityEntry {
  id: string;
  action: string;
  source?: 'audit' | 'event';
  actorType?: string | null;
  detail?: string | null;
  createdAt: string;
}

/** Best-effort human labels for the actions/events that touch an order.
 * `audit:` = shopkeeper/system actions from the audit log; `event:` = the
 * order lifecycle feed (incl. customer-side actions and refunds).
 * Unknown actions render their raw string — honest, never fabricated. */
const ACTIVITY_LABELS: Record<string, string> = {
  // Audit-log actions (shopkeeper / system)
  'order.create': 'Order placed',
  'order.checkout': 'Checkout completed',
  'order.paid': 'Payment marked paid',
  'order.payment.verify': 'Payment verified',
  'order.payment.reject': 'Payment rejected',
  'order.start_print': 'Printing started',
  'order.print': 'Printed at counter',
  'order.ready': 'Marked ready for pickup',
  'order.complete': 'Marked collected',
  'order.cancel': 'Order cancelled',
  'order.update_notes': 'Notes updated',
  'queue.claim': 'Print job claimed by a device',
  'queue.release': 'Print job released',
  'queue.lease_expired': 'Print job lease expired',
  'device.stale_offline': 'Device went offline',
  // Order lifecycle events (customer / shop / system)
  order_placed: 'Order placed',
  draft_created: 'Order started',
  reorder_placed: 'Reorder placed',
  payment_submitted: 'Payment submitted by customer',
  payment_confirmed: 'Payment confirmed',
  payment_rejected: 'Payment rejected',
  queued: 'Queued for printing',
  ready: 'Marked ready for pickup',
  cancelled: 'Order cancelled',
  refund_initiated: 'Refund issued',
};

function activityLabel(action: string): string {
  return ACTIVITY_LABELS[action] ?? action;
}

interface PrintFile {
  id: string;
  originalFilename: string;
  sizeBytes: number;
  mimeType: string;
  pageCount: number | null;
  copies: number;
  colorMode: 'bw' | 'color';
  pageRange: string | null;
  paperSize: string;
  duplex: boolean;
  pricePaise: number;
  status: string;
}

interface OrderDetail {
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
  /** Sum of SUCCEEDED refunds (attached by the detail route). */
  refundedPaise?: number;
  paymentProvider?: string | null;
  paymentTxnId?: string | null;
  paymentUtr?: string | null;
  paidAt?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  files: PrintFile[];
}

type Busy = 'confirm' | 'reject' | 'start' | 'ready' | 'complete' | 'cancel' | 'refund' | null;

/** Human file size — KB under 1 MB (a 555-byte PDF read "0.0 MB"). */
function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Mini page tiles: one per page, capped at 24. Colour files get the
 *  pastel tile, B&W files the grey tile (spec screen 24 strip). */
function PageTiles({ file }: { file: PrintFile }) {
  const pages = Math.min(file.pageCount ?? 0, 24);
  if (pages === 0) return null;
  const isColor = file.colorMode === 'color';
  return (
    <div className="flex flex-wrap gap-1.5 pt-2" aria-label={`${file.pageCount ?? 0} page tiles`}>
      {Array.from({ length: pages }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={[
            'flex h-8 w-6 items-end justify-start rounded-[4px] p-0.5 text-[9px] font-semibold',
            isColor
              ? 'bg-[var(--pg-colour-bg)] text-[var(--label)]'
              : 'bg-[var(--fill)] text-[var(--label-3)]',
          ].join(' ')}
        >
          {i + 1}
        </span>
      ))}
      {(file.pageCount ?? 0) > 24 ? (
        <span className="self-center text-xs text-[var(--label-2)]">
          +{(file.pageCount ?? 0) - 24} more
        </span>
      ) : null}
    </div>
  );
}

export default function ShopOrderDetailPage() {
  const params = useParams();
  const router = useRouter();
  const api = useApiClient();
  const orderId = Array.isArray(params.id) ? params.id[0] : (params.id as string);

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionOk, setActionOk] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState(
    'Payment not received. Please re-check the UTR and try again.',
  );
  // Two-state Reject guard: the first click arms the destructive action
  // (label changes to the explicit consequence), the second click fires it.
  // Rejecting notifies the customer — it must never be a single mis-click.
  const [rejectArmed, setRejectArmed] = useState(false);
  const [method, setMethod] = useState<'upi' | 'counter_cash' | 'counter_upi'>('upi');
  // C3: activity timeline (audit-log-derived, oldest → newest).
  const [activity, setActivity] = useState<ActivityEntry[] | null>(null);
  // C4: refund / cancel — armed destructive, like Reject. Refund is
  // owner-only (the API route enforces it; the UI hides it for staff).
  const [refundArmed, setRefundArmed] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [cancelArmed, setCancelArmed] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  useEffect(() => {
    document.title = `Order ${order?.tokenNumber ?? orderId ?? ''} · Printelyx`;
  }, [order, orderId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [r, activityR] = await Promise.all([
        api.request<{ data?: OrderDetail; error?: { message?: string } }>(
          'GET',
          `/api/v1/shops/me/orders/${orderId}`,
        ),
        // C3: the timeline is best-effort — a failure leaves it null and
        // the card renders its "unavailable" note, never a fake feed.
        api
          .request<{ data?: { entries?: ActivityEntry[] } }>(
            'GET',
            `/api/v1/shops/me/orders/${orderId}/activity`,
          )
          .catch(() => null),
      ]);
      if (activityR && activityR.status === 200 && activityR.data?.data) {
        setActivity(activityR.data.data.entries ?? []);
      } else {
        setActivity(null);
      }
      if (r.status === 404 || r.status === 403) {
        setNotFound(true);
        setOrder(null);
        return;
      }
      if (r.status === 401) {
        router.replace('/shop/login');
        return;
      }
      if (r.status !== 200 || !r.data?.data) {
        setError(r.data?.error?.message ?? `Could not load order (HTTP ${r.status}).`);
        return;
      }
      setOrder(r.data.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [api, orderId, router]);

  useEffect(() => {
    void load();
  }, [load]);

  const postAction = useCallback(
    async (kind: Exclude<Busy, null>, path: string, body?: unknown) => {
      if (!order) return;
      setBusy(kind);
      setActionError(null);
      setActionOk(null);
      try {
        const r = await api.request<{ error?: { message?: string } }>(
          'POST',
          path,
          body !== undefined ? { body } : undefined,
        );
        if (r.status >= 400) {
          setActionError(r.data?.error?.message ?? `Action failed (HTTP ${r.status}).`);
          return;
        }
        await load();
        setActionOk(
          kind === 'confirm'
            ? 'Payment confirmed — the order is queued for printing.'
            : kind === 'reject'
              ? 'Payment rejected — the customer has been notified with your reason.'
              : kind === 'start'
                ? 'Printing started.'
                : kind === 'ready'
                  ? 'Order marked ready for pickup.'
                  : kind === 'cancel'
                    ? 'Order cancelled. Any in-flight print jobs were stopped.'
                    : kind === 'refund'
                      ? 'Refund recorded. The customer has been notified.'
                      : 'Order marked collected.',
        );
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setBusy(null);
      }
    },
    [api, order, load],
  );

  const onConfirm = useCallback(() => {
    if (!order) return;
    void postAction('confirm', `/api/v1/shops/me/orders/${order.id}/confirm-payment`, {
      action: 'confirm',
      method,
    });
  }, [order, postAction, method]);

  const onReject = useCallback(() => {
    if (!order) return;
    const reason = rejectReason.trim();
    if (!reason) {
      setActionError('Give the customer a reason so they can fix the payment.');
      return;
    }
    void postAction('reject', `/api/v1/shops/me/orders/${order.id}/confirm-payment`, {
      action: 'reject',
      reason,
    });
  }, [order, postAction, rejectReason]);

  // C4: cancel — the race-safe route stops in-flight print jobs and cannot
  // be reverted by a late agent completion (ARCH-012).
  const onCancel = useCallback(() => {
    if (!order) return;
    void postAction('cancel', `/api/v1/shops/me/orders/${order.id}/cancel`, {
      reason: cancelReason.trim() || undefined,
    });
  }, [order, postAction, cancelReason]);

  // C4: refund the REMAINING un-refunded balance (owner-only). The service
  // is idempotent — the un-refunded-balance check makes a double-submit a
  // clean 400, not a double refund.
  const onRefund = useCallback(() => {
    if (!order) return;
    const reason = refundReason.trim();
    if (!reason) {
      setActionError('A reason is required for the refund record.');
      return;
    }
    const remaining = Math.max(
      1,
      order.totalAmountPaise - (order.refundedPaise ?? 0),
    );
    void postAction('refund', `/api/v1/shops/me/orders/${order.id}/refund`, {
      amountPaise: remaining,
      reason,
    });
  }, [order, postAction, refundReason]);

  const files = order?.files ?? [];
  const totalPages = useMemo(
    () => files.reduce((acc, f) => acc + (f.pageCount ?? 0) * (f.copies ?? 1), 0),
    [files],
  );
  const colourPages = useMemo(
    () =>
      files
        .filter((f) => f.colorMode === 'color')
        .reduce((acc, f) => acc + (f.pageCount ?? 0) * (f.copies ?? 1), 0),
    [files],
  );
  const bwPages = useMemo(
    () =>
      files
        .filter((f) => f.colorMode === 'bw')
        .reduce((acc, f) => acc + (f.pageCount ?? 0) * (f.copies ?? 1), 0),
    [files],
  );

  const orderNumber = order?.tokenNumber ?? order?.customerToken ?? orderId?.slice(-6);
  const customerName =
    order?.customerName ?? (order?.customerPhone ? 'Customer' : 'Walk-in customer');
  const utr = order?.paymentUtr ?? order?.paymentTxnId ?? null;

  if (loading) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.025em] text-[var(--label)]">
          Loading order…
        </h1>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Group><SkeletonSecondary lines={4} /></Group>
            <Group><SkeletonSecondary lines={3} /></Group>
          </div>
          <div className="flex flex-col gap-4">
            <Group><SkeletonSecondary lines={5} /></Group>
            <Group><SkeletonSecondary lines={3} /></Group>
          </div>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-[28px] font-bold text-[var(--label)]">Order not found</h1>
        <p className="text-sm text-[var(--label-2)]">
          This order may have been removed or doesn&apos;t belong to your shop.
        </p>
        <div>
          <TintedButton onClick={() => router.push('/shop/orders')}>Back to orders</TintedButton>
        </div>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-[28px] font-bold text-[var(--label)]">Could not load</h1>
        <p className="text-sm text-[var(--label-2)]">{error ?? 'Unknown error'}</p>
        <div>
          <TintedButton onClick={() => void load()}>Try again</TintedButton>
        </div>
      </div>
    );
  }

  // 2026-12-07 fix: the confirm-payment card used to show for
  // 'awaiting_payment' — but that endpoint REQUIRES a Payment row, which
  // only exists after the customer submits (UTR / counter choice) from
  // their tracking page, and THAT moves the order to 'payment_submitted'.
  // The old condition was inverted: the card never appeared for orders
  // with a submitted payment (confirm would have worked) and appeared for
  // unpaid orders (confirm 404s "No payment for this order").
  const hasSubmittedPayment = order.status === 'payment_submitted';
  const isAwaitingCustomerPayment = order.status === 'awaiting_payment';

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link
          href="/shop/orders"
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--accent)]"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Orders
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.025em] text-[var(--label)]">
            Order {orderNumber}
          </h1>
          <StatusPill status={orderPillStatus(order.status)} label={orderStatusLabel(order.status)} />
        </div>
        <p className="text-sm text-[var(--label-2)]">
          {customerName}, {order.customerPhone ?? 'no phone on file'}
        </p>
      </div>

      {actionError ? (
        <Group>
          <p className="text-sm text-[var(--danger-text)]" role="alert">
            {actionError}
          </p>
        </Group>
      ) : null}
      {actionOk ? (
        <Group>
          <p className="text-sm text-[var(--success-text)]" role="status">
            {actionOk}
          </p>
        </Group>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {/* Payment card */}
          <Group title="Payment">
            <dl className="flex flex-col gap-3 text-[15px]">
              <div className="flex items-center justify-between gap-3">
                <dt className="shrink-0 text-[var(--label-2)]">UTR</dt>
                <dd className="min-w-0 break-all text-right font-mono text-sm text-[var(--label)]">{utr ?? 'Not provided yet'}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3">
                <dt className="text-[var(--label-2)]">Amount</dt>
                <dd className="font-semibold tabular-nums text-[var(--label)]">
                  {formatINRFromPaise(order.totalAmountPaise)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3">
                <dt className="text-[var(--label-2)]">Screenshot</dt>
                <dd className="text-sm text-[var(--label-2)]">
                  No screenshot was attached to this order.
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3">
                <dt className="text-[var(--label-2)]">Paid at</dt>
                <dd className="text-sm text-[var(--label)]">
                  {order.paidAt ? new Date(order.paidAt).toLocaleString('en-IN') : '—'}
                </dd>
              </div>
            </dl>
          </Group>

          {/* Customer + note */}
          <Group title="Customer">
            <dl className="flex flex-col gap-3 text-[15px]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-[var(--label-2)]">Name</dt>
                <dd className="text-[var(--label)]">{customerName}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3">
                <dt className="text-[var(--label-2)]">Phone</dt>
                <dd className="font-mono text-[var(--label)]">{order.customerPhone ?? '—'}</dd>
              </div>
              {order.notes ? (
                <div className="border-t border-[var(--hairline)] pt-3">
                  <dt className="text-[var(--label-2)]">Note</dt>
                  <dd className="mt-1 text-[var(--label)]">{order.notes}</dd>
                </div>
              ) : null}
            </dl>
          </Group>
        </div>

        <div className="flex flex-col gap-4">
          {/* File card */}
          <Group title={`Files · ${totalPages} pages`}>
            {files.length === 0 ? (
              <EmptyState
                icon={<FileText className="size-7" />}
                title="No files yet"
                description="The customer hasn't uploaded any files for this order."
              />
            ) : (
              <ul className="flex flex-col gap-4">
                {files.map((f) => (
                  <li key={f.id} className="border-b border-[var(--hairline)] pb-4 last:border-b-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] font-medium text-[var(--label)]">
                          {f.originalFilename}
                        </span>
                        <span className="block text-sm text-[var(--label-2)]">
                          {f.pageCount ?? 0} pages · {f.copies} {f.copies === 1 ? 'copy' : 'copies'} ·{' '}
                          {f.duplex ? 'double-sided' : 'single-sided'} · {f.paperSize.toUpperCase()} ·{' '}
                          {formatSize(f.sizeBytes)}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-[var(--accent-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-tint-text)]">
                        {f.colorMode === 'color' ? 'Colour' : 'B&W'}
                      </span>
                    </div>
                    <PageTiles file={f} />
                  </li>
                ))}
              </ul>
            )}
          </Group>

          {/* Print split */}
          <Group title="Print split">
            {colourPages === 0 && bwPages === 0 ? (
              <p className="text-sm text-[var(--label-2)]">
                {totalPages} pages queued for printing.
              </p>
            ) : (
              <ul className="flex flex-col gap-3 text-[15px]">
                {colourPages > 0 ? (
                  <li className="flex items-center justify-between gap-3">
                    <span>
                      Colour set, {colourPages} pages
                      <span className="block text-sm text-[var(--label-2)]">Colour printer</span>
                    </span>
                    <StatusPill
                      status={
                        order.status === 'awaiting_payment'
                          ? 'pending'
                          : order.status === 'ready' || order.status === 'collected'
                            ? 'ready'
                            : 'printing'
                      }
                      label={
                        order.status === 'awaiting_payment'
                          ? 'Waiting on payment'
                          : order.status === 'ready' || order.status === 'collected'
                            ? 'Done'
                            : 'Queued'
                      }
                    />
                  </li>
                ) : null}
                {bwPages > 0 ? (
                  <li
                    className={
                      colourPages > 0
                        ? 'flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-3'
                        : 'flex items-center justify-between gap-3'
                    }
                  >
                    <span>
                      B&amp;W set, {bwPages} pages
                      <span className="block text-sm text-[var(--label-2)]">B&amp;W printer</span>
                    </span>
                    <StatusPill
                      status={
                        order.status === 'awaiting_payment'
                          ? 'pending'
                          : order.status === 'ready' || order.status === 'collected'
                            ? 'ready'
                            : 'printing'
                      }
                      label={
                        order.status === 'awaiting_payment'
                          ? 'Waiting on payment'
                          : order.status === 'ready' || order.status === 'collected'
                            ? 'Done'
                            : 'Queued'
                      }
                    />
                  </li>
                ) : null}
              </ul>
            )}
            <p className="pt-3 text-xs text-[var(--label-2)]">
              Your dispatcher sends each set to the right printer automatically.
            </p>
          </Group>
        </div>
      </div>

      {/* Activity timeline (C3) — the audit-log-derived chronological feed.
          Entries are REAL audit rows; unknown action strings render verbatim
          (never a fabricated label). Unavailable feed → honest note. */}
      <Group title="Timeline">
        {activity === null ? (
          <p className="text-sm text-[var(--label-2)]">
            Activity history is unavailable right now.
          </p>
        ) : activity.length === 0 ? (
          <p className="text-sm text-[var(--label-2)]">
            No recorded activity yet — actions on this order will appear here as they happen.
          </p>
        ) : (
          <ol className="flex flex-col" aria-label="Order activity, oldest first">
            {activity.map((entry, i) => (
              <li
                key={entry.id}
                className={
                  i === activity.length - 1
                    ? 'flex items-start gap-3 py-2'
                    : 'flex items-start gap-3 border-b border-[var(--hairline)] py-2'
                }
              >
                <span
                  className="mt-1 grid size-6 shrink-0 place-items-center rounded-full bg-[var(--accent-tint)] text-[var(--accent-tint-text)]"
                  aria-hidden="true"
                >
                  <History className="size-3.5" strokeWidth={1.75} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] text-[var(--label)]">
                      {activityLabel(entry.action)}
                    </span>
                    {entry.source === 'event' && entry.actorType ? (
                      <span className="rounded-full bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--accent-tint-text)]">
                        {entry.actorType === 'customer'
                          ? 'Customer'
                          : entry.actorType === 'agent'
                            ? 'Printer'
                            : entry.actorType === 'shop'
                              ? 'Counter'
                              : 'System'}
                      </span>
                    ) : null}
                  </span>
                  {entry.detail ? (
                    <span className="block text-xs text-[var(--label-2)]">{entry.detail}</span>
                  ) : null}
                  <span className="block text-xs text-[var(--label-3)]">
                    <time dateTime={entry.createdAt}>
                      {new Date(entry.createdAt).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </time>
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </Group>

      {/* Cancel / refund (C4) — both existed as verified APIs with no UI.
          Cancel: any non-terminal order (the server's canTransitionOrder is
          authoritative; the UI hides it only for clearly terminal states).
          Refund: owner-only, verified payment, un-refunded. Both are armed
          destructive — two clicks, explicit consequences, never a mis-tap. */}
      {order &&
      !['collected', 'cancelled', 'failed', 'expired', 'refunded', 'paid_on_pickup'].includes(
        order.status,
      ) ? (
        <Group title="Cancel or refund">
          <div className="flex flex-col gap-3">
            {order.paidAt !== null &&
            order.status !== 'refunded' &&
            ['paid', 'queued', 'printing', 'partially_printed', 'ready'].includes(order.status) &&
            api.role === 'owner' ? (
              (order.refundedPaise ?? 0) >= order.totalAmountPaise ? (
                /* Fully refunded — the action is gone, the state is shown.
                   (The refund service deliberately never sets
                   Order.status='refunded'; refundedPaise is the truth.) */
                <div className="flex flex-col gap-1 rounded-[10px] border border-[var(--hairline)] p-3">
                  <p className="text-sm font-medium text-[var(--label)]">
                    Fully refunded — {formatINRFromPaise(order.refundedPaise ?? 0)} returned
                  </p>
                  <p className="text-xs text-[var(--label-2)]">
                    This order&apos;s full amount has been refunded to the customer. Further refunds are
                    blocked by the un-refunded-balance check.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--hairline)] p-3">
                  <p className="text-sm font-medium text-[var(--label)]">
                    Refund {formatINRFromPaise(order.totalAmountPaise - (order.refundedPaise ?? 0))} to the customer
                    {(order.refundedPaise ?? 0) > 0 ? (
                      <span className="font-normal text-[var(--label-2)]">
                        {' '}(partially refunded already — {formatINRFromPaise(order.refundedPaise ?? 0)} returned)
                      </span>
                    ) : null}
                  </p>
                  <Input
                    label="Refund reason (required)"
                    value={refundReason}
                    onChange={setRefundReason}
                    hint="Recorded on the refund and shown to the customer."
                  />
                  <DestructiveButton
                    disabled={busy !== null}
                    onClick={() => {
                      if (!refundArmed) {
                        setRefundArmed(true);
                        return;
                      }
                      setRefundArmed(false);
                      onRefund();
                    }}
                  >
                    <Undo2 className="size-4" aria-hidden="true" />
                    {busy === 'refund'
                      ? 'Refunding…'
                      : refundArmed
                        ? 'Really refund? This cannot be undone here'
                        : 'Refund remaining amount'}
                  </DestructiveButton>
                </div>
              )
            ) : null}
            <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--hairline)] p-3">
              <p className="text-sm font-medium text-[var(--label)]">Cancel this order</p>
              <Input
                label="Reason (optional)"
                value={cancelReason}
                onChange={setCancelReason}
                hint="In-flight print jobs are stopped; the customer is notified."
              />
              <DestructiveButton
                disabled={busy !== null}
                onClick={() => {
                  if (!cancelArmed) {
                    setCancelArmed(true);
                    return;
                  }
                  setCancelArmed(false);
                  onCancel();
                }}
              >
                <Ban className="size-4" aria-hidden="true" />
                {busy === 'cancel'
                  ? 'Cancelling…'
                  : cancelArmed
                    ? 'Really cancel? Print jobs stop and the customer is notified'
                    : 'Cancel order'}
              </DestructiveButton>
            </div>
            {api.role !== 'owner' ? (
              <p className="text-xs text-[var(--label-3)]">
                Refunds are owner-only — ask the shop owner to issue them.
              </p>
            ) : null}
          </div>
        </Group>
      ) : null}

      {/* Actions */}
      {isAwaitingCustomerPayment ? (
        /* The customer hasn't paid yet — there is nothing to confirm (the
           confirm endpoint requires a submitted Payment row). Honest state
           + where the counter flows live. */
        <Group title="Waiting for payment">
          <p className="text-sm text-[var(--label-2)]">
            The customer hasn&apos;t submitted a payment yet. They can pay from their order
            tracking page (QR / UPI reference), or you can take payment at the counter from the{' '}
            <Link href="/shop/payments" className="font-semibold text-[var(--accent)] hover:underline">
              Payments
            </Link>{' '}
            page once they have submitted.
          </p>
        </Group>
      ) : hasSubmittedPayment ? (
        <Group title="Confirm payment">
          <div className="flex flex-col gap-3">
            <ShopSelect
              label="Payment method"
              value={method}
              disabled={busy !== null}
              onChange={(v) => setMethod(v as typeof method)}
              options={[
                { value: 'upi', label: 'UPI (UTR shown above)' },
                { value: 'counter_upi', label: 'Counter UPI' },
                { value: 'counter_cash', label: 'Cash at counter' },
              ]}
            />
            <Input
              label="Reason (shown if you reject)"
              value={rejectReason}
              onChange={setRejectReason}
              hint="The customer sees this when a payment is rejected, so they can fix it."
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <DestructiveButton
                disabled={busy !== null}
                onClick={() => {
                  if (!rejectArmed) {
                    setRejectArmed(true);
                    return;
                  }
                  setRejectArmed(false);
                  onReject();
                }}
                className="sm:flex-1"
              >
                {busy === 'reject'
                  ? 'Rejecting…'
                  : rejectArmed
                    ? 'Really reject? Customer is notified'
                    : 'Reject'}
              </DestructiveButton>
              <PrimaryButton
                disabled={busy !== null}
                onClick={() => {
                  setRejectArmed(false);
                  onConfirm();
                }}
                className="sm:flex-1"
              >
                {busy === 'confirm' ? 'Confirming…' : 'Confirm payment'}
              </PrimaryButton>
            </div>
          </div>
        </Group>
      ) : order.status === 'paid' || order.status === 'queued' ? (
        /* queued is where confirmed orders actually sit (confirm-payment
           runs paid → queued + builds print tasks). Without this branch the
           detail page showed NO next step for queued orders — the shopkeeper
           had no way to advance them when no print agent is connected. */
        <Group title="Next step">
          <div className="flex flex-col gap-2 sm:flex-row">
            <PrimaryButton
              disabled={busy !== null}
              onClick={() => void postAction('start', `/api/v1/shops/me/orders/${order.id}/start`)}
              className="sm:flex-1"
            >
              <Printer className="size-4" aria-hidden="true" />
              {busy === 'start' ? 'Starting…' : 'Start printing'}
            </PrimaryButton>
          </div>
          <p className="pt-2 text-xs text-[var(--label-2)]">
            {order.status === 'queued'
              ? 'Payment is confirmed and the print tasks are queued. Start printing to work on them at the counter, or let a connected printer pick them up automatically.'
              : 'Payment is confirmed. Starting printing moves the order to the print queue.'}
          </p>
        </Group>
      ) : order.status === 'printing' || order.status === 'partially_printed' ? (
        <Group title="Next step">
          <div className="flex flex-col gap-2 sm:flex-row">
            <PrimaryButton
              disabled={busy !== null}
              onClick={() => void postAction('ready', `/api/v1/shops/me/orders/${order.id}/ready`)}
              className="sm:flex-1"
            >
              {busy === 'ready' ? 'Marking…' : 'Mark ready for pickup'}
            </PrimaryButton>
          </div>
        </Group>
      ) : order.status === 'ready' || order.status === 'paid_on_pickup' ? (
        <Group title="Next step">
          <div className="flex flex-col gap-2 sm:flex-row">
            <PrimaryButton
              disabled={busy !== null}
              onClick={() => void postAction('complete', `/api/v1/shops/me/orders/${order.id}/complete`)}
              className="sm:flex-1"
            >
              {busy === 'complete' ? 'Marking…' : 'Mark collected'}
            </PrimaryButton>
          </div>
        </Group>
      ) : null}
    </div>
  );
}
