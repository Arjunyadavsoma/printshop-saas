import { NextRequest } from 'next/server';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withRateLimit } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { reorderOrder } from '@/lib/orders/order-flow';

/**
 * POST /api/v1/o/[token]/reorder — one-tap reorder of a FINISHED order
 * (research item #3, P1).
 *
 * The path token IS the credential (128-bit, unguessable) — same security
 * model as /cancel and /payment: `reorderOrder` resolves the source order by
 * it and returns the SAME 404 for unknown tokens, so tokens cannot be
 * enumerated. No request body.
 *
 * Success 200 `{ token, url, orderNumber, … }` — the client redirects to
 * `/o/[token]` (the new order is `awaiting_payment`, or `queued` for
 * counter-payment shops — exactly what a fresh placement would be).
 *
 * Errors (standard envelope):
 *   - 404 NOT_FOUND        — unknown token.
 *   - 400 VALIDATION_ERROR — order still in progress, or the shop is not
 *                            accepting orders right now.
 *   - 409 FILES_EXPIRED    — the source files are past the shop's retention
 *                            window (or verifiably purged from storage);
 *                            `error.details` carries `{ summary, shopSlug,
 *                            shopName }` so the client can deep-link the
 *                            shop page for "re-create with the same settings".
 *
 * Rate limit: 10/min per IP — a reorder WRITES an order, so it sits between
 * order-cancel (20/min) and the read-only track endpoint.
 */

/**
 * Optional customer link, copied verbatim from POST /api/v1/s/[slug]/orders:
 * if the request carries a valid customer JWT (role `customer`), the
 * REORDERED order is linked to that account so it appears in their history.
 * Absent/invalid token → guest reorder. The claim is verified here, never
 * trusted from the body — a forged or shopkeeper token simply produces a
 * guest order and can never attach to someone else's account.
 */
async function resolveCustomerId(req: NextRequest): Promise<string | null> {
  try {
    const header = req.headers.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return null;
    const claims = await getContainer().auth.verifyAccessToken(token);
    if (!claims || claims.role !== 'customer' || claims.shopId !== null) return null;
    const customer = await repos.customerAccounts.findById(claims.sub);
    return customer?.id ?? null;
  } catch {
    return null;
  }
}

export const POST = withRateLimit<{ token: string }>('order-reorder', 10, 60, async (req: NextRequest, ctx: { params: Promise<{ token: string }> }) => {
  try {
    const { token } = await ctx.params;
    return ok(await reorderOrder(token, await resolveCustomerId(req)));
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
