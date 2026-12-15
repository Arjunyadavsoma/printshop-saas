'use client';

/**
 * Feature 9: Payment Event Audit Trail — shopkeeper-facing audit view.
 *
 * Fetches from GET /api/v1/shops/me/payment-events (tenant-scoped via the
 * JWT principal — the server derives shopId; the client never supplies it).
 *
 * Shows: event type, provider, related order number, amount (paise → INR),
 * timestamp, processing status, signature validity, and error messages.
 *
 * Supports: search (q), event-type filter, provider filter, pagination.
 * Handles: loading, empty, and error states.
 *
 * Security: only safe fields are displayed. Raw webhook payloads, secrets,
 * and auth headers are never returned by the API (by design — the
 * PaymentEvent model does not store them).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatINRFromPaise } from '@platform/utils';
import {
  Group,
  TintedButton,
  TextButton,
  EmptyState,
  SegmentedControl,
} from '@/components/clear';
import { useApiClient } from '@/components/portal/use-api-client';
import { Search, ChevronLeft, ChevronRight, ShieldCheck, ShieldAlert, Loader2, Receipt } from 'lucide-react';

interface PaymentEventRow {
  id: string;
  eventType: string;
  provider: string;
  merchantOrderId: string | null;
  providerTransactionId: string | null;
  processingStatus: string; // received|processed|skipped|failed
  signatureValid: boolean;
  receivedAt: string;
  processedAt: string | null;
  errorMessage: string | null;
  amountPaise: number | null;
  currency: string | null;
  attemptStatus: string | null;
  orderNumber: string | null;
}

const STATUS_STYLES: Record<string, string> = {
  received: 'text-[var(--label-2)]',
  processed: 'text-[var(--success-text)]',
  skipped: 'text-[var(--label-3)]',
  failed: 'text-[var(--danger-text)]',
};

const PAGE_SIZE = 25;

export function PaymentEventAudit() {
  const api = useApiClient();
  const [events, setEvents] = useState<PaymentEventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  // The debounced search value actually sent to the server. `load` reads
  // this ref so its identity does not change on every keystroke — the
  // primary effect below fires once per token/filter/page change, and the
  // 300ms debounce effect is the ONLY trigger for search changes. Without
  // this, each keystroke fired two requests (immediate + debounced).
  const searchRef = useRef('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (searchRef.current) params.set('q', searchRef.current);
      if (eventTypeFilter) params.set('eventType', eventTypeFilter);
      if (providerFilter) params.set('provider', providerFilter);
      const res = await api.request<{ data?: PaymentEventRow[]; meta?: { pagination?: { total: number } } }>(
        'GET',
        `/api/v1/shops/me/payment-events?${params}`,
      );
      if (res.status === 200 && res.data?.data) {
        setEvents(res.data.data);
        setTotal(res.data.meta?.pagination?.total ?? res.data.data.length);
      } else if (res.status === 401) {
        setError('Session expired. Please log in again.');
      } else {
        setError('Could not load payment events.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [api, offset, eventTypeFilter, providerFilter]);

  useEffect(() => {
    if (!api.token) return;
    void load();
  }, [api.token, load]);

  // Debounce search (300ms) — the only trigger for search changes.
  useEffect(() => {
    const t = setTimeout(() => {
      searchRef.current = search;
      if (offset !== 0) setOffset(0); // primary effect refetches via offset
      else void load();
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const hasNext = offset + PAGE_SIZE < total;
  const hasPrev = offset > 0;

  function formatTime(iso: string): string {
    try {
      return new Date(iso).toLocaleString('en-IN', {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
      });
    } catch { return iso; }
  }

  return (
    <Group title="Payment event audit">
      <p className="text-sm text-[var(--label-2)] mb-3">
        Every payment webhook, status check, and refund event recorded for your shop.
        Duplicate deliveries are deduplicated by provider + event ID.
      </p>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--label-3)]" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order ID, transaction ID, or event type..."
            className="w-full rounded-[var(--radius-default)] border border-[var(--hairline)] bg-[var(--surface)] py-2 pl-9 pr-3 text-sm text-[var(--label)] placeholder:text-[var(--label-3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            aria-label="Search payment events"
          />
        </div>
        <select
          value={eventTypeFilter}
          onChange={(e) => { setEventTypeFilter(e.target.value); setOffset(0); }}
          className="rounded-[var(--radius-default)] border border-[var(--hairline)] bg-[var(--surface)] py-2 px-3 text-sm text-[var(--label)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          aria-label="Filter by event type"
        >
          <option value="">All event types</option>
          <option value="webhook">Webhook</option>
          <option value="status_check">Status check</option>
          <option value="reconciliation">Reconciliation</option>
          <option value="refund">Refund</option>
        </select>
        <select
          value={providerFilter}
          onChange={(e) => { setProviderFilter(e.target.value); setOffset(0); }}
          className="rounded-[var(--radius-default)] border border-[var(--hairline)] bg-[var(--surface)] py-2 px-3 text-sm text-[var(--label)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          aria-label="Filter by provider"
        >
          <option value="">All providers</option>
          <option value="phonepe">PhonePe</option>
          <option value="paytm">Paytm</option>
          <option value="razorpay">Razorpay</option>
          <option value="upi">UPI</option>
        </select>
      </div>

      {/* State: loading */}
      {loading ? (
        <div className="flex items-center justify-center py-8 text-[var(--label-2)]">
          <Loader2 className="size-4 animate-spin mr-2" aria-hidden="true" /> Loading events...
        </div>
      ) : error ? (
        <div className="py-6 text-center">
          <p className="text-sm text-[var(--danger-text)] mb-3">{error}</p>
          <TintedButton onClick={() => void load()}>Try again</TintedButton>
        </div>
      ) : events.length === 0 ? (
        <EmptyState
          icon={<Receipt className="size-5" aria-hidden="true" />}
          title="No payment events"
          description="Payment webhook, status check, and refund events will appear here once they occur."
        />
      ) : (
        <>
          {/* Event list */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm" aria-label="Payment event audit">
              <thead>
                <tr className="border-b border-[var(--hairline)] text-left text-[12px] text-[var(--label-3)]">
                  <th className="py-2 pr-3 font-medium">Event</th>
                  <th className="py-2 pr-3 font-medium">Provider</th>
                  <th className="py-2 pr-3 font-medium">Order</th>
                  <th className="py-2 pr-3 font-medium text-right">Amount</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Sig</th>
                  <th className="py-2 pr-3 font-medium">Time</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} className="border-b border-[var(--hairline)]">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[var(--label)]">{e.eventType}</div>
                      {e.errorMessage && (
                        <div className="text-[11px] text-[var(--danger-text)] mt-0.5">{e.errorMessage}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-[var(--label-2)]">{e.provider}</td>
                    <td className="py-2.5 pr-3 text-[var(--label-2)]">
                      {e.orderNumber ?? e.merchantOrderId ?? '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-[var(--label-2)]">
                      {e.amountPaise != null ? formatINRFromPaise(e.amountPaise) : '—'}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`font-medium ${STATUS_STYLES[e.processingStatus] ?? 'text-[var(--label-2)]'}`}>
                        {e.processingStatus}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {e.signatureValid ? (
                        <ShieldCheck className="size-4 text-[var(--success-text)]" aria-label="Signature valid" />
                      ) : (
                        <ShieldAlert className="size-4 text-[var(--danger-text)]" aria-label="Signature invalid" />
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-[12px] text-[var(--label-2)]">{formatTime(e.receivedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between mt-4">
            <span className="text-[12px] text-[var(--label-3)]">
              {total} event{total === 1 ? '' : 's'} · showing {offset + 1}-{Math.min(offset + PAGE_SIZE, total)}
            </span>
            <div className="flex gap-2">
              <TextButton onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} disabled={!hasPrev}>
                <ChevronLeft className="size-4" aria-hidden="true" /> Prev
              </TextButton>
              <TextButton onClick={() => setOffset(offset + PAGE_SIZE)} disabled={!hasNext}>
                Next <ChevronRight className="size-4" aria-hidden="true" />
              </TextButton>
            </div>
          </div>
        </>
      )}
    </Group>
  );
}
