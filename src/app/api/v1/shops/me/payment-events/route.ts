import { withAuth } from '@/lib/api/with-auth';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { db } from '@/lib/db';
import { repos } from '@/lib/repositories';

/**
 * GET /api/v1/shops/me/payment-events — Feature 9: Payment Event Audit Trail.
 *
 * Returns the chronological PaymentEvent records for the authenticated
 * shopkeeper's shop, joined through PaymentAttempt (tenant isolation via
 * `attempt.shopId = shop.id`).
 *
 * Query params:
 *   ?limit=   (1-100, default 25)
 *   ?offset=  (default 0)
 *   ?eventType= (substring filter, e.g. "refund" or "webhook")
 *   ?provider=  (exact match, e.g. "phonepe")
 *   ?q=         (search on merchantOrderId, providerTransactionId, eventType)
 *
 * Security:
 *   - The shopId is derived from the JWT principal (owner/staff role required).
 *     A client can NEVER supply a shopId — the filter is server-side only.
 *   - Only safe fields are returned. Raw webhook payloads, secrets, auth
 *     headers, and PSP event IDs are NEVER exposed. The PaymentEvent model
 *     does not store raw payloads (by design), so there is nothing to redact.
 *   - Amounts come from the joined PaymentAttempt (integer paise).
 *
 * Dedup: PaymentEvent has @@unique([provider, eventId]) — duplicate webhook
 * deliveries produce a single record (idempotent persistence).
 */
export const GET = withAuth(
  async (req, _ctx, principal) => {
    try {
      const shop = await repos.shops.getByOwner(principal.userId);
      const q = req.nextUrl.searchParams;
      const limit = Math.min(Math.max(Number(q.get('limit') ?? '25'), 1), 100);
      const offset = Math.max(Number(q.get('offset') ?? '0'), 0);
      const eventType = q.get('eventType')?.trim() || undefined;
      const provider = q.get('provider')?.trim() || undefined;
      const search = q.get('q')?.trim() || undefined;

      const where = {
        attempt: { shopId: shop.id },
        ...(eventType ? { eventType: { contains: eventType } } : {}),
        ...(provider ? { provider } : {}),
        ...(search ? {
          OR: [
            { merchantOrderId: { contains: search } },
            { providerTransactionId: { contains: search } },
            { eventType: { contains: search } },
          ],
        } : {}),
      };

      const [events, total] = await Promise.all([
        db.paymentEvent.findMany({
          where,
          orderBy: { receivedAt: 'desc' },
          take: limit,
          skip: offset,
          include: {
            attempt: {
              select: {
                amountPaise: true,
                currency: true,
                status: true,
                order: { select: { orderNumber: true, id: true } },
              },
            },
          },
        }),
        db.paymentEvent.count({ where }),
      ]);

      // Map to a safe DTO — never expose raw payloads or internal IDs beyond
      // what the audit view needs.
      const safe = events.map((e) => ({
        id: e.id,
        eventType: e.eventType,
        provider: e.provider,
        merchantOrderId: e.merchantOrderId,
        providerTransactionId: e.providerTransactionId,
        processingStatus: e.processingStatus,
        signatureValid: e.signatureValid,
        receivedAt: e.receivedAt,
        processedAt: e.processedAt,
        errorMessage: e.errorMessage,
        amountPaise: e.attempt?.amountPaise ?? null,
        currency: e.attempt?.currency ?? null,
        attemptStatus: e.attempt?.status ?? null,
        orderNumber: e.attempt?.order?.orderNumber ?? null,
      }));

      return ok(safe, { pagination: { limit, offset, total } });
    } catch (cause) {
      return fail(toAppError(cause));
    }
  },
  ['owner', 'staff'],
);
