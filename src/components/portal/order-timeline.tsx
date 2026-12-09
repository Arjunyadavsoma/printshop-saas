'use client';

/**
 * Feature 7: Customer Order Timeline — shows the chronological OrderEvent
 * records for a customer's order on the tracking page.
 *
 * Fetches from GET /api/v1/o/[token]/timeline (the 128-bit tracking token
 * is the credential — same security model as the tracking page itself).
 */

import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Printer, Package, RotateCcw, XCircle, AlertCircle } from 'lucide-react';
import { ProgressRing } from '@/components/interactions/progress-ring';

interface TimelineEvent {
  id: string;
  orderId: string;
  type: string;
  actorType: string;
  actorId: string | null;
  data: Record<string, unknown> | null;
  createdAt: string;
}

const EVENT_CONFIG: Record<string, { label: string; icon: typeof Clock; color: string; ring: 'complete' | 'current' | 'error' }> = {
  order_placed: { label: 'Order placed', icon: Clock, color: 'var(--shop-ink-2)', ring: 'current' },
  payment_submitted: { label: 'Payment submitted', icon: Clock, color: 'var(--shop-warning)', ring: 'current' },
  payment_confirmed: { label: 'Payment confirmed', icon: CheckCircle2, color: 'var(--shop-success)', ring: 'complete' },
  payment_rejected: { label: 'Payment rejected', icon: XCircle, color: 'var(--shop-danger)', ring: 'error' },
  queued: { label: 'Queued for printing', icon: Printer, color: 'var(--shop-accent)', ring: 'current' },
  printing: { label: 'Printing', icon: Printer, color: 'var(--shop-accent)', ring: 'current' },
  ready: { label: 'Ready for pickup', icon: Package, color: 'var(--shop-success)', ring: 'complete' },
  collected: { label: 'Collected', icon: CheckCircle2, color: 'var(--shop-success)', ring: 'complete' },
  cancelled: { label: 'Cancelled', icon: XCircle, color: 'var(--shop-danger)', ring: 'error' },
  // One-tap reorder (research item #3): appended to the SOURCE order when
  // the customer re-orders it — the fresh order gets its own order_placed.
  reorder_placed: { label: 'Reordered', icon: RotateCcw, color: 'var(--shop-accent)', ring: 'current' },
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });
  } catch { return iso; }
}

export function OrderTimeline({ token }: { token: string }) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fetchTimeline = async () => {
      try {
        const res = await fetch(`/api/v1/o/${token}/timeline`);
        if (res.status === 200) {
          const json = await res.json();
          if (!cancelled && json.data) setEvents(json.data);
        } else if (res.status === 404) {
          if (!cancelled) setError('Order not found.');
        } else {
          if (!cancelled) setError('Could not load timeline.');
        }
      } catch {
        if (!cancelled) setError('Could not load timeline.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchTimeline();
    return () => { cancelled = true; };
  }, [token]);

  if (loading) {
    return <div className="py-4 text-[14px] text-[var(--label-2)]">Loading timeline…</div>;
  }
  if (error) {
    return <div className="py-4 text-[14px] text-[var(--label-2)]">{error}</div>;
  }
  if (events.length === 0) {
    return <div className="py-4 text-[14px] text-[var(--label-2)]">No activity yet.</div>;
  }

  return (
    <div className="flex flex-col gap-0" aria-label="Order timeline">
      {events.map((evt, i) => {
        const config = EVENT_CONFIG[evt.type] ?? { label: evt.type, icon: AlertCircle, color: 'var(--label-3)', ring: 'current' as const };
        const Icon = config.icon;
        return (
          <div key={evt.id} className="flex items-start gap-3 py-2.5">
            <div className="relative flex flex-col items-center">
              {/* Progress-ring step marker (MicroKit "progress ring check"
                  adapted): the arc draws in over 480ms for completed steps —
                  pure emphasis of REAL backend events, never a fabricated
                  progress state. Reduced motion: instant (CSS variant). */}
              <ProgressRing progress={config.ring === 'complete' ? 1 : 0.25} state={config.ring} size={28} stroke={2.5}>
                <Icon className="size-4" style={{ color: config.color }} aria-hidden="true" />
              </ProgressRing>
              {i < events.length - 1 && (
                <div className="absolute top-7 h-[calc(100%-14px)] w-px" style={{ backgroundColor: 'var(--hairline)' }} />
              )}
            </div>
            <div className="flex flex-col gap-0.5 pb-1">
              <span className="text-[14px] font-medium text-[var(--label)]">{config.label}</span>
              <span className="text-[12px] text-[var(--label-2)]">{formatTime(evt.createdAt)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
