import type { NextRequest, NextResponse } from 'next/server';

/**
 * HttpOnly refresh-token cookie (Phase 5 security hardening, 2026-12-08).
 *
 * The 30-day refresh token previously lived in `localStorage` alongside the
 * access token — any XSS could exfiltrate a LONG-LIVED credential. The
 * access token (15 min) stays in memory only; the refresh token moves into
 * an HttpOnly cookie that JavaScript can never read.
 *
 * Cookie contract:
 *   - HttpOnly  — invisible to document.cookie (XSS cannot exfiltrate it)
 *   - SameSite=Lax — cross-site POSTs never carry it (CSRF-resistant: a
 *     cross-site form/fetch to /api/v1/auth/refresh arrives WITHOUT the
 *     cookie, so it cannot rotate). Top-level navigations (GET) are the only
 *     cross-site carriage and none of the auth endpoints mutate on GET.
 *   - Secure    — set whenever NODE_ENV is production (http://localhost
 *     dev cookies must stay non-Secure or the browser drops them).
 *   - Path=/api/v1/auth — the cookie is only ever sent to the auth
 *     endpoints (refresh/logout). It is NOT attached to business-API
 *     requests, which keep using the in-memory access token via the
 *     Authorization header — no cookie-CSRF surface for business routes.
 *
 * Backward compatibility: the JSON body of login/register/refresh still
 * carries the token pair verbatim. The Android companion app (native
 * storage bridge, app-sandboxed — safer than any browser storage) and any
 * non-browser client keep using the body. The cookie is the BROWSER's
 * storage; when both exist the cookie wins on refresh (the body token is
 * then already rotated and naturally becomes invalid single-use state).
 */

export const REFRESH_COOKIE_NAME = 'printshop_refresh';

/** 30 days in seconds — matches the refresh token TTL in jwt-auth.adapter. */
const REFRESH_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

function cookieAttributes() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/api/v1/auth',
    maxAge: REFRESH_COOKIE_MAX_AGE,
  };
}

/** Attach the refresh token as an HttpOnly cookie on a JSON response. */
export function setRefreshCookie<T extends NextResponse>(res: T, refreshToken: string): T {
  try {
    res.cookies.set(REFRESH_COOKIE_NAME, refreshToken, cookieAttributes());
  } catch {
    // Some NextResponse variants reject mutation — the JSON body still
    // carries the token, so this degrades to the pre-cookie behavior.
  }
  return res;
}

/** Expire the refresh cookie (logout / failed rotation). */
export function clearRefreshCookie<T extends NextResponse>(res: T): T {
  try {
    res.cookies.set(REFRESH_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: process.env.NODE_ENV === 'production',
      path: '/api/v1/auth',
      maxAge: 0,
    });
  } catch {
    // Non-fatal — the server-side jti revocation is the authoritative guard.
  }
  return res;
}

/** Read the refresh token from the request cookie (server side). */
export function readRefreshCookie(req: NextRequest): string | null {
  const v = req.cookies.get(REFRESH_COOKIE_NAME)?.value;
  return v && v.length > 0 ? v : null;
}

/**
 * Same-origin guard for cookie-mode auth endpoints.
 *
 * `SameSite=Lax` already stops cross-site POSTs from carrying the cookie,
 * so a cross-site attacker never reaches the cookie branch. This check is
 * defence in depth for the unlikely future where the SameSite policy is
 * relaxed (e.g. a browser bug or a config change to `none`): if an Origin
 * header is present and is NOT same-origin, reject before touching state.
 * Absent Origin (curl, the Android app's native fetch, server-to-server)
 * is allowed — those clients use the body path, not the cookie.
 */
export function isSameOriginOrAbsent(req: NextRequest): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const o = new URL(origin);
    return o.host === req.headers.get('host');
  } catch {
    return false;
  }
}
