'use client';

/**
 * /shop/payments — spec screen 25.
 *
 * Clear ShopShell provides the chrome; this page renders only content.
 *
 * Data: GET /api/v1/shops/me/orders?limit=200. Payment status is derived
 * from order status + paidAt (same rule the old page used).
 *
 * Actions (all real):
 *   - Confirm per payment → POST /api/v1/shops/me/orders/{id}/confirm-payment
 *     { action: 'confirm', method: 'upi' } (inline, no navigation needed).
 *   - Counter payment (orders with NO submitted payment) → the customer
 *     placed the order but never submitted a UPI payment (no payment
 *     record exists — confirm would 404). The row offers "Counter payment"
 *     instead of "Confirm": it submits a counter_cash payment through the
 *     SAME public pipeline the walk-in flow uses (POST /o/{token}/payment
 *     { method: 'counter_cash' }), then confirms it — one tap, matching
 *     how the walk-in page handles the identical situation.
 *   - Confirm all (desktop) → confirms every pending row that HAS a
 *     submitted payment (UTR present), one call each, then reloads;
 *     failures are reported per-order. Counter-payment rows are skipped —
 *     taking cash payments in bulk without cash in hand is unsafe.
 *   - "Amount differs": NOT implemented — the order record carries no
 *     paid-amount field (only the order total + the UTR), so a mismatch
 *     cannot be detected from the API. The footnote says so, and the
 *     Confirm flow asks the shopkeeper to check the amount in their UPI
 *     app first. Adding mismatch detection needs a payments ledger with
 *     the amount actually received.
 *
 * Summary heuristic (same as before): paid-today orders WITH a UTR count
 * as UPI; paid-today orders WITHOUT one count as counter.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatINRFromPaise } from '@platform/utils';
import { useApiClient } from '@/components/portal/use-api-client';
import { timeAgoShort } from '@/components/portal/order-format';
import { PaymentEventAudit } from '@/components/portal/payment-event-audit';
import {
  Group,
  SegmentedControl,
  TintedButton,
  PrimaryButton,
  EmptyState,
  StatusPill,
  ShopPageHeader,
  SkeletonSecondary,
} from '@/components/clear';
import { CreditCard, Check, CheckCheck } from 'lucide-react';

interface OrderRow {
  id: string;
  customerToken: string;
  tokenNumber?: string | null;
  status:
    | 'awaiting_payment'
    | 'payment_submitted'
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
  paymentUtr?: string | null;
}

type PayStatus = 'pending' | 'verified' | 'failed' | 'refunded';

function paymentStatus(o: OrderRow): PayStatus {
  if (o.status === 'awaiting_payment' || o.status === 'payment_submitted') return 'pending';
  if (o.status === 'cancelled') return 'failed';
  if (o.status === 'refunded') return 'refunded';
  return 'verified';
}

function isToday(iso: string): boolean {
  try {
    const d = new Date(iso);
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  } catch {
    return false;
  }
}

export default function ShopPaymentsPage() {
  const api = useApiClient();
  const router = useRouter();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'pending' | 'verified'>('pending');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [confirmAllDone, setConfirmAllDone] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionOk, setActionOk] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Payments · Printelyx';
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.request<{ data?: OrderRow[] }>(
        'GET',
        '/api/v1/shops/me/orders?limit=200',
      );
      if (r.status === 200 && r.data?.data) setOrders(r.data.data);
      else if (r.status === 401) {
        router.replace('/shop/login');
        return;
      } else setError('Could not load payments.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [api, router]);

  useEffect(() => {
    if (!api.token) return;
    void load();
  }, [api.token, load]);

  const pending = useMemo(
    () =>
      orders
        .filter((o) => paymentStatus(o) === 'pending')
        .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)),
    [orders],
  );
  const verified = useMemo(
    () =>
      orders
        .filter((o) => paymentStatus(o) === 'verified')
        .sort((a, b) => +new Date(b.paidAt ?? b.createdAt) - +new Date(a.paidAt ?? a.createdAt)),
    [orders],
  );

  const summary = useMemo(() => {
    const todayPaid = orders.filter((o) => o.paidAt !== null && isToday(o.paidAt));
    const upiPaise = todayPaid
      .filter((o) => Boolean(o.paymentUtr))
      .reduce((acc, o) => acc + o.totalAmountPaise, 0);
    const counterPaise = todayPaid
      .filter((o) => !o.paymentUtr)
      .reduce((acc, o) => acc + o.totalAmountPaise, 0);
    const unpaidReady = orders.filter(
      (o) => (o.status === 'ready' || o.status === 'collected') && o.paidAt === null,
    ).length;
    return { upiPaise, counterPaise, unpaidReady };
  }, [orders]);

  const confirmOne = useCallback(
    async (o: OrderRow) => {
      setConfirmingId(o.id);
      setActionError(null);
      setActionOk(null);
      try {
        // No submitted payment → counter-payment flow (same pipeline as
        // walk-in): submit the counter_cash payment first, then confirm.
        if (!o.paymentUtr) {
          if (o.totalAmountPaise <= 0) {
            setActionError(
              'This order has no amount to take yet — the customer has not added any files. Open it from Orders to see what is missing.',
            );
            return;
          }
          const submitR = await fetch(`/api/v1/o/${o.customerToken}/payment`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              method: 'counter_cash',
              declaredAmountPaise: o.totalAmountPaise,
            }),
          });
          if (!submitR.ok) {
            // Surface the API's reason (e.g. "Amount must be positive.")
            // instead of a generic failure.
            let reason = 'Could not record the counter payment.';
            try {
              const body = (await submitR.json()) as { error?: { message?: string } };
              if (body?.error?.message) reason = body.error.message;
            } catch {
              // keep the generic reason
            }
            setActionError(`${reason} Ask the customer to submit payment from their tracking page, or retry.`);
            return;
          }
        }
        const r = await api.request<{ error?: { message?: string } }>(
          'POST',
          `/api/v1/shops/me/orders/${o.id}/confirm-payment`,
          { body: { action: 'confirm', method: o.paymentUtr ? 'upi' : 'counter_cash' } },
        );
        if (r.status >= 400) {
          setActionError(r.data?.error?.message ?? `Could not confirm (HTTP ${r.status}).`);
          return;
        }
        setActionOk(
          o.paymentUtr
            ? `Confirmed ${formatINRFromPaise(o.totalAmountPaise)} for ${o.customerPhone ?? 'the customer'}.`
            : `Counter payment of ${formatINRFromPaise(o.totalAmountPaise)} recorded and confirmed.`,
        );
        await load();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setConfirmingId(null);
      }
    },
    [api, load],
  );

  const confirmAll = useCallback(async () => {
    // Only orders WITH a submitted payment (UTR) are bulk-confirmed —
    // counter-payment rows need the cash in hand, so they stay individual.
    const withUtr = pending.filter((o) => Boolean(o.paymentUtr));
    if (withUtr.length === 0) return;
    setConfirmingAll(true);
    setConfirmAllDone(0);
    setActionError(null);
    setActionOk(null);
    const failures: string[] = [];
    for (const o of withUtr) {
      try {
        const r = await api.request<{ error?: { message?: string } }>(
          'POST',
          `/api/v1/shops/me/orders/${o.id}/confirm-payment`,
          { body: { action: 'confirm', method: 'upi' } },
        );
        if (r.status >= 400) failures.push(o.tokenNumber ?? o.id);
      } catch {
        failures.push(o.tokenNumber ?? o.id);
      }
      setConfirmAllDone((n) => n + 1);
    }
    await load();
    setConfirmingAll(false);
    if (failures.length === 0) {
      setActionOk(`Confirmed all ${withUtr.length} payment${withUtr.length === 1 ? '' : 's'}.`);
    } else {
      setActionError(
        `Could not confirm ${failures.length} payment${failures.length === 1 ? '' : 's'}: ${failures.join(', ')}. The rest were confirmed.`,
      );
    }
  }, [api, pending, load]);

  const rows = tab === 'pending' ? pending : verified;

  return (
    <div className="flex flex-col gap-4">
      <ShopPageHeader
        title="Payments"
        description="Confirm UPI payments against the UTR the customer entered, or take a counter payment."
        actions={
          pending.some((o) => Boolean(o.paymentUtr)) ? (
            <TintedButton disabled={confirmingAll} onClick={() => void confirmAll()}>
              <CheckCheck className="size-4" aria-hidden="true" />
              {confirmingAll
                ? `Confirming… (${confirmAllDone}/${pending.filter((o) => Boolean(o.paymentUtr)).length})`
                : `Confirm all (${pending.filter((o) => Boolean(o.paymentUtr)).length})`}
            </TintedButton>
          ) : undefined
        }
      />

      {error ? (
        <Group>
          <p className="text-sm text-[var(--danger-text)]" role="alert">{error}</p>
          <div className="mt-3">
            <TintedButton onClick={() => void load()}>Try again</TintedButton>
          </div>
        </Group>
      ) : null}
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

      <SegmentedControl
        ariaLabel="Payment filter"
        value={tab}
        onChange={(v) => setTab(v as 'pending' | 'verified')}
        options={[
          { value: 'pending', label: `To confirm ${pending.length}` },
          { value: 'verified', label: 'Confirmed' },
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
        ) : rows.length === 0 ? (
          <div className="px-1 py-4">
            <EmptyState
              icon={<CreditCard className="size-7" />}
              title={tab === 'pending' ? 'No payments to confirm' : 'No confirmed payments yet'}
              description={
                tab === 'pending'
                  ? 'You are all caught up.'
                  : 'Confirmed payments will appear here.'
              }
            />
          </div>
        ) : (
          rows.map((o) => {
            const status = paymentStatus(o);
            const last4 = o.paymentUtr ? o.paymentUtr.slice(-4) : null;
            const needsCounter = status === 'pending' && !o.paymentUtr;
            return (
              <div
                key={o.id}
                className="flex min-h-[56px] items-center justify-between gap-3 border-b border-[var(--hairline)] py-2 last:border-b-0"
              >
                <Link href={`/shop/orders/${o.id}`} className="min-w-0">
                  <span className="block truncate text-[15px] font-medium text-[var(--label)]">
                    {o.customerPhone ?? 'Walk-in'}, {formatINRFromPaise(o.totalAmountPaise)}
                  </span>
                  <span className="block truncate text-sm text-[var(--label-2)]">
                    {last4
                      ? `UTR ending ${last4}, `
                      : needsCounter
                        ? 'No payment submitted — take at counter, '
                        : ''}
                    {timeAgoShort(status === 'pending' ? o.createdAt : (o.paidAt ?? o.createdAt))}
                    {status === 'failed' ? ' · Rejected' : ''}
                    {status === 'refunded' ? ' · Refunded' : ''}
                  </span>
                </Link>
                {status === 'pending' ? (
                  <PrimaryButton
                    size="compact"
                    disabled={confirmingId === o.id || confirmingAll}
                    onClick={() => void confirmOne(o)}
                    title={
                      needsCounter
                        ? 'Record a counter cash payment and confirm this order'
                        : 'Confirm the UPI payment the customer submitted'
                    }
                  >
                    <Check className="size-4" aria-hidden="true" />
                    {confirmingId === o.id
                      ? 'Confirming…'
                      : needsCounter
                        ? 'Counter payment'
                        : 'Confirm'}
                  </PrimaryButton>
                ) : (
                  <StatusPill status="ready" label="Paid" />
                )}
              </div>
            );
          })
        )}
      </Group>

      {/* Summary */}
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-3">
        <Group>
          <p className="text-xs text-[var(--label-2)]">UPI today</p>
          <p className="mt-1 text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
            {loading ? '—' : formatINRFromPaise(summary.upiPaise)}
          </p>
        </Group>
        <Group>
          <p className="text-xs text-[var(--label-2)]">Counter today</p>
          <p className="mt-1 text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
            {loading ? '—' : formatINRFromPaise(summary.counterPaise)}
          </p>
        </Group>
        <Group>
          <p className="text-xs text-[var(--label-2)]">Unpaid ready</p>
          <p className="mt-1 text-[24px] font-semibold leading-tight tabular-nums text-[var(--label)]">
            {loading ? '—' : summary.unpaidReady}
          </p>
        </Group>
      </div>
      <p className="-mt-1 text-xs leading-relaxed text-[var(--label-2)]">
        “UPI today” counts paid-today orders with a UTR; the rest count as
        counter. Amount mismatches can&apos;t be detected here — the order
        record has no paid-amount field, only the order total and the UTR.
        Check the amount in your UPI app before tapping Confirm.
      </p>
      {/* Feature 9: Payment Event Audit Trail */}
      <PaymentEventAudit />
    </div>
  );
}
