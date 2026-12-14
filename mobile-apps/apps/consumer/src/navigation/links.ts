/**
 * Printelyx link parser (consumer app) — ONE place that turns QR payloads,
 * printelyx:// deep links and manual-entry strings into a navigation target.
 *
 * Mirrors the backend's canonical matchers in src/lib/scan-tokens.ts so the
 * paper QR codes at real shops, receipt codes and deep links all route the
 * SAME way here as on the web /scan page:
 *
 *   Shop QRs encode the shop page:   https://printelyx.cc.cd/s/<slug>
 *                                    (legacy /shops/<slug> posters keep working)
 *   Order QRs encode tracking:       https://printelyx.cc.cd/o/<token>
 *   Tracking page query form:        https://printelyx.cc.cd/track?token=<token>
 *   App deep links:                  printelyx://shop/<slug>
 *                                    printelyx://order/<token>
 *   Manual entry: a URL, or the bare slug / token printed on the receipt
 *
 * Token shapes are the ones the backend actually issues (see scan-tokens.ts):
 * 4–8 chars from the short-token alphabet, a 6-char UUID prefix, or 16–64
 * hex chars. Case rules: inside a URL (/o/ or printelyx://order/) the path
 * already proved it is a token, so any case is accepted and normalised;
 * BARE input must already be uppercase to count as a token (shop slugs are
 * always lowercase, tokens always uppercase as issued).
 */

import { api } from '@printelyx/core';

/** Short-token alphabet: generateOrderToken() chars, 4–8 long. */
const SHORT_TOKEN_RE = /^[A-HJ-NP-Z2-9]{4,8}$/;
/** Short-token fallback: 6-char UUID prefix, uppercase as issued. */
const UUID_FALLBACK_RE = /^[0-9A-F]{6}$/;
/** Long hex tokens: 16–64 hex chars (walk-in 64-char + legacy 128-bit). */
const LONG_HEX_RE = /^[a-f0-9]{16,64}$/i;

/** Same slug shape the backend enforces (slugify output). */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,60}$/i;

export type ParsedPrintelyxLink =
  | { type: 'shop'; slug: string }
  | { type: 'order'; token: string }
  | null;

/** Normalise one token segment; `fromLink` = the path already proved it is
 *  an order token, so a short token in any case counts there. */
function normaliseToken(segment: string, fromLink: boolean): string | null {
  if (LONG_HEX_RE.test(segment)) return segment.toLowerCase();
  const upper = segment.toUpperCase();
  if (fromLink && (SHORT_TOKEN_RE.test(upper) || UUID_FALLBACK_RE.test(upper))) {
    return upper;
  }
  // Bare input: only an already-uppercase short token counts (see header).
  if (!fromLink && (SHORT_TOKEN_RE.test(segment) || UUID_FALLBACK_RE.test(segment))) {
    return segment;
  }
  return null;
}

function fromSlug(slug: string): ParsedPrintelyxLink {
  const match = slug.match(SLUG_PATTERN);
  return match ? { type: 'shop', slug: match[0].toLowerCase() } : null;
}

/** Parse a QR payload / deep link / manual entry into a navigation target. */
export function parsePrintelyxLink(payload: string): ParsedPrintelyxLink {
  const raw = payload.trim();
  if (!raw) return null;

  // App deep links: printelyx://shop/<slug> and printelyx://order/<token>.
  // (printelyx://pair?… is the companion pairing link — deliberately NOT a
  // consumer link; the scanner rejects it as "not a Printelyx code".)
  if (raw.toLowerCase().startsWith('printelyx://')) {
    const segments = raw.slice('printelyx://'.length).split('?')[0].split('/').filter(Boolean);
    if (segments.length === 2 && segments[0].toLowerCase() === 'shop') {
      return fromSlug(segments[1]);
    }
    if (segments.length === 2 && segments[0].toLowerCase() === 'order') {
      const token = normaliseToken(segments[1], true);
      return token ? { type: 'order', token } : null;
    }
    return null;
  }

  try {
    const url = new URL(raw);
    const shopMatch =
      url.pathname.match(/^\/s\/([a-z0-9][a-z0-9-]{1,60})\/?$/i) ??
      url.pathname.match(/^\/shops\/([a-z0-9][a-z0-9-]{1,60})\/?$/i);
    if (shopMatch) return { type: 'shop', slug: shopMatch[1].toLowerCase() };

    const orderMatch = url.pathname.match(/^\/o\/([^/]+)\/?$/);
    if (orderMatch) {
      const token = normaliseToken(orderMatch[1], true);
      return token ? { type: 'order', token } : null;
    }

    if (url.pathname === '/track') {
      const token = normaliseToken(url.searchParams.get('token') ?? '', true);
      if (token) return { type: 'order', token };
    }
    return null;
  } catch {
    // Not a URL — bare manual entry: lowercase → shop slug, uppercase short
    // token → order token (case is the disambiguator, see header).
    const token = normaliseToken(raw, false);
    if (token) return { type: 'order', token };
    return fromSlug(raw);
  }
}

/**
 * Minimal navigation surface links.ts needs — the app's loosened navigate
 * convention (see HomeScreen's Nav type) so this module never imports the
 * RootNavigator (that would create a navigation → links → navigation cycle).
 */
export interface LinkNavigator {
  navigate: (screen: string, params?: object) => void;
}

/** The /o/[token] response — the tracking lookup the web /o page uses. */
interface TrackByTokenResponse {
  order: { id: string };
}

/**
 * Resolve an order token to the orderId TrackOrderScreen polls with. The
 * token IS the credential (GET /o/<token> is the public tracking route), so
 * this works signed-out as well as signed-in.
 */
export async function resolveOrderFromToken(token: string): Promise<{ orderId: string }> {
  const data = await api.get<TrackByTokenResponse>(`/o/${token}`);
  return { orderId: data.order.id };
}

/**
 * Open a link end-to-end: parse, resolve the order id when needed, then
 * navigate. Used by the Scan screen, the printelyx:// deep-link handler and
 * the notification-tap handler, so all three route identically.
 *
 * Never throws — callers fire-and-forget; a failed lookup simply does not
 * navigate (the Scan screen shows its own inline error because it calls
 * parsePrintelyxLink/resolveOrderFromToken directly).
 *
 * Returns true when the link routed somewhere.
 */
export async function openPrintelyxLink(url: string, nav: LinkNavigator | null): Promise<boolean> {
  if (!nav) return false;
  const parsed = parsePrintelyxLink(url);
  if (!parsed) return false;
  try {
    if (parsed.type === 'shop') {
      nav.navigate('ShopDetail', { slug: parsed.slug });
      return true;
    }
    const { orderId } = await resolveOrderFromToken(parsed.token);
    nav.navigate('TrackOrder', { orderId, token: parsed.token });
    return true;
  } catch {
    return false; // offline / unknown token — no navigation, no throw
  }
}
