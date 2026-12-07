import { z } from 'zod';
import {
  ORDER_STATUSES,
  PAYMENT_PROVIDERS,
  type OrderStatus,
  type PaymentProvider,
} from './enums';

/**
 * An order groups one or more customer-uploaded files into a single billable
 * unit. All money is stored in integer paise as a BIGINT-equivalent number.
 */
export interface Order {
  id: string;
  shopId: string;
  customerToken: string;
  status: OrderStatus;
  totalAmountPaise: number;
  currency: string;
  paymentProvider: PaymentProvider | null;
  paymentTxnId: string | null;
  paymentUtr: string | null;
  paidAt: Date | null;
  customerPhone: string | null;
  /** Signed-in customer account that placed this order, when there is one.
   * NULL for guest orders. Set only by `placeOrder` from a verified
   * customer JWT — never trusted from the request body. */
  customerId: string | null;
  notes: string | null;
  /** When the order was placed (null while still a draft). */
  placedAt: Date | null;
  /** Human-friendly per-shop sequential token (e.g. "A104", "B205"). */
  tokenNumber: string | null;
  // Feature 6.1 fix (K2): fields that exist in the Prisma Order model but
  // were previously missing from the domain type, causing the shopkeeper
  // order LIST to omit orderNumber/pickupCode/customerName/etc.
  /** 4-6 digit customer-facing tracking number (verified via /api/v1/o/lookup). */
  orderNumber: string | null;
  pickupCode: string | null;
  customerName: string | null;
  subtotalPaise: number;
  addonsPaise: number;
  urgent: boolean;
  readyAt: Date | null;
  collectedAt: Date | null;
  cancelledAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const OrderSchema = z.object({
  id: z.string().uuid(),
  shopId: z.string().uuid(),
  customerToken: z.string().min(4).max(12),
  status: z.enum(ORDER_STATUSES as [OrderStatus, ...OrderStatus[]]),
  totalAmountPaise: z.number().int().nonnegative(),
  currency: z.string().length(3),
  paymentProvider: z
    .enum(PAYMENT_PROVIDERS as [PaymentProvider, ...PaymentProvider[]])
    .nullable(),
  paymentTxnId: z.string().nullable(),
  paymentUtr: z.string().nullable(),
  paidAt: z.date().nullable(),
  customerPhone: z.string().max(20).nullable(),
  customerId: z.string().uuid().nullable(),
  notes: z.string().max(1000).nullable(),
  placedAt: z.date().nullable(),
  tokenNumber: z.string().max(20).nullable(),
  // Feature 6.1 fix (K2): add the missing fields so OrderSchema matches Order.
  orderNumber: z.string().nullable(),
  pickupCode: z.string().nullable(),
  customerName: z.string().max(120).nullable(),
  subtotalPaise: z.number().int().nonnegative(),
  addonsPaise: z.number().int().nonnegative(),
  urgent: z.boolean(),
  readyAt: z.date().nullable(),
  collectedAt: z.date().nullable(),
  cancelledAt: z.date().nullable(),
  expiresAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

/**
 * Allowed transitions to keep the state machine honest.
 *
 * 2026-12-07 fix (reported as "internal error when I click on any order"):
 * this map previously knew only the original 7 statuses (awaiting_payment,
 * paid, printing, ready, collected, cancelled, refunded) while the running
 * system had long since grown the full Phase-3 machine (see
 * src/lib/orders/state-machine.ts): draft, payment_submitted, queued,
 * partially_printed, paid_on_pickup, failed, expired. Orders confirmed for
 * payment land in `queued`, so `canTransitionOrder('queued', …)` read
 * `ALLOWED_ORDER_TRANSITIONS['queued']` → undefined → `.includes()` threw
 * TypeError → HTTP 500 "Internal server error" on /start, /cancel, /ready,
 * /complete, /verify-payment and /print for every queued order. This map is
 * now the UNION of the legacy map and the Phase-3 machine so no
 * previously-legal transition breaks and every real status is covered.
 */
export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  // PRINT_THEN_PAY shops go straight to the queue; UPI_THEN_PAY goes
  // through awaiting_payment first (Phase-3 machine).
  draft: ['awaiting_payment', 'queued', 'cancelled'],
  awaiting_payment: ['payment_submitted', 'paid', 'cancelled', 'expired'],
  // UTR rejected → resubmit stays/bounces within payment_submitted.
  payment_submitted: [
    'paid',
    'awaiting_payment',
    'cancelled',
    'expired',
    'payment_submitted',
  ],
  // Legacy: paid → printing (manual /start on a transiently-paid order);
  // refunded (refund flow). Phase-3: paid → queued (task builder).
  paid: ['queued', 'printing', 'cancelled', 'refunded'],
  // queued → ready is legal: with a fast agent the server may only observe
  // the terminal task state; queued → printing is the manual /start path.
  queued: ['printing', 'ready', 'cancelled'],
  printing: ['partially_printed', 'ready', 'failed', 'cancelled'],
  partially_printed: ['ready', 'failed', 'cancelled'],
  ready: ['collected', 'paid_on_pickup', 'cancelled'],
  paid_on_pickup: ['collected'],
  collected: [],
  cancelled: [],
  failed: ['queued' /* retry after operator action */],
  expired: [],
  refunded: [],
};

/** @returns true if moving from→to is a legal transition. */
export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  // Null-safe: an unknown `from` (e.g. a status added before this map is
  // updated) must answer false, never throw — a thrown TypeError here
  // surfaces as HTTP 500 "Internal server error" for the shopkeeper.
  const allowed = ALLOWED_ORDER_TRANSITIONS[from];
  return allowed != null && allowed.includes(to);
}
