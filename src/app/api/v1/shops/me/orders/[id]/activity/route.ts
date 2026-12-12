import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { NotFoundError } from '@platform/core/errors';
import { formatINRFromPaise } from '@platform/utils';

/**
 * GET /api/v1/shops/me/orders/:id/activity
 *
 * Returns the chronological activity timeline for an order, MERGED from the
 * two append-only records the platform keeps:
 *
 *   1. AuditLog (shopkeeper/system actions): order.create, order.checkout,
 *      order.start_print, order.print, order.ready, order.complete,
 *      order.cancel, order.update_notes, queue.claim/release/lease_expired…
 *   2. OrderEvents (the order lifecycle): draft_created, reorder_placed,
 *      payment_submitted, payment_confirmed, payment_rejected, queued,
 *      cancelled, refund_initiated — including CUSTOMER-side actions the
 *      audit log never sees, and refunds (the refund service records
 *      events, not audit rows).
 *
 * The two sources are complementary for current flows (payment
 * confirm/reject and refunds write events; counter actions write audit
 * rows), so a plain merge gives the complete picture. Every entry carries
 * `source` so the UI can badge provenance, and refund entries carry a
 * human `detail` line (amount + provider) built from the event payload.
 *
 * Sorted oldest-first so the timeline renders top→bottom.
 */
export const GET = withAuth<{ id: string }>(async (_req, ctx, principal) => {
  const { id } = await ctx.params;
  const shop = await repos.shops.getByOwner(principal.userId);
  const order = await repos.orders.findByIdAndShop(id, shop.id);
  if (!order) throw new NotFoundError('Order not found');

  const [auditEntries, orderEvents] = await Promise.all([
    repos.audit.findByEntity(shop.id, order.id, 100).catch(() => []),
    repos.orderEvents.forOrder(order.id).catch(() => []),
  ]);

  type Entry = {
    id: string;
    action: string;
    source: 'audit' | 'event';
    actorType: string | null;
    detail: string | null;
    createdAt: Date | string;
  };

  const merged: Entry[] = [
    ...auditEntries.map((e) => ({
      id: e.id,
      action: e.action,
      source: 'audit' as const,
      actorType: null,
      detail: null,
      createdAt: e.createdAt,
    })),
    ...orderEvents.map((e) => {
      let detail: string | null = null;
      if (e.type === 'refund_initiated') {
        // data is JSON (string from the adapter or already-parsed object).
        try {
          const parsed = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
          const amountPaise = typeof parsed?.amountPaise === 'number' ? parsed.amountPaise : null;
          const provider = typeof parsed?.provider === 'string' ? parsed.provider : null;
          if (amountPaise !== null) {
            detail = `${formatINRFromPaise(amountPaise)} via ${provider ?? 'manual'}`;
          }
        } catch {
          detail = null;
        }
      }
      return {
        id: e.id,
        action: e.type,
        source: 'event' as const,
        actorType: e.actorType ?? null,
        detail,
        createdAt: e.createdAt,
      };
    }),
  ];

  // Oldest first (timeline reads top→bottom).
  merged.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );

  return ok({
    orderId: order.id,
    entries: merged.map((e) => ({
      id: e.id,
      action: e.action,
      source: e.source,
      actorType: e.actorType,
      detail: e.detail,
      createdAt: e.createdAt,
    })),
  });
}, ['owner', 'staff']);
