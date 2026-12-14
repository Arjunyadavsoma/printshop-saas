/**
 * Printelyx Business link parser (shopkeeper app) — turns printelyxbiz://
 * deep links and web-dashboard URLs into navigation targets.
 *
 * The notification payloads and deep links this app receives point at the
 * two shapes the backend actually emits for owners:
 *   - app deep links:   printelyxbiz://order/<orderId>
 *   - web dashboard:    https://printelyx.cc.cd/shop/orders/<orderId>
 *
 * Order ids are the backend's cuid/uuid ids (not the customer-facing
 * tokens — those belong to the consumer app's /o/<token> grammar).
 */

/** Order ids: cuid2 / uuid — alphanumeric (uuid with hyphens). */
const ORDER_ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

export type ParsedPrintelyxBizLink = { type: 'order'; orderId: string } | null;

/** Parse an owner-facing link. Null when it targets nothing this app opens. */
export function parsePrintelyxBizLink(payload: string): ParsedPrintelyxBizLink {
  const raw = payload.trim();
  if (!raw) return null;

  if (raw.toLowerCase().startsWith('printelyxbiz://')) {
    const segments = raw.slice('printelyxbiz://'.length).split('?')[0].split('/').filter(Boolean);
    if (segments.length === 2 && segments[0].toLowerCase() === 'order') {
      return ORDER_ID_RE.test(segments[1]) ? { type: 'order', orderId: segments[1] } : null;
    }
    return null;
  }

  try {
    const url = new URL(raw);
    const match = url.pathname.match(/^\/shop\/orders\/([a-zA-Z0-9-]+)\/?$/);
    if (match && ORDER_ID_RE.test(match[1])) {
      return { type: 'order', orderId: match[1] };
    }
    return null;
  } catch {
    // Bare id — a notification payload that carries just the order id.
    return ORDER_ID_RE.test(raw) ? { type: 'order', orderId: raw } : null;
  }
}

/**
 * Minimal navigation surface (the app-wide loosened navigate convention —
 * see DashboardScreen's Nav type) so this module never imports the
 * RootNavigator (that would create a navigation → links → navigation cycle).
 */
export interface LinkNavigator {
  navigate: (screen: string, params?: object) => void;
}

/**
 * Open an owner-facing link: parse and navigate to OrderDetail.
 * Returns true when the link routed somewhere.
 */
export function openPrintelyxBizLink(url: string, nav: LinkNavigator | null): boolean {
  if (!nav) return false;
  const parsed = parsePrintelyxBizLink(url);
  if (!parsed) return false;
  nav.navigate('OrderDetail', { orderId: parsed.orderId });
  return true;
}
