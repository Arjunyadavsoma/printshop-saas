/**
 * QR / manual-entry token matchers for /scan.
 *
 * Two payload kinds, both printed on paper:
 *   - Shop QRs encode the shop page:  https://printelyx.cc.cd/s/<slug>
 *     (or the bare slug, e.g. `arjun-print-hub`).
 *   - Order QRs encode the tracking page: https://printelyx.cc.cd/o/<token>
 *     (or the bare token, e.g. `KJDNYN` from the receipt).
 *
 * Token shapes actually issued (do NOT narrow these without checking the
 * issuers — the scanner used to accept only 16–64 hex and rejected every
 * short-token order QR, i.e. 61 of 117 live orders):
 *   - `generateOrderToken()` (packages/utils/src/ids.ts): 4–8 chars from
 *     `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no I/L/O/0/1), default length 6.
 *   - Repository fallback (src/lib/repositories/order.repository.ts):
 *     `crypto.randomUUID().slice(0, 6).toUpperCase()` — 6 chars from 0-9A-F.
 *   - Walk-in orders (src/app/api/v1/shop/walkin/route.ts): 64-char
 *     lowercase hex (two UUIDs concatenated, hyphens stripped).
 *   - Legacy orders: 16–64 hex (128-bit hex tokens).
 *
 * Case is the disambiguator for bare input: shop slugs are always
 * lowercase (`slugify` in src/app/api/v1/auth/register/route.ts
 * lowercases), while short order tokens are always uppercase as issued.
 * So a bare all-uppercase 4–8 char string is a token, and a bare
 * lowercase string is a slug. (A shop slug typed in ALL CAPS would be
 * misread as a token — the order page then honestly says "not found";
 * the manual placeholder shows the slug in lowercase to steer this.)
 * Inside a full URL the path (/s/ vs /o/) disambiguates, so a short
 * token is accepted in any case there and normalised to uppercase —
 * the tracking lookup is case-sensitive and tokens are stored uppercase.
 * Long hex tokens are normalised to lowercase (stored lowercase).
 */

/** Short-token alphabet: generateOrderToken() chars, 4–8 long. */
const SHORT_TOKEN_RE = /^[A-HJ-NP-Z2-9]{4,8}$/;
/** Short-token fallback: 6-char UUID prefix, uppercase as issued. */
const UUID_FALLBACK_RE = /^[0-9A-F]{6}$/;
/** Long hex tokens: 16–64 hex chars (walk-in 64-char + legacy 128-bit). */
const LONG_HEX_RE = /^[a-f0-9]{16,64}$/i;

/** Normalise one token segment. `fromUrl` = the /o/ path already proved
 *  this is an order token, so accept a short token in any case. */
function normaliseToken(segment: string, fromUrl: boolean): string | null {
  if (LONG_HEX_RE.test(segment)) return segment.toLowerCase();
  if (fromUrl) {
    if (SHORT_TOKEN_RE.test(segment.toUpperCase()) || UUID_FALLBACK_RE.test(segment.toUpperCase())) {
      return segment.toUpperCase();
    }
    return null;
  }
  // Bare input: only an already-uppercase short token counts (see header).
  if (SHORT_TOKEN_RE.test(segment) || UUID_FALLBACK_RE.test(segment)) return segment;
  return null;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,60}$/i;

/** Extract a shop slug from a QR payload (full URL or bare slug).
 *  Returns the slug, or null if the payload is not a shop QR.
 *
 *  Accepts BOTH path shapes:
 *    - /s/<slug>       — the canonical consumer route (current QRs)
 *    - /shops/<slug>   — the LEGACY route. Shop QRs printed before the
 *                        2026-12-07 fix encode this path; paper posters at
 *                        real shops must keep scanning forever, so the
 *                        scanner recognises both. (The /shops/[slug] page
 *                        still redirects to /s/[slug] for browser opens.) */
export function extractShopSlug(payload: string): string | null {
  const raw = payload.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const match =
      url.pathname.match(/^\/s\/([a-z0-9][a-z0-9-]{1,60})\/?$/i) ??
      url.pathname.match(/^\/shops\/([a-z0-9][a-z0-9-]{1,60})\/?$/i);
    if (match) return match[1].toLowerCase();
    return null;
  } catch {
    if (SLUG_PATTERN.test(raw)) return raw.toLowerCase();
    return null;
  }
}

/** True when `value` is a token shape the app actually issues (see header).
 *  URL-context semantics: a short token in any case counts — the /o/[token]
 *  route param is a URL segment, so the path already proved this is a
 *  token, not a slug. Validation only: it does NOT normalise. Callers that
 *  need the canonical form should use `extractOrderToken` instead.
 *  Still rejects empty input and garbage (hyphens, spaces, punctuation). */
export function isOrderToken(value: string): boolean {
  if (typeof value !== 'string') return false;
  const raw = value.trim();
  if (!raw) return false;
  return normaliseToken(raw, true) !== null;
}

/** Extract an order token from a QR payload (full URL or bare token).
 *  Order QR codes link to /o/[token] for tracking. Returns the token
 *  (normalised: short tokens uppercase, hex lowercase), or null if the
 *  payload is not an order QR. */
export function extractOrderToken(payload: string): string | null {
  const raw = payload.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const match = url.pathname.match(/^\/o\/([^/]+)\/?$/);
    if (!match) return null;
    return normaliseToken(match[1], true);
  } catch {
    // Bare token — see the case rule in the header comment.
    return normaliseToken(raw, false);
  }
}
