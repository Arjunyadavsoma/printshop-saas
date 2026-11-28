import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withRateLimit } from '@/lib/api/with-auth';
import { ValidationError, NotFoundError } from '@platform/core/errors';

/**
 * POST /api/v1/o/lookup — resolve a human order number to its secure
 * tracking token. Defect-11 fix (Feature 6).
 *
 * WHY phone verification is mandatory: order numbers are 4-digit
 * (4000–9999, ~6 000 possible values) and are printed on every receipt.
 * Without a second factor, anyone could enumerate other customers' orders
 * in minutes. The customer's own 10-digit mobile number (captured at
 * checkout on the order row) is the verification: (orderNumber, phone)
 * together have enough entropy to be safe to expose publicly, and the
 * phone is something only the real customer knows.
 *
 * Response shape deliberately mirrors a NOT_FOUND for BOTH "no such
 * order" and "phone does not match" — an attacker cannot distinguish a
 * wrong order number from a wrong phone. The tracking token itself is
 * 128-bit and remains the real credential; this endpoint only hands the
 * customer back their OWN token.
 *
 * Rate limit 20/min per IP: enough for a customer retrying a typo, far
 * below what a phone-number brute-force needs (10^10 combos).
 */
const BodySchema = z.object({
  orderNumber: z.string().regex(/^\d{3,6}$/, 'Enter your order number (e.g. 4123)'),
  phone: z.string().regex(/^\d{10}$/, 'Enter the 10-digit mobile number you used for the order'),
});

export const POST = withRateLimit('order-lookup', 20, 60, async (req: NextRequest) => {
  try {
    const body = BodySchema.parse(await req.json());
    const db = getContainer().db;
    const order = await db.findOne<{ id: string; customerToken: string; customerPhone: string | null }>(
      'order',
      { orderNumber: body.orderNumber },
    );
    // Same generic 404 for both miss reasons (see header comment).
    if (!order || !order.customerToken || !order.customerPhone || order.customerPhone !== body.phone) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'No order found for that order number and phone combination. Check your receipt and try again.' } },
        { status: 404 },
      );
    }
    return ok({ token: order.customerToken });
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
