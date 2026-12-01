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

/** Allowed transitions to keep the state machine honest. */
export const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  awaiting_payment: ['paid', 'cancelled'],
  paid: ['printing', 'cancelled', 'refunded'],
  printing: ['ready', 'cancelled'],
  ready: ['collected', 'cancelled'],
  collected: [],
  cancelled: [],
  refunded: [],
};

/** @returns true if moving from→to is a legal transition. */
export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  const allowed = ALLOWED_ORDER_TRANSITIONS[from];
  // Guard (Phase 16 / P2): `from` may be a live status this map does not yet
  // list (e.g. 'payment_submitted', 'queued'). Unknown origins are simply
  // not transitionable — callers already throw a clean ValidationError on
  // `false`; previously this crashed with a 500 (`allowed.includes` on
  // undefined).
  return allowed !== undefined && allowed.includes(to);
}
