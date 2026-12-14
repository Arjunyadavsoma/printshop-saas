/**
 * Resolve the canonical deployment origin (e.g.
 * `https://printshop-saas-three.vercel.app`) from an incoming request.
 *
 * Used by routes that generate customer-facing URLs (the shop QR code, the
 * sticker sheet, the print-agent download URLs). Hard-coding
 * `process.env.APP_BASE_URL` is brittle: if the env var isn't set on a new
 * deployment, the QR encodes `http://localhost:3000/shops/<slug>` (unreachable
 * from a customer's phone) — and if the deployment moves to a new domain,
 * previously-generated URLs break.
 *
 * This helper derives the origin from the request's standard headers
 * (`x-forwarded-host` + `x-forwarded-proto` on Vercel/typical proxies, or
 * the plain `host` header in local dev), so the URL always matches the
 * deployment the shopkeeper is actually using.
 *
 * Fallbacks (in order): request headers -> APP_BASE_URL env var ->
 * `http://localhost:3000`. The env-var fallback is kept for tests + any
 * edge case where headers aren't present (e.g. a background job without a
 * request context — those callers should pass `APP_BASE_URL` explicitly).
 */
import type { NextRequest } from 'next/server';

/**
 * Host validation (blueprint Phase 15 [FIX] — "forwarded-host trust:
 * validate host against allowlist").
 *
 * getDeploymentOrigin feeds the URLs printed on PAPER (shop QR poster,
 * sticker sheet). A spoofed `x-forwarded-host` must never end up encoded
 * on a poster a customer scans at a real shop. Two guards:
 *
 *   1. QR_HOST_ALLOWLIST (comma-separated hostnames). When set, a
 *      header-derived host MUST be on the list — anything else falls back
 *      to APP_BASE_URL. This is the production hard switch.
 *   2. Loopback/private-address rejection in production: a host like
 *      localhost / 127.x / 10.x / 192.168.x / 172.16-31.x / [::1] can
 *      never be a real customer-reachable origin, so in production it
 *      falls back to APP_BASE_URL instead of printing an unreachable QR.
 */
const PRIVATE_HOST_RE =
  /^(localhost(?::\d+)?|127(?:\.\d+){1,3}(?::\d+)?|0\.0\.0\.0(?::\d+)?|10(?:\.\d+){1,3}(?::\d+)?|192\.168(?:\.\d+){1,2}(?::\d+)?|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){1,2}(?::\d+)?|\[::1\](?::\d+)?)$/i;

function headerHostAllowed(host: string): boolean {
  const allowlist = (process.env.QR_HOST_ALLOWLIST ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length > 0) {
    return allowlist.includes(host.toLowerCase());
  }
  // No explicit allowlist: in production, reject loopback/private hosts
  // outright (a printed QR can never point at them); in dev, accept — the
  // local dev server IS the deployment origin.
  if (process.env.NODE_ENV === 'production' && PRIVATE_HOST_RE.test(host)) {
    return false;
  }
  return true;
}

export function getDeploymentOrigin(req?: NextRequest | Request | null): string {
  if (req) {
    const xfProto =
      (req as NextRequest).headers?.get('x-forwarded-proto') ??
      (req.headers as Headers | undefined)?.get('x-forwarded-proto');
    const xfHost =
      (req as NextRequest).headers?.get('x-forwarded-host') ??
      (req.headers as Headers | undefined)?.get('x-forwarded-host');
    const host =
      xfHost ??
      (req as NextRequest).headers?.get('host') ??
      (req.headers as Headers | undefined)?.get('host');
    if (host && headerHostAllowed(host)) {
      const proto = xfProto ?? (host.startsWith('localhost') ? 'http' : 'https');
      return `${proto}://${host}`;
    }
    // Rejected host (spoofed forwarded-host, or a private address in
    // production) — the canonical configured origin is the safe answer.
  }
  // No request context — fall back to the configured env var, then dev.
  return process.env.APP_BASE_URL ?? 'http://localhost:3000';
}

/**
 * Build the customer-facing URL for a shop (e.g.
 * `https://printelyx.cc.cd/s/quickprint`). This is what the shop QR code
 * encodes — scanning it opens the shop's customer-facing page on whatever
 * deployment the shopkeeper is currently using.
 *
 * FIX (2026-12-07, "Shop not found" after QR scan): this used to build
 * `/shops/<slug>` — the LEGACY route. The in-app scanner's
 * `extractShopSlug()` only recognises `/s/<slug>`, so scanning the shop QR
 * never matched and the customer landed on "Shop not found". The canonical
 * consumer route is `/s/<slug>`; the scanner now ALSO accepts the legacy
 * `/shops/<slug>` path so paper QRs printed before this fix keep working.
 */
export function getShopCustomerUrl(
  shopSlug: string,
  req?: NextRequest | Request | null,
): string {
  return `${getDeploymentOrigin(req)}/s/${shopSlug}`;
}
