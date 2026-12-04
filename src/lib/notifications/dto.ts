import type { NotificationRow } from '@/lib/repositories/product.repository';

/**
 * Wire form of a notification row — the single serializer shared by the
 * shopkeeper session surface (`/shops/me/notifications`) and the companion
 * device surface (`/companion/notifications`) so the website and a paired
 * Windows PC render byte-identical streams.
 *
 * `kind` values currently emitted by order-flow: `new_order`,
 * `payment_submitted`, `payment_confirmed`, `order_ready`. Unknown kinds are
 * legal on the wire (forward compatibility) — clients render a generic row.
 */
export interface NotificationDto {
  id: string;
  kind: string;
  orderId: string | null;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export function serializeNotification(row: NotificationRow): NotificationDto {
  return {
    id: row.id,
    kind: row.kind,
    orderId: row.orderId,
    payload: row.payload ?? null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
  };
}
