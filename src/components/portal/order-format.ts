/**
 * Shared display helpers for order rows across the shopkeeper portal.
 *
 * These were previously copy-pasted into /shop/dashboard, /shop/orders,
 * /shop/orders/[id], /shop/print-jobs and /shop/payments (four copies of
 * timeAgoShort, three of the status pill + label mappings). Identical
 * helpers drifting apart is how "Queued" ends up meaning three things —
 * one module keeps every order row in the portal consistent.
 */
import type { OrderStatus } from '@platform/core/domain';

/**
 * Compact relative time: "just now", "5m ago", "3h ago", "2d ago".
 * Null-safe (renders "—") so nullable timestamps (e.g. job resolvedAt)
 * can use the same helper.
 */
export function timeAgoShort(iso: string | null): string {
  if (!iso) return '—';
  try {
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  } catch {
    return '';
  }
}

/** Visual tone for the Clear StatusPill, per order status. */
export function orderPillStatus(
  s: OrderStatus,
): 'pending' | 'printing' | 'ready' | 'collected' | 'error' {
  switch (s) {
    case 'awaiting_payment':
    case 'payment_submitted':
    case 'draft':
      return 'pending';
    // Phase 10 fix (issue: red status for paid orders): a PAID order is
    // money-received and queued for print — the sky "in flight" accent
    // pill, NEVER the red error pill. The missing case previously fell
    // through to default: 'error'.
    case 'paid':
    case 'queued':
    case 'printing':
    case 'partially_printed':
      return 'printing';
    case 'ready':
    case 'paid_on_pickup':
      return 'ready';
    case 'collected':
      return 'collected';
    case 'cancelled':
    case 'failed':
    case 'expired':
    case 'refunded':
      return 'error';
    default: {
      // Unknown-but-in-flight production states the pipeline can emit
      // read as "in flight", never as the red error pill — red is
      // reserved for money-back outcomes.
      const str = String(s);
      if (/fail|cancel|refund|reject/i.test(str)) return 'error';
      if (/collected|complete|done/i.test(str)) return 'collected';
      if (/ready/i.test(str)) return 'ready';
      return 'printing';
    }
  }
}

/** Human label for an order status, used on every order row/pill. */
export function orderStatusLabel(s: OrderStatus): string {
  switch (s) {
    case 'awaiting_payment':
      return 'To confirm';
    case 'payment_submitted':
      return 'To confirm';
    case 'draft':
      return 'Draft';
    case 'paid':
    case 'queued':
      return 'Queued';
    case 'printing':
      return 'Printing';
    case 'partially_printed':
      return 'Partially printed';
    case 'ready':
      return 'Ready';
    case 'paid_on_pickup':
      return 'Pay on pickup';
    case 'collected':
      return 'Collected';
    case 'cancelled':
      return 'Cancelled';
    case 'failed':
      return 'Failed';
    case 'expired':
      return 'Expired';
    case 'refunded':
      return 'Refunded';
    default: {
      // Never leak the raw snake_case enum into the UI — humanize it
      // ("partially_printed" → "Partially printed").
      const words = String(s).replace(/_/g, ' ');
      return words.charAt(0).toUpperCase() + words.slice(1);
    }
  }
}
