import { NextResponse, type NextRequest } from 'next/server';
import { verifyAdminToken } from '@/lib/admin-auth/token';
import { ADMIN_SESSION_COOKIE, ADMIN_AUTH_SCREEN_PATHS } from '@/lib/admin-auth/constants';

/**
 * Security headers middleware (spec §4.6).
 * Adds Content-Security-Policy, X-Content-Type-Options, X-Frame-Options,
 * Referrer-Policy, and Permissions-Policy to every response. Runs on the
 * Edge runtime (no Node.js deps).
 *
 * CSP note: the `connect-src` + `img-src` directives include the Supabase
 * Storage origin (from the SUPABASE_URL env var) so the browser allows:
 *   - XHR PUT to the Supabase signed upload URL (customer file uploads).
 *   - <img src="..."> for the Supabase presigned download URLs (UPI QR images,
 *     customer document previews, shopkeeper-uploaded QR codes).
 * Without this, the browser blocks cross-origin PUTs/downloads to Supabase
 * Storage → "Network error during upload" on the customer order page.
 *
 * In local dev (STORAGE_PROVIDER=memory), SUPABASE_URL is NOT set → the
 * Supabase origin is NOT added → the CSP falls back to 'self' only (the
 * in-memory storage uses same-origin /api/v1/storage/put + /api/v1/storage/get
 * routes, which 'self' allows).
 *
 * CSP note (Clerk): the Clerk JS SDK loads its script from the Clerk
 * Frontend API domain and talks to it over XHR, so that origin must be in
 * `script-src` + `connect-src` whenever Clerk is configured. Without it the
 * SDK never initializes, `useSignIn()` stays unloaded, the "Continue with
 * Google" button stays disabled — and tapping it does nothing at all.
 * The domain is the app's custom Clerk Frontend API domain (Clerk
 * dashboard + DNSHE `clerk` CNAME → frontend-api.clerk.services). If the
 * custom domain ever changes, update CLERK_FRONTEND_API_ORIGIN below.
 */
export async function middleware(req: NextRequest) {
  // AUDIT P1-7: /dev/* pages were publicly reachable on production (a
  // statically prerendered page never reaches a layout-level gate, so the
  // gate lives here at the request layer — the one place static output
  // cannot bypass). Fail closed like requireDev().
  if (req.nextUrl.pathname.startsWith('/dev') && process.env.NODE_ENV !== 'development') {
    return new NextResponse('Not available', { status: 404 });
  }

  // ── Admin console gate (2FA session cookie required) ─────────────
  // Every /admin/* page EXCEPT the auth screens requires a signed admin
  // session cookie here — a fast, DB-free signature + expiry check
  // (WebCrypto HMAC, Edge-safe). Direct URL access redirects server-side
  // BEFORE any console HTML is served. The full DB-backed validation
  // (revocation, user state) happens in the admin layout session ping and
  // in EVERY admin API route — layered defence, documented in
  // docs/admin-authentication-security.md.
  const pathname = req.nextUrl.pathname;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    const isAuthScreen =
      pathname === '/admin/login' ||
      (pathname.startsWith('/admin/login/') && ADMIN_AUTH_SCREEN_PATHS.includes(pathname));
    if (!isAuthScreen) {
      let sessionOk = false;
      try {
        const cookie = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
        sessionOk = (await verifyAdminToken(cookie ?? null, 'admin_session')) !== null;
      } catch {
        // Secret misconfiguration (e.g. ADMIN_SESSION_SECRET missing in
        // production) — fail CLOSED: no console access without verifiable
        // sessions.
        sessionOk = false;
      }
      if (!sessionOk) {
        const url = req.nextUrl.clone();
        url.pathname = '/admin/login';
        url.search = '';
        return NextResponse.redirect(url);
      }
    }
  }

  const res = NextResponse.next();

  // Derive the Supabase origin from the env var (if configured).
  // SUPABASE_URL is the project URL, e.g. "https://duyharicyurufmsjyhgs.supabase.co".
  // Storage uses the same origin (https://<project>.supabase.co/storage/v1/...).
  const supabaseUrl = process.env.SUPABASE_URL ?? '';
  // Extract just the origin (strip any trailing path/query).
  let supabaseOrigin = '';
  try {
    if (supabaseUrl) {
      const u = new URL(supabaseUrl);
      supabaseOrigin = u.origin; // e.g. "https://duyharicyurufmsjyhgs.supabase.co"
    }
  } catch {
    // If SUPABASE_URL is not a valid URL, don't add it to the CSP.
  }

  // Build the CSP directives. The Supabase origin is added to connect-src
  // (for XHR PUT uploads) + img-src (for presigned download URLs) only when
  // SUPABASE_URL is set (production). In dev (memory storage), it's omitted.
  // The PrintLatch agent runs locally at http://127.0.0.1:32191. The browser
  // needs to talk to it for direct printing (fetch the PDF from the server's
  // presigned URL → send bytes to the local agent). This is a loopback address
  // (treated as a secure context by browsers even on HTTPS pages).
  // The Native Windows Printer service runs at http://127.0.0.1:32192.
  const printlatchOrigin = 'http://127.0.0.1:32191';
  const nativePrinterOrigin = 'http://127.0.0.1:32192';

  // MapCN / MapLibre basemap hosts — the /find-a-shop shop map loads the
  // free CARTO basemap: the style JSON from basemaps.cartocdn.com and the
  // vector tiles + glyphs + sprite from tiles.basemaps.cartocdn.com (both
  // styles — positron light + dark-matter dark — reference exactly these
  // two hosts, verified against the published style documents; no other
  // origin is needed). MapLibre fetches all of these over fetch/XHR, so
  // they belong in connect-src only. The tile WORKER itself is self-hosted
  // (/maplibre-gl-worker.mjs — see src/components/ui/map.tsx), so no
  // script-src / worker-src additions are required: `worker-src 'self'
  // blob:` already covers it. These two entries are the minimum possible;
  // nothing is widened beyond the basemap.
  const MAP_BASEMAP_ORIGINS =
    'https://basemaps.cartocdn.com https://tiles.basemaps.cartocdn.com';

  // Clerk Frontend API origin + protection CDN — only added when Clerk is
  // configured (NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY set), mirroring the
  // Supabase gate.
  // Clerk loads its runtime from THREE origin families:
  //   1. The custom Frontend API domain (clerk.printelyx.cc.cd) — the main
  //      JS bundle + XHR endpoints.
  //   2. cdn.protect.clerk.com — the Clerk protection/bot-detection script
  //      (bootstrap.js). Without this in script-src, the browser blocks the
  //      load → Clerk never initializes → "Continue with Google" is dead.
  //   3. *.client.protect.clerk.com — per-instance loader + probe endpoints
  //      (e.g. `1-efhddza2z...-l.client.protect.clerk.com/loader.js` and
  //      `...-p.client.protect.clerk.com/probe`). The subdomain prefix is
  //      dynamic per Clerk instance, so a wildcard is required.
  // All three must be in script-src AND connect-src.
  // Clerk also creates Web Workers from blob: URLs (for its telemetry +
  // protection checks). Without `worker-src 'self' blob:`, the browser
  // falls back to script-src (which doesn't include blob:) → the worker
  // creation is blocked → Clerk logs a CSP violation + degrades.
  const CLERK_FRONTEND_API_ORIGIN = 'https://clerk.printelyx.cc.cd';
  const CLERK_PROTECT_ORIGINS =
    'https://cdn.protect.clerk.com https://*.client.protect.clerk.com';
  const clerkConfigured = !!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const clerkOrigins = clerkConfigured
    ? `${CLERK_FRONTEND_API_ORIGIN} ${CLERK_PROTECT_ORIGINS}`
    : '';

  const connectSrc = supabaseOrigin
    ? `'self' ws: wss: blob: ${supabaseOrigin} ${printlatchOrigin} ${nativePrinterOrigin} ${MAP_BASEMAP_ORIGINS}${clerkOrigins ? ` ${clerkOrigins}` : ''}`
    : `'self' ws: wss: blob: ${printlatchOrigin} ${nativePrinterOrigin} ${MAP_BASEMAP_ORIGINS}${clerkOrigins ? ` ${clerkOrigins}` : ''}`;
  const imgSrc = supabaseOrigin
    ? `'self' data: blob: ${supabaseOrigin}`
    : "'self' data: blob:";

  // CSP — Next.js 16 requires 'unsafe-inline' in script-src for its inline
  // hydration scripts (SSR data, RSC payload, etc.). Without it, the page
  // renders blank + the browser console shows "Executing inline script
  // violates Content Security Policy directive". We keep 'unsafe-eval' out
  // of production (it's only needed for Turbopack HMR in dev).
  // worker-src: Clerk creates Web Workers from blob: URLs. Without an
  // explicit worker-src, the browser falls back to script-src (which can't
  // match blob:) → worker creation is blocked. Adding `worker-src 'self'
  // blob:` allows Clerk's workers without weakening script-src.
  const isProduction = process.env.NODE_ENV === 'production';
  const scriptSrc = isProduction
    ? `script-src 'self' 'unsafe-inline'${clerkOrigins ? ` ${clerkOrigins}` : ''}` // prod: unsafe-inline required by Next.js, no unsafe-eval
    : `script-src 'self' 'unsafe-inline' 'unsafe-eval'${clerkOrigins ? ` ${clerkOrigins}` : ''}`; // dev: Turbopack HMR needs both
  const workerSrc = `worker-src 'self' blob:`;
  const csp = [
    "default-src 'self'",
    scriptSrc,
    workerSrc,
    "style-src 'self' 'unsafe-inline'", // Next.js injects styles inline (required)
    `img-src ${imgSrc}`,
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  res.headers.set('Content-Security-Policy', csp);
  // COOP/COEP — defense-in-depth against cross-origin window references
  // (spectre-class attacks). frame-ancestors 'none' already blocks embedding;
  // COOP same-origin blocks window.opener access; COEP credentialless loads
  // cross-origin resources without credentials.
  res.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  res.headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('X-Permitted-Cross-Domain-Policies', 'none');
  res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Permissions-Policy: microphone stays fully disabled (no feature uses
  // it), but geolocation AND camera must be allowed for our own origin:
  //   - geolocation: /find-a-shop's "Detect my location" uses
  //     navigator.geolocation, and `geolocation=()` makes getCurrentPosition
  //     fail instantly with PERMISSION_DENIED on every browser (no prompt is
  //     ever shown). That header was the reason location detection never
  //     worked on real phones.
  //   - camera: /scan's QR scanner uses getUserMedia, and `camera=()` made
  //     it fail instantly with NotAllowedError — no permission prompt, the
  //     camera could NEVER turn on (reported 2026-12-07). (self) allows the
  //     camera on our own pages only; no third-party frame gets it
  //     (frame-ancestors 'none' + X-Frame-Options DENY block embedding
  //     anyway).
  res.headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self)');
  // HSTS — enforce HTTPS for 2 years (includes subdomains). Vercel already
  // sets this, but being explicit here ensures it's always present even
  // if the Vercel config changes.
  res.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  return res;
}

export const config = {
  // Run on all routes except static assets.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logo.svg|robots.txt).*)'],
};
