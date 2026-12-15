import { z } from 'zod';

/**
 * Shared zod schemas for the Phase-G billing routes (shopkeeper checkout /
 * cancel / resume / invoices / dev-simulate + payment confirmation).
 * Mirrors plan-schemas.ts / promotions-schemas.ts: integer paise, strict
 * objects, one module so every route validates the SAME shapes.
 */

/** Providers the CHECKOUT route accepts (prepaid/simulator are
 *  platform-managed paths). */
export const CHECKOUT_PROVIDERS = ['razorpay', 'prepaid', 'simulator'] as const;
export type CheckoutProvider = (typeof CHECKOUT_PROVIDERS)[number];

/** POST /shops/me/subscription/checkout body. */
export const CheckoutSchema = z
  .object({
    /** The Phase-F PriceQuoteSnapshot id — the price of record. */
    quoteSnapshotId: z.string().uuid('quoteSnapshotId must be the snapshot id from the quote endpoint'),
    provider: z.enum(CHECKOUT_PROVIDERS),
  })
  .strict();

/** POST /shops/me/subscription/dev/simulate body (DEV ONLY). */
export const SimulateSchema = z
  .object({
    event: z.enum(['charged', 'failed', 'cancelled']),
    /** Optional dedup reference: the SAME reference re-fires the SAME
     *  event id (the webhook dedup wall then skips it) — the hook tests
     *  use for replay proofs. Defaults to a fresh timestamp. */
    reference: z.string().trim().max(128).optional(),
    /** Optional amount override — used to PROVE the amount-mismatch guard
     *  (a mismatched charged event is never applied). */
    amountPaise: z.number().int().min(0).max(1_000_000_000).optional(),
  })
  .strict();

/** Payment-confirmation body (manual confirmation of a prepaid term). */
export const ConfirmPaymentSchema = z
  .object({
    /** How the money actually arrived (audit context for the manual
     *  confirmation of a prepaid term). */
    method: z.enum(['upi', 'bank_transfer', 'cash', 'cheque', 'other']).default('other'),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export type CheckoutInput = z.infer<typeof CheckoutSchema>;
export type SimulateInput = z.infer<typeof SimulateSchema>;
export type ConfirmPaymentInput = z.infer<typeof ConfirmPaymentSchema>;
