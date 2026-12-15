'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Phone, MapPin, Share2, XCircle, AlertTriangle, Loader2, CheckCircle2,
  ChevronRight, FileText, QrCode, RotateCcw, ScanLine, Smartphone,
} from 'lucide-react';

import { StatusPill } from '@/components/clear/status-pill';
import { PriceBreakdown, formatRupees, type PriceLine } from '@/components/clear/price-breakdown';
import { PrimaryButton, TintedButton as SecondaryButton, TextButton } from '@/components/clear/button';
import { ErrorState } from '@/components/clear/error-state';
import { Banner as OfflineBanner } from '@/components/clear/banner';
import { Toast } from '@/components/clear/toast';
import { UTRInput } from '@/components/clear/utr-input';
import { UpiQrCard } from '@/components/clear/upi-qr';
import { AppScreen } from '@/components/clear/app-screen';
import { AppCard, IconTile, PickupCodeTiles, TimelineStepIcon } from '@/components/clear/app-ui';
import { OrderTimeline } from '@/components/portal/order-timeline';
// Phase 24 wiring: offline queue for the two safe, idempotent customer
// actions on this page (UTR submit + cancel). Network-level failures
// (fetch throws — device offline) enqueue instead of erroring; the queue
// replays on reconnect (online event / SW Background Sync wake-up).
import { enqueue, QUEUE_DROPPED_EVENT } from '@/lib/customer/offline-queue';
import { useOfflineQueue } from '@/lib/customer/use-offline-queue';

import { useTrackPoll, type FetchResult } from '@/lib/hooks/use-track-poll';
import { useOnline, useShare } from '@/lib/hooks/use-online';
import { useMobileDevice } from '@/lib/hooks/use-mobile-device';
import {
  mapToPill, buildTimeline, formatStepTimestamp, statusLabel,
  isCancelledStatus, canCancel, isTerminalStatus,
} from '@/lib/customer/order-status-mapping';
import { openStreetMapUrl } from '@/lib/location/validation';
import { saveRecentOrder } from '@/lib/customer/recent-orders';
import { track as trackEvent, ANALYTICS_EVENTS } from '@/lib/customer/analytics';

/**
 * /o/[token] — live order tracking (Dec 2026 app-screen redesign, reference:
 * Track order@2x).
 *
 * No login: the 128-bit token IS the credential. Polls `/api/v1/o/[token]`
 * with visibility-aware exponential backoff (5s → 10s → 30s → 60s, stop
 * after 30 min of no status change). Polling is the live-update mechanism
 * — there is no socket in production (see `useTrackPoll`); the page shows
 * the last successful check time so the customer can see it is still
 * updating.
 *
 * Canvas per the reference: "< Orders" back row + order number, a status
 * headline ("Printing now"), the pickup-code digit tiles, the 4-step
 * timeline card, a details card (shop + files), and the "Call shop" CTA.
 * Every previous capability is preserved below in matching cards: payment
 * (UPI intent / UTR / counter), per-set printing progress, document
 * editing before payment, the full activity trail, price breakdown,
 * directions / share, cancel-before-printing and the reopen QR.
 */

// ── Response shape from GET /api/v1/o/[token] ─────────────────────────────
type Track = {
  order: {
    id: string;
    orderNumber: string | null;
    status: string;
    totalPaise: number;
    subtotalPaise: number;
    addonsPaise: number;
    pickupCode: string | null;
    urgent: boolean;
    placedAt: string | null;
    paidAt: string | null;
    readyAt: string | null;
    collectedAt: string | null;
    cancelReason: string | null;
    priceSnapshot: unknown;
  };
  shop: { name: string; address: string; phone: string; latitude: number | null; longitude: number | null } | null;
  upiIntentUrl: string | null;
  payment: {
    method: string;
    status: string;
    utr: string | null;
    rejectReason: string | null;
  } | null;
  // Per-file print config + individual price (from orderTracking).
  files: Array<{
    id: string; name: string; status: string; pageCount: number | null; colorSuggestion: unknown;
    copies: number; colorMode: string; pageRange: string | null; paperSize: string;
    duplex: boolean; pricePaise: number;
  }>;
  tasks: Array<{
    id: string;
    kind: string | null;
    colorMode: string | null;
    sheetCount: number | null;
    copies: number | null;
    setLabel: string | null;
    status: string;
    lastError: string | null;
  }>;
  events: Array<{ type: string; actorType: string; at: string; data?: unknown }>;
};

// ── Per-task status copy (kept terse and in the shop's vocabulary) ────────
const TASK_STATUS_LABEL: Record<string, { label: string; className: string }> = {
  queued:      { label: 'Queued',                 className: 'text-[var(--label-2)]' },
  dispatched:  { label: 'Sent to printer',        className: 'text-[var(--label-2)]' },
  received:    { label: 'Received by printer',    className: 'text-[var(--label-2)]' },
  printing:    { label: 'Printing',               className: 'text-[var(--accent)]' },
  spooled:     { label: 'Spooled',                className: 'text-[var(--accent)]' },
  printed:     { label: 'Printed',                className: 'text-[var(--accent)]' },
  completed:   { label: 'Printed',                className: 'text-[var(--accent)]' },
  uncertain:   { label: 'Uncertain — shop checking', className: 'text-[var(--color-warning)]' },
  failed:      { label: 'Failed — shop notified', className: 'text-[var(--color-error)]' },
  cancelled:   { label: 'Cancelled',              className: 'text-[var(--label-2)]' },
};

/** Headline + subtitle for the order's current status (reference: "Printing now / Most orders are ready in 10–20 minutes."). */
function statusHeadline(status: string, hasPickupCode: boolean): { title: string; sub: string } {
  switch (status) {
    case 'draft':
    case 'awaiting_payment':
    case 'payment_submitted':
      return {
        title: 'Payment pending',
        sub: 'Pay to start printing — many orders are ready the same day; this page shows live progress.',
      };
    case 'paid':
    case 'queued':
      return { title: 'Preparing to print', sub: 'Ready times vary by shop and workload — this page updates live.' };
    case 'printing':
    case 'partially_printed':
      return { title: 'Printing now', sub: 'Your shop is printing — this page updates as soon as it is ready.' };
    case 'ready':
    case 'paid_on_pickup':
      return {
        title: 'Ready for pickup',
        sub: hasPickupCode ? 'Show your pickup code at the counter.' : 'Show your order number at the counter.',
      };
    case 'collected':
      return { title: 'Collected', sub: 'Everything was picked up. Thanks for printing with us.' };
    case 'cancelled':
      return { title: 'Order cancelled', sub: 'This order was cancelled and will not be printed.' };
    case 'failed':
      return { title: 'Order failed', sub: 'Something went wrong — the shop has been notified.' };
    case 'expired':
      return { title: 'Order expired', sub: 'This order expired before it was paid.' };
    default:
      return { title: statusLabel(status), sub: 'This page shows live progress — no need to refresh.' };
  }
}

export default function TrackOrderPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = params.token;

  const online = useOnline();
  const share = useShare();

  // The fetcher wraps the polling hook — it must NOT throw on HTTP errors.
  const fetcher = useCallback(async (): Promise<FetchResult<Track>> => {
    try {
      const res = await fetch(`/api/v1/o/${token}`, { headers: { Accept: 'application/json' } });
      const d = (await res.json()) as { data?: Track; error?: { message?: string } };
      if (res.ok) {
        return { ok: true, status: res.status, data: d.data };
      }
      return {
        ok: false,
        status: res.status,
        message: d?.error?.message ?? (res.status === 404 ? 'Order not found' : 'Could not load this order'),
      };
    } catch {
      return { ok: false, status: 0, message: 'Network error — check your connection and try again.' };
    }
  }, [token]);

  const { phase, data, error, notFound, lastUpdatedAt, refresh } = useTrackPoll<Track>(fetcher, [token]);

  // Persist the order into the device-local recent-orders list so /orders
  // can list it. Skip on the very first load (no data yet) and only update
  // when the shape is real (we need shopName + totalPaise).
  useEffect(() => {
    if (!data || !data.shop) return;
    saveRecentOrder({
      token,
      shopSlug: null, // The tracking API does not expose the shop slug.
      shopName: data.shop.name,
      orderNumber: data.order.orderNumber,
      pickupCode: data.order.pickupCode,
      totalPaise: data.order.totalPaise,
      status: data.order.status,
      placedAt: data.order.placedAt ?? new Date().toISOString(),
    });
  }, [data, token]);

  // ── Analytics: fire `order_ready_seen` / `payment_confirmed` /
  //    `payment_rejected` once each, on the relevant transition. We use
  //    refs so re-renders (poll ticks) don't double-fire.
  const firedReadyRef = useRef(false);
  const firedConfirmedRef = useRef(false);
  const firedRejectedRef = useRef(false);
  useEffect(() => {
    if (!data) return;
    // order_ready_seen — the customer is looking at the order while it's
    // ready for pickup (the polling just surfaced a 'ready' or
    // 'paid_on_pickup' status).
    if (
      !firedReadyRef.current &&
      (data.order.status === 'ready' || data.order.status === 'paid_on_pickup')
    ) {
      firedReadyRef.current = true;
      trackEvent(ANALYTICS_EVENTS.orderReadySeen, {});
    }
    // payment_confirmed — the shop confirmed the payment.
    if (
      !firedConfirmedRef.current &&
      data.payment &&
      data.payment.status === 'CONFIRMED'
    ) {
      firedConfirmedRef.current = true;
      trackEvent(ANALYTICS_EVENTS.paymentConfirmed, {});
    }
    // payment_rejected — the shop rejected the payment reference.
    if (
      !firedRejectedRef.current &&
      data.payment &&
      data.payment.status === 'REJECTED'
    ) {
      firedRejectedRef.current = true;
      trackEvent(ANALYTICS_EVENTS.paymentRejected, {});
    }
  }, [data]);

  // Toast state — surfaces share / cancel / payment outcomes.
  const [toast, setToast] = useState<{ variant: 'success' | 'error' | 'info'; message: string }>({ variant: 'info', message: '' });

  // Phase 24 wiring: replays queued actions when connectivity returns and
  // mirrors the pending count (shown in the toast copy when an action is
  // queued offline).
  const offlineQueue = useOfflineQueue();

  // ── QR: fetch the order-tracking-URL QR PNG data URL once the page mounts.
  //    The QR lets the customer scan the slip from another device to reopen
  //    the tracking page. /api/v1/qr is the production route (stateless,
  //    rate-limited).
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const trackingUrl = typeof window !== 'undefined'
      ? `${window.location.origin}/o/${token}`
      : `/o/${token}`;
    fetch(`/api/v1/qr?data=${encodeURIComponent(trackingUrl)}`)
      .then(r => r.json())
      .then(d => {
        if (!alive) return;
        if (d?.data?.pngDataUrl) setQrDataUrl(d.data.pngDataUrl);
      })
      .catch(() => { /* QR is non-essential — the slip renders a placeholder */ });
    return () => { alive = false; };
  }, [token]);

  // ── CL-017: surface offline-queue DROPS ──
  // When a queued action fails a replay with a terminal 4xx (e.g. a payment
  // declaration the server rejected), the queue drops it — this page told
  // the customer it "will be submitted automatically", so the drop MUST be
  // visible: an error toast names the action and its outcome.
  useEffect(() => {
    const onDropped = (e: Event) => {
      const detail = (e as CustomEvent<{ url?: string; status?: number }>).detail ?? {};
      const isPayment = typeof detail.url === 'string' && detail.url.includes('/payment');
      setToast({
        variant: 'error',
        message: isPayment
          ? 'Your saved payment reference could NOT be submitted (the shop has not received it). Please submit it again while online.'
          : 'A saved offline action could not be completed. Please retry while online.',
      });
    };
    window.addEventListener(QUEUE_DROPPED_EVENT, onDropped as EventListener);
    return () => window.removeEventListener(QUEUE_DROPPED_EVENT, onDropped as EventListener);
  }, []);

  // ── Action: share the tracking link ──
  const onShare = useCallback(async () => {
    const url = typeof window !== 'undefined' ? window.location.href : `/o/${token}`;
    const result = await share(url, 'My print order', 'Track my print order here:');
    if (result === 'shared') {
      setToast({ variant: 'success', message: 'Shared the order link.' });
    } else if (result === 'copied') {
      setToast({ variant: 'success', message: 'Order link copied to clipboard.' });
    } else {
      setToast({ variant: 'info', message: 'Could not share — copy the URL from your browser.' });
    }
  }, [share, token]);

  // ── Action: open Google Maps directions to the shop ──
  // Prefers exact coordinates when the shop has set a location.
  const onDirections = useCallback(() => {
    if (!data?.shop) return;
    const lat = data.shop.latitude;
    const lng = data.shop.longitude;
    const q = lat != null && lng != null
      ? `${lat},${lng}`
      : `${data.shop.name}, ${data.shop.address}`;
    window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`, '_blank', 'noopener,noreferrer');
  }, [data]);

  // ── Action: cancel the order (only before printing) ──
  // Reason dropdown (POST /api/v1/o/[token]/cancel accepts { reason }).
  // No refund is claimed here: per /refund-policy, refunds are issued
  // directly by the shop to the customer's UPI account — Printelyx
  // never holds the money, so a cancelled order is "refund requested
  // from the shop", not "refunded".
  const CANCEL_REASONS = [
    'Changed my mind',
    'Uploaded the wrong files',
    'Ordered from the wrong shop by mistake',
    'Price is too high',
    'No longer needed',
    'Other',
  ];
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);
  const [cancelling, setCancelling] = useState(false);
  const onCancel = useCallback(async () => {
    if (!data) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/v1/o/${token}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error?.message ?? 'Could not cancel');
      setToast({ variant: 'success', message: 'Order cancelled. The shop has been notified.' });
      setShowCancel(false);
      refresh();
    } catch (e) {
      // Phase 24 wiring: a network-level failure (fetch throws — offline)
      // enqueues the idempotent cancel; the queue replays it when the
      // connection returns. Server-side rejections still error inline.
      if (e instanceof TypeError) {
        enqueue({ url: `/api/v1/o/${token}/cancel`, method: 'POST', body: { reason: cancelReason } });
        setToast({ variant: 'info', message: `You're offline — the cancellation is saved and will be sent automatically when you're back online.` });
        setShowCancel(false);
        return;
      }
      setToast({ variant: 'error', message: e instanceof Error ? e.message : 'Could not cancel' });
    } finally {
      setCancelling(false);
    }
  }, [data, token, refresh, cancelReason]);

  // ── Action: edit one file's print settings ──
  // The API permits this only while status is 'awaiting_payment'
  // (PATCH /api/v1/orders/:id/files/:fileId, X-Order-Token auth — the
  // server rejects edits in any other status). Editing reprices the
  // file and the order total; the page refreshes to show the new total.
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ copies: 1, colorMode: 'bw', paperSize: 'a4', duplex: false });
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const canEditFiles = (status: string) => status === 'awaiting_payment';
  const startEdit = useCallback((file: Track['files'][number]) => {
    setEditError(null);
    setEditDraft({
      copies: file.copies ?? 1,
      colorMode: file.colorMode === 'color' ? 'color' : 'bw',
      paperSize: file.paperSize ?? 'a4',
      duplex: file.duplex ?? false,
    });
    setEditingFileId(file.id);
  }, []);
  const saveEdit = useCallback(async (fileId: string) => {
    if (!data) return;
    setEditError(null);
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/v1/orders/${data.order.id}/files/${fileId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Order-Token': token },
        body: JSON.stringify(editDraft),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error?.message ?? 'Could not save the changes');
      setToast({ variant: 'success', message: 'Print settings updated — the total was recalculated.' });
      setEditingFileId(null);
      refresh();
    } catch (e) {
      setEditError(e instanceof Error ? e.message : 'Could not save the changes');
    } finally {
      setSavingEdit(false);
    }
  }, [data, token, refresh, editDraft]);

  // ── Action: resubmit a UTR (when payment was rejected) ──
  const [utrValue, setUtrValue] = useState('');
  const [utrError, setUtrError] = useState<string | null>(null);
  const [submittingUtr, setSubmittingUtr] = useState(false);
  const [counterPaying, setCounterPaying] = useState(false);

  // ── UPI deep-link capability + QR fallback ──
  // Phones hand `upi://` URIs to the OS intent picker; desktop browsers
  // have no handler, so navigating lands on Chrome's
  // net::ERR_UNKNOWN_URL_SCHEME error page. On desktop we highlight the
  // scannable UPI QR instead of navigating. `null` until mount keeps SSR
  // and first client render identical.
  const isMobileDevice = useMobileDevice();
  const [upiQrHint, setUpiQrHint] = useState(false);
  const upiQrRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!upiQrHint) return;
    const t = window.setTimeout(() => setUpiQrHint(false), 8000);
    return () => window.clearTimeout(t);
  }, [upiQrHint]);
  const openUpiApp = useCallback(() => {
    const url = data?.upiIntentUrl;
    if (!url) return;
    if (isMobileDevice === false) {
      setUpiQrHint(true);
      upiQrRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    window.location.href = url;
  }, [data, isMobileDevice]);
  const onSubmitUtr = useCallback(async () => {
    if (!data) return;
    setUtrError(null);
    setSubmittingUtr(true);
    // CL-017 fix: the payment route REQUIRES declaredAmountPaise (Feature 4
    // W2) — the tracking page previously omitted it in every call site,
    // so every UTR submission from this page failed validation (400) and
    // the offline replay was silently DROPPED by the queue's 4xx handling
    // after the UI had promised auto-submission. All bodies now carry the
    // order total from the tracking payload (totalPaise).
    const paymentBody = {
      method: 'upi' as const,
      utr: utrValue.replace(/\D/g, ''),
      declaredAmountPaise: data.order.totalPaise,
    };
    try {
      const res = await fetch(`/api/v1/o/${token}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(paymentBody),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error?.message ?? 'Could not submit the payment');
      setToast({ variant: 'success', message: 'Payment reference submitted. Waiting for the shop to confirm.' });
      setUtrValue('');
      refresh();
    } catch (e) {
      // Phase 24 wiring: offline UTR submit — enqueue the idempotent
      // payment/UTR declaration; replayed automatically on reconnect.
      if (e instanceof TypeError) {
        enqueue({
          url: `/api/v1/o/${token}/payment`,
          method: 'POST',
          body: paymentBody,
        });
        setToast({ variant: 'info', message: `You're offline — the payment reference is saved and will be submitted automatically when you're back online.` });
        setUtrValue('');
        return;
      }
      setUtrError(e instanceof Error ? e.message : 'Could not submit the payment');
    } finally {
      setSubmittingUtr(false);
    }
  }, [data, token, utrValue, refresh]);

  const onCounterPay = useCallback(async () => {
    if (!data || counterPaying) return;
    setCounterPaying(true);
    // CL-017: counter payments also declare the order total (Feature 4 W2
    // — the route requires declaredAmountPaise for every method).
    try {
      const res = await fetch(`/api/v1/o/${token}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'counter_cash',
          declaredAmountPaise: data.order.totalPaise,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error?.message ?? 'Could not switch to counter payment');
      setToast({ variant: 'success', message: 'You will pay at the counter when you collect.' });
      refresh();
    } catch (e) {
      setToast({ variant: 'error', message: e instanceof Error ? e.message : 'Could not switch to counter payment' });
    } finally {
      setCounterPaying(false);
    }
  }, [data, token, refresh, counterPaying]);

  // ── Action: one-tap reorder (finished orders only) ──
  // POST /api/v1/o/[token]/reorder clones the order (same shop, files,
  // specs) into a fresh awaiting_payment order; the page then redirects to
  // the new /o/[token] to pay. On FILES_EXPIRED (the shop's retention
  // window lapsed — files are kept `retentionHours` after pickup, 7 days
  // max) the button is replaced by a friendly note + a link back to the
  // shop page. The shop slug arrives in the error payload (the tracking
  // API itself does not expose it).
  const [reordering, setReordering] = useState(false);
  const [reorderExpired, setReorderExpired] = useState<{ shopSlug: string | null } | null>(null);
  const onReorder = useCallback(async () => {
    setReordering(true);
    setReorderExpired(null);
    try {
      const res = await fetch(`/api/v1/o/${token}/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const d = await res.json();
      if (!res.ok) {
        if (d?.error?.code === 'FILES_EXPIRED') {
          const details = (d.error.details ?? {}) as { shopSlug?: unknown };
          setReorderExpired({
            shopSlug: typeof details.shopSlug === 'string' ? details.shopSlug : null,
          });
          return;
        }
        throw new Error(d?.error?.message ?? 'Could not reorder');
      }
      setToast({ variant: 'success', message: `Order ${d.data.orderNumber} created — pay to start printing.` });
      router.push(`/o/${d.data.token}`);
    } catch (e) {
      setToast({ variant: 'error', message: e instanceof Error ? e.message : 'Could not reorder' });
    } finally {
      setReordering(false);
    }
  }, [token, router]);

  // ── Derived view state ──
  const track = data;
  const cancelled = track ? isCancelledStatus(track.order.status) : false;
  const canCancelOrder = track ? canCancel(track.order.status) : false;
  const pillVariant = track ? mapToPill(track.order.status) : 'pending';
  const pillLabel = track ? statusLabel(track.order.status) : '';

  const timeline = useMemo(() => {
    if (!track) return [];
    return buildTimeline(track.order.status, {
      Placed:    formatStepTimestamp(track.order.placedAt),
      Payment:   formatStepTimestamp(track.order.paidAt),
      Ready:     formatStepTimestamp(track.order.readyAt),
      Collected: formatStepTimestamp(track.order.collectedAt),
    });
  }, [track]);

  const priceLines = useMemo<PriceLine[]>(() => {
    if (!track) return [];
    const lines: PriceLine[] = [
      { label: 'Subtotal', amountPaise: track.order.subtotalPaise },
    ];
    if (track.order.addonsPaise > 0) {
      lines.push({ label: 'Add-ons', amountPaise: track.order.addonsPaise });
    }
    if (track.order.urgent) {
      lines.push({ label: 'Urgent surcharge', amountPaise: 0 });
    }
    return lines;
  }, [track]);

  // ── Loading skeleton (first load only) ──
  if (phase === 'loading' && !track) {
    return (
      <AppScreen>
        <OfflineBanner variant="offline" show={!online}>You are offline.</OfflineBanner>
        <div className="space-y-4" aria-busy="true" aria-live="polite">
          <div className="h-5 w-24 animate-pulse rounded-full bg-[var(--surface)]" />
          <div className="h-8 w-48 animate-pulse rounded-lg bg-[var(--surface)]" />
          <div className="h-4 w-72 animate-pulse rounded-full bg-[var(--surface)]" />
          <div className="h-[168px] animate-pulse rounded-[16px] bg-[var(--surface)]" />
          <div className="h-[248px] animate-pulse rounded-[16px] bg-[var(--surface)]" />
          <div className="h-[168px] animate-pulse rounded-[16px] bg-[var(--surface)]" />
        </div>
      </AppScreen>
    );
  }

  // ── Invalid token: dedicated "Order not found" panel ──
  if (notFound) {
    return (
      <AppScreen topRow={
        <button
          type="button"
          onClick={() => router.push('/orders')}
          className="mb-4 inline-flex items-center gap-1 text-[15px] font-semibold text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        >
          <ChevronRight className="size-4 rotate-180" aria-hidden="true" />
          Orders
        </button>
      }>
        <OfflineBanner variant="offline" show={!online}>You are offline.</OfflineBanner>
        <ErrorState
          message="We couldn't find this order."
          fix="Check your link — the order token may have expired or be incomplete. Open the link from your receipt."
        />
      </AppScreen>
    );
  }

  // ── Generic error (network / server) ──
  if (phase === 'error' && !track) {
    return (
      <AppScreen topRow={
        <button
          type="button"
          onClick={() => router.push('/orders')}
          className="mb-4 inline-flex items-center gap-1 text-[15px] font-semibold text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        >
          <ChevronRight className="size-4 rotate-180" aria-hidden="true" />
          Orders
        </button>
      }>
        <OfflineBanner variant="offline" show={!online}>You are offline.</OfflineBanner>
        <ErrorState
          message="We couldn't load this order."
          fix="Check your connection and try again. If the problem persists, open the link from your receipt."
          onRetry={() => refresh()}
        />
        <Toast variant="error" message={error ?? ''} onDismiss={() => {}} />
      </AppScreen>
    );
  }

  if (!track) {
    // Defensive — shouldn't reach here, but render a stable fallback.
    return (
      <AppScreen>
        <ErrorState message="We couldn't load this order." onRetry={() => refresh()} />
      </AppScreen>
    );
  }

  // ── Main content ──
  const orderNumber = track.order.orderNumber ?? `Order ${token.slice(0, 6)}`;
  const shopName = track.shop?.name ?? 'This shop';
  const shopPhone = track.shop?.phone;
  const shopAddress = track.shop?.address;
  const shopLat = track.shop?.latitude ?? null;
  const shopLng = track.shop?.longitude ?? null;
  const totalRupees = formatRupees(track.order.totalPaise);
  const { title: headline, sub: subheadline } = statusHeadline(
    track.order.status,
    Boolean(track.order.pickupCode),
  );

  // Payment state — surfaced as a card below the details card.
  const payment = track.payment;
  const paymentPending = payment && payment.method === 'upi' && payment.status === 'SUBMITTED';
  const paymentConfirmed = payment && payment.status === 'CONFIRMED';
  const paymentRejected = payment && payment.status === 'REJECTED';
  const paymentCounter = payment && (payment.method === 'counter_cash' || payment.method === 'counter_upi') && payment.status !== 'CONFIRMED';
  const needsUtr = track.order.status === 'awaiting_payment' || paymentRejected;

  // Timeline step labels (reference: "Order placed / Paid · UPI to shop /
  // Printing / Ready for pickup") — the payment label reflects how it was paid.
  const paymentStepLabel = payment?.method === 'upi'
    ? 'Paid · UPI to shop'
    : payment?.method === 'counter_cash' || payment?.method === 'counter_upi'
      ? 'Paid at counter'
      : 'Paid';
  const stepLabel = (label: string) =>
    label === 'Placed' ? 'Order placed'
    : label === 'Payment' ? paymentStepLabel
    : label === 'Printing' ? 'Printing'
    : label === 'Ready' ? 'Ready for pickup'
    : label;

  return (
    <AppScreen
      desktopWidthClass="lg:max-w-[900px]"
      topRow={
        /* "< Orders" back row + the order number, per the reference */
        <div className="mb-5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => router.push('/orders')}
            className="inline-flex items-center gap-1 text-[15px] font-semibold text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            <ChevronRight className="size-4 rotate-180" aria-hidden="true" />
            Orders
          </button>
          <span className="text-[15px] text-[var(--label-2)] tabular-nums">{orderNumber}</span>
        </div>
      }
    >
      <OfflineBanner variant="offline" show={!online}>You are offline.</OfflineBanner>

      {/* Urgent badge — if the order is marked urgent, call it out up top */}
      {track.order.urgent && (
        <div
          className="mb-4 flex items-center gap-2 rounded-[12px] bg-[#FFF4E0] px-4 py-2.5 text-[13px] font-medium text-[#8A5A00]"
          role="status"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          Marked urgent — the shop will print this first.
        </div>
      )}

      {/* ── Status headline ── */}
      <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-[var(--label)] lg:text-[32px]">
        {headline}
      </h1>
      {subheadline && (
        <p className="mt-1 text-[15px] leading-snug text-[var(--label-2)] lg:text-[16px]">{subheadline}</p>
      )}

      {/* Desktop (lg+): two columns — status flow on the left (pickup code,
          timeline, printing progress, activity), order + payment details on
          the right. Mobile keeps the exact single-column mockup order; the
          grid only re-flows the SAME sections at lg. */}
      <div className="mt-5 space-y-4 lg:mt-6 lg:grid lg:grid-cols-2 lg:gap-x-6 lg:gap-y-4 lg:space-y-0">
        {/* ── Pickup code card (digit tiles per the reference) ── */}
        {track.order.pickupCode && !cancelled ? (
          <AppCard>
            <PickupCodeTiles
              code={track.order.pickupCode}
              helper="Show this code at the counter"
            />
          </AppCard>
        ) : cancelled ? (
          <AppCard className="p-4" ariaLabel="Cancelled order notice">
            <div className="flex items-start gap-3">
              <XCircle className="mt-0.5 size-5 shrink-0 text-[#C0392B]" aria-hidden="true" />
              <div className="flex-1">
                <p className="text-[14px] font-semibold text-[var(--label)]">
                  This order was {statusLabel(track.order.status).toLowerCase()}.
                </p>
                {track.order.cancelReason && (
                  <p className="mt-1 text-[13px] text-[var(--label-2)]">{track.order.cancelReason}</p>
                )}
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--label-2)]">
                  Place a new order at the shop to print again.
                  If you already paid, ask the shop for a refund — refunds are issued directly by the shop to
                  your UPI account. See our{' '}
                  <a href="/refund-policy" className="underline hover:text-[var(--label)]">refund policy</a>.
                </p>
              </div>
            </div>
          </AppCard>
        ) : !track.order.pickupCode ? (
          <AppCard className="p-4" ariaLabel="Order placed">
            <p className="text-[14px] font-semibold text-[var(--label)]">
              {track.order.orderNumber ? `Order ${track.order.orderNumber}` : orderNumber} placed.
            </p>
            <p className="mt-1 text-[13px] text-[var(--label-2)]">
              Your pickup code will appear here once the order is confirmed.
            </p>
          </AppCard>
        ) : null}

        {/* ── One-tap reorder (finished orders only) ──
            Terminal state (collected / cancelled / failed / expired): offer
            the same files + print settings as a fresh payable order. The
            server re-prices and re-checks retention — on FILES_EXPIRED the
            button is swapped for a "start again at the shop" note with a
            deep link to the shop page (slug from the error payload). */}
        {isTerminalStatus(track.order.status) && (
          <AppCard className="p-4" ariaLabel="Reorder this order">
            {reorderExpired ? (
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[#8A5A00]" aria-hidden="true" />
                <div className="flex-1">
                  <p className="text-[14px] font-semibold text-[var(--label)]">
                    Files no longer available
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[var(--label-2)]">
                    {shopName} keeps order files for a limited time after pickup, so this order can no
                    longer be reprinted as-is. Upload the files again to print with the same settings.
                  </p>
                  {reorderExpired.shopSlug && (
                    <a
                      href={`/s/${reorderExpired.shopSlug}`}
                      className="mt-2 inline-flex min-h-[44px] items-center gap-2 text-[14px] font-semibold text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                    >
                      <RotateCcw className="size-4" aria-hidden="true" />
                      Start a new order at {shopName}
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <PrimaryButton onClick={onReorder} loading={reordering} className="w-full">
                  <RotateCcw className="size-5" aria-hidden="true" />
                  Reorder — same files & settings
                </PrimaryButton>
                <p className="text-center text-[12px] leading-relaxed text-[var(--label-2)]">
                  Creates a new order at {shopName} with the same documents and print settings.
                </p>
              </div>
            )}
          </AppCard>
        )}

        {/* ── Status timeline card ── */}
        <section aria-labelledby="status-heading">
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h2 id="status-heading" className="text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
              Status
            </h2>
            {/* Honest connection state: live updates are polling, so freshness
                is the signal — the time of the last successful check. */}
            {lastUpdatedAt != null && (
              <p className="text-[11px] text-[var(--label-3)]">
                Live · updated{' '}
                {new Date(lastUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
          </div>
          <AppCard className="px-4 py-3">
            {timeline.map((step, i) => (
              <div key={step.label}>
                {i > 0 && (
                  <div
                    aria-hidden="true"
                    className={[
                      'ml-[13px] h-4 w-[2px] rounded',
                      timeline[i - 1].status === 'done' ? 'bg-[var(--accent)]' : 'bg-[#D1D5DB]',
                    ].join(' ')}
                  />
                )}
                <div className="flex items-center justify-between gap-3 py-1.5">
                  <span className="flex items-center gap-3.5">
                    <TimelineStepIcon status={step.status} />
                    <span
                      className={[
                        'text-[15px]',
                        step.status === 'future' ? 'font-medium text-[var(--label-2)]' : 'font-semibold text-[var(--label)]',
                      ].join(' ')}
                    >
                      {stepLabel(step.label)}
                    </span>
                  </span>
                  <span className="shrink-0 text-[13px] text-[var(--label-2)] tabular-nums">
                    {step.timestamp ?? (step.status === 'future' ? '—' : '')}
                  </span>
                </div>
              </div>
            ))}
          </AppCard>
        </section>

        {/* ── Details card: shop + files ── */}
        <section aria-label="Order details">
          <AppCard>
            {/* Shop row — opens directions */}
            {track.shop && (
              <button
                type="button"
                onClick={onDirections}
                className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                <IconTile tone="accent">
                  <MapPin className="size-5" strokeWidth={2} />
                </IconTile>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-semibold leading-tight text-[var(--label)]">
                    {shopName}
                  </span>
                  {shopAddress && (
                    <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">{shopAddress}</span>
                  )}
                </span>
                <ChevronRight className="size-5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              </button>
            )}

            {/* File rows — per-file page count + price */}
            {track.files.map((f, fi) => (
              <div
                key={f.id}
                className={fi === 0 && track.shop ? 'border-t border-[var(--hairline)]' : ''}
              >
                <div className="flex items-center gap-3.5 px-4 py-3.5">
                  <IconTile tone="gray">
                    <FileText className="size-5" strokeWidth={2} />
                  </IconTile>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[15px] font-semibold leading-tight text-[var(--label)]" title={f.name}>
                      {f.name}
                    </span>
                    <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">
                      {f.pageCount ?? '–'} pages · {formatRupees(f.pricePaise ?? 0)}
                      {paymentConfirmed
                        ? payment?.method === 'upi' ? ' paid by UPI' : ' paid at counter'
                        : ''}
                    </span>
                  </span>
                </div>
              </div>
            ))}

            {/* No files (edge case) — still show the total so the card is never empty */}
            {track.files.length === 0 && !track.shop && (
              <div className="px-4 py-3.5 text-[13px] text-[var(--label-2)]">
                Order total {totalRupees}
              </div>
            )}
          </AppCard>
        </section>

        {/* ── Call shop CTA + cancel ── */}
        {shopPhone && !cancelled && (
          <div>
            <a
              href={`tel:${shopPhone}`}
              className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] text-[16px] font-bold text-white shadow-[0_8px_24px_-8px_rgb(22_101_224_/_0.5)] transition-all hover:bg-[var(--accent-hover)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              <Phone className="size-5" strokeWidth={2} aria-hidden="true" />
              Call shop
            </a>
            <p className="mt-3 text-center text-[12px] text-[var(--label-2)]">
              {canCancelOrder
                ? 'Need to back out? You can cancel below — free before printing starts.'
                : 'Cancel is only available before printing starts.'}
            </p>
          </div>
        )}

        {/* ── Cancel order (only before printing starts) ── */}
        {canCancelOrder && (
          <AppCard className="p-4">
            {showCancel ? (
              <div className="space-y-3">
                <label htmlFor="cancel-reason" className="block text-[13px] font-medium text-[var(--label-2)]">
                  Reason for cancelling
                </label>
                <select
                  id="cancel-reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="h-11 w-full rounded-[14px] border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[15px] text-[var(--label)]"
                >
                  {CANCEL_REASONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <p className="text-[12px] leading-relaxed text-[var(--label-2)]">
                  Cancelling is free before printing starts. If you already paid, the shop refunds you
                  directly to your UPI account — see our{' '}
                  <a href="/refund-policy" className="underline hover:text-[var(--label)]">refund policy</a>.
                </p>
                <div className="flex gap-2">
                  <SecondaryButton onClick={onCancel} loading={cancelling} className="flex-1">
                    {cancelling ? (
                      <>
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        Cancelling…
                      </>
                    ) : (
                      <>
                        <XCircle className="size-4 text-[#C0392B]" aria-hidden="true" />
                        Confirm cancellation
                      </>
                    )}
                  </SecondaryButton>
                  <TextButton onClick={() => setShowCancel(false)} className="flex-1">
                    Keep order
                  </TextButton>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <SecondaryButton onClick={() => setShowCancel(true)} className="w-full">
                  <XCircle className="size-4 text-[#C0392B]" aria-hidden="true" />
                  Cancel order
                </SecondaryButton>
                <p className="text-center text-[12px] text-[var(--label-2)]">
                  Available only before printing starts.
                </p>
              </div>
            )}
          </AppCard>
        )}

        {/* ── Payment state ── */}
        {(payment || needsUtr) && (
          <AppCard className="p-4" aria-labelledby="payment-heading">
            <h2 id="payment-heading" className="text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
              Payment
            </h2>
            <div className="mt-3 space-y-3">
              {paymentConfirmed && (
                <p className="flex items-center gap-1.5 text-[14px] text-[#1E7F4F]">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  Payment confirmed by the shop.
                </p>
              )}

              {paymentPending && (
                <p className="text-[14px] text-[var(--label)]">
                  Reference <span className="font-semibold tabular-nums">{payment?.utr}</span> submitted —
                  waiting for the shop to confirm your payment.
                </p>
              )}

              {paymentCounter && (
                <p className="text-[14px] text-[var(--label)]">
                  You will pay at the counter when you collect.
                </p>
              )}

              {paymentRejected && (
                <div className="text-[14px]">
                  <p className="font-medium text-[#C0392B]">
                    Payment rejected: {payment?.rejectReason ?? 'check with the shop'}.
                  </p>
                  <p className="mt-1 text-[var(--label-2)]">
                    Enter the correct UTR below, or pay at the counter instead.
                  </p>
                </div>
              )}

              {needsUtr && (
                <div className="space-y-3">
                  {/* Scannable UPI QR — the universal payment path. On
                      desktop (where `upi://` deep links can't open) this
                      IS the payment surface; on phones it's the fallback
                      when the intent handler is missing. */}
                  {track.upiIntentUrl && (
                    <div ref={upiQrRef}>
                      <UpiQrCard
                        payload={track.upiIntentUrl}
                        amountLabel={totalRupees}
                        payeeName={shopName}
                        compact
                        highlighted={upiQrHint}
                      />
                      {upiQrHint && (
                        <p
                          role="status"
                          className="mt-2 flex items-start gap-2 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] leading-snug text-amber-800"
                        >
                          <ScanLine className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <span>
                            <b>UPI apps open on phones.</b> This screen can't
                            launch a UPI app — scan the QR above with your
                            phone to pay {totalRupees}, then enter the
                            12-digit transaction ID below.
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                  {track.upiIntentUrl && (
                    <button
                      type="button"
                      onClick={openUpiApp}
                      className="flex h-[48px] w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] text-[15px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      {isMobileDevice === false ? (
                        <ScanLine className="size-4" aria-hidden="true" />
                      ) : (
                        <Smartphone className="size-4" aria-hidden="true" />
                      )}
                      {isMobileDevice === false
                        ? `Scan QR to pay · ${totalRupees}`
                        : 'Open UPI app to pay'}
                    </button>
                  )}
                  <UTRInput
                    value={utrValue}
                    onChange={setUtrValue}
                    onSubmit={onSubmitUtr}
                    error={utrError ?? undefined}
                  />
                  <div className="flex items-center gap-2">
                    <PrimaryButton
                      onClick={onSubmitUtr}
                      disabled={utrValue.replace(/\D/g, '').length !== 12}
                      loading={submittingUtr}
                      className="flex-1"
                    >
                      Submit payment reference
                    </PrimaryButton>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <TextButton
                      onClick={onCounterPay}
                      loading={counterPaying}
                      aria-busy={counterPaying || undefined}
                      className="flex-1"
                    >
                      {counterPaying ? 'Switching…' : 'Pay at counter instead'}
                    </TextButton>
                  </div>
                </div>
              )}
            </div>
          </AppCard>
        )}

        {/* ── Per-set printing progress (kept terse — shop vocabulary) ── */}
        {track.tasks.length > 0 && (
          <section aria-labelledby="printing-progress-heading">
            <h2 id="printing-progress-heading" className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
              Printing progress
            </h2>
            <AppCard className="divide-y divide-[var(--hairline)]">
              {track.tasks.map(t => {
                const st = TASK_STATUS_LABEL[t.status] ?? { label: t.status, className: 'text-[var(--label-2)]' };
                return (
                  <div key={t.id} className="flex items-baseline justify-between gap-3 px-4 py-3 text-[14px]">
                    <span className="truncate text-[var(--label)]">
                      {t.setLabel ?? (t.colorMode === 'COLOR' || t.colorMode === 'COLOUR' ? 'Colour set' : 'B&W set')}
                      {t.sheetCount ? ` · ${t.sheetCount} sheet${t.sheetCount === 1 ? '' : 's'}` : ''}
                    </span>
                    <span className={`shrink-0 text-[13px] font-medium tabular-nums ${st.className}`}>
                      {st.label}
                    </span>
                  </div>
                );
              })}
            </AppCard>
          </section>
        )}

        {/* ── Documents — uploaded files with print config + individual prices ──
            Config + price come from the tracking API (real data, not
            assumptions). Editing is only offered while the order is still
            awaiting payment — the API rejects edits in any other status. */}
        {track.files.length > 0 && (
          <section aria-labelledby="documents-heading">
            <h2 id="documents-heading" className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
              Documents · {track.files.length}
            </h2>
            <AppCard className="p-4">
              <ul className="space-y-3">
                {track.files.map((f) => (
                  <li key={f.id} className="space-y-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-[14px] font-medium text-[var(--label)]" title={f.name}>
                        {f.name}
                      </span>
                      <span className="shrink-0 text-[14px] font-semibold text-[var(--label)] tabular-nums">
                        {formatRupees(f.pricePaise ?? 0)}
                      </span>
                    </div>
                    <p className="text-[12px] text-[var(--label-2)]">
                      {f.pageCount ?? '–'} pages · {f.copies ?? 1} {f.copies === 1 ? 'copy' : 'copies'} ·{' '}
                      {f.colorMode === 'color' ? 'Colour' : 'B&W'} · {String(f.paperSize ?? 'a4').toUpperCase()} ·{' '}
                      {f.duplex ? 'double-sided' : 'single-sided'}
                      {f.pageRange ? ` · pages ${f.pageRange}` : ''}
                    </p>
                    {editingFileId === f.id ? (
                      <div className="space-y-3 border-t border-dashed border-[var(--hairline)] pt-3">
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs text-[var(--label-2)]">
                            Copies
                            <input
                              type="number"
                              min={1}
                              max={500}
                              value={editDraft.copies}
                              onChange={(e) => setEditDraft((d) => ({ ...d, copies: Math.max(1, Number(e.target.value) || 1) }))}
                              className="mt-1 h-11 w-full rounded-[12px] border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm text-[var(--label)]"
                            />
                          </label>
                          <label className="text-xs text-[var(--label-2)]">
                            Colour
                            <select
                              value={editDraft.colorMode}
                              onChange={(e) => setEditDraft((d) => ({ ...d, colorMode: e.target.value }))}
                              className="mt-1 h-11 w-full rounded-[12px] border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm text-[var(--label)]"
                            >
                              <option value="bw">B&amp;W</option>
                              <option value="color">Colour</option>
                            </select>
                          </label>
                          <label className="text-xs text-[var(--label-2)]">
                            Paper size
                            <select
                              value={editDraft.paperSize}
                              onChange={(e) => setEditDraft((d) => ({ ...d, paperSize: e.target.value }))}
                              className="mt-1 h-11 w-full rounded-[12px] border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm text-[var(--label)]"
                            >
                              <option value="a4">A4</option>
                              <option value="a3">A3</option>
                              <option value="letter">Letter</option>
                              <option value="legal">Legal</option>
                            </select>
                          </label>
                          <label className="flex items-end gap-2 pb-1 text-xs text-[var(--label-2)]">
                            <input
                              type="checkbox"
                              checked={editDraft.duplex}
                              onChange={(e) => setEditDraft((d) => ({ ...d, duplex: e.target.checked }))}
                              className="size-5 accent-[var(--accent)]"
                            />
                            Double-sided
                          </label>
                        </div>
                        {editError && <p className="text-xs text-[#C0392B]" role="alert">{editError}</p>}
                        <div className="flex gap-2">
                          <PrimaryButton onClick={() => void saveEdit(f.id)} loading={savingEdit} className="flex-1">
                            Save changes
                          </PrimaryButton>
                          <TextButton onClick={() => setEditingFileId(null)} className="flex-1">
                            Cancel
                          </TextButton>
                        </div>
                      </div>
                    ) : canEditFiles(track.order.status) ? (
                      <div>
                        <TextButton onClick={() => startEdit(f)}>Edit print settings</TextButton>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[12px] text-[var(--label-2)]">
                {canEditFiles(track.order.status)
                  ? 'Print settings can be changed until payment — the total updates automatically.'
                  : 'Print settings can only be changed before payment.'}
              </p>
            </AppCard>
          </section>
        )}

        {/* ── Detailed order activity (Feature 7 — chronological events) ──
            The high-level Status timeline above shows the lifecycle; this
            section shows every recorded event (payment submitted,
            confirmed, queued, printing, ready, collected, cancelled) with
            exact timestamps so the customer can see the full audit trail.
            Data comes from GET /api/v1/o/[token]/timeline — the tracking
            token IS the credential (same security model as this page). */}
        <section aria-labelledby="activity-heading">
          <h2 id="activity-heading" className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
            Order activity
          </h2>
          <AppCard className="p-4">
            <OrderTimeline token={token} />
          </AppCard>
        </section>

        {/* ── Price breakdown ── */}
        <PriceBreakdown
          totalPaise={track.order.totalPaise}
          lines={priceLines}
          trailing={<StatusPill status={pillVariant} label={pillLabel} />}
        />

        {/* ── Shop actions: directions / share / map ── */}
        {track.shop && (
          <AppCard className="grid grid-cols-2 gap-2 p-3">
            <button
              type="button"
              onClick={onDirections}
              className="flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface)] text-[13px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <MapPin className="size-4 text-[var(--accent)]" aria-hidden="true" />
              Directions
            </button>
            <button
              type="button"
              onClick={onShare}
              className="flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface)] text-[13px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <Share2 className="size-4 text-[var(--accent)]" aria-hidden="true" />
              Share order link
            </button>
            {shopLat != null && shopLng != null && (
              <a
                href={openStreetMapUrl(shopLat, shopLng)}
                target="_blank"
                rel="noopener noreferrer"
                className="col-span-2 flex h-11 items-center justify-center gap-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--surface)] text-[13px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <MapPin className="size-4 text-[var(--accent)]" aria-hidden="true" />
                View shop on map
              </a>
            )}
          </AppCard>
        )}

        {/* ── Reopen QR — scan from another device to reopen this order ── */}
        {qrDataUrl && (
          <AppCard className="flex flex-col items-center px-4 py-5">
            <p className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--label-2)]">
              <QrCode className="size-3.5" aria-hidden="true" />
              Scan to reopen this order on another device
            </p>
            { }
            <img
              src={qrDataUrl}
              alt={`QR code linking to order ${orderNumber}`}
              className="mt-3 size-28 rounded-[12px] border border-[var(--hairline)] bg-white p-1.5"
              width={112}
              height={112}
            />
          </AppCard>
        )}

        {/* ── Footer links ── */}
        <nav className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-2 text-[12px] text-[var(--label-2)] lg:col-span-2">
          <a href="/orders" className="underline hover:text-[var(--label)]">My orders</a>
          <span aria-hidden="true">·</span>
          <a href="/help" className="underline hover:text-[var(--label)]">Help</a>
          <span aria-hidden="true">·</span>
          <a href="/privacy" className="underline hover:text-[var(--label)]">Privacy</a>
        </nav>
      </div>

      <Toast
        variant={toast.variant}
        message={toast.message}
        onDismiss={() => setToast({ variant: 'info', message: '' })}
      />
    </AppScreen>
  );
}
