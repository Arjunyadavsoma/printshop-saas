/**
 * Admin sessions — the ONLY fully authenticated admin state.
 *
 * A session is issued EXCLUSIVELY after both factors verify (password +
 * valid TOTP/backup code). It consists of:
 *
 *   1. a DB row (AdminSession — id/jti, userId, expiry, revocation), and
 *   2. a signed token (HMAC-SHA256, purpose-bound) stored in an HTTP-only,
 *      SameSite=Lax cookie (Secure in production).
 *
 * Verification is DB-backed on EVERY request that matters (API routes via
 * the withAuth / withAdminGate fallbacks): a revoked or expired session is
 * rejected even though its cookie still carries a valid signature. The
 * Edge middleware performs only the fast signature/expiry check — the
 * layered design is documented in docs/admin-authentication-security.md.
 *
 * No admin JWT is ever issued into localStorage by this flow, so a stolen
 * refresh-token chain is structurally impossible for admins.
 */

import type { NextRequest } from 'next/server';
import type { NextResponse } from 'next/server';
import { verifyAdminToken, createAdminToken } from './token';
import { repos } from '@/lib/repositories';
import type { User } from '@platform/core/domain';
import { ADMIN_SESSION_COOKIE } from './constants';
import {
  adminSessionTtlHours,
  createAdminSessionRow,
  findValidAdminSession,
  revokeAdminSession,
  revokeAllAdminSessions,
} from './store';

export { ADMIN_SESSION_COOKIE };

export interface AdminPrincipalResolved {
  userId: string;
  email: string;
  user: User;
  sessionId: string;
  expiresAt: Date;
}

function clientIp(req: NextRequest): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim();
  return null;
}

/** Issue a fresh admin session (DB row + signed cookie value). */
export async function issueAdminSession(
  userId: string,
  req: NextRequest,
): Promise<{ token: string; expiresAt: Date }> {
  const ttlHours = adminSessionTtlHours();
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
  const sessionId = crypto.randomUUID();
  await createAdminSessionRow({
    id: sessionId,
    userId,
    expiresAt,
    ip: clientIp(req),
    userAgent: req.headers.get('user-agent')?.slice(0, 250) ?? null,
  });
  const { token } = await createAdminToken({
    typ: 'admin_session',
    sub: userId,
    jti: sessionId,
    ttlSeconds: Math.floor(ttlHours * 3600),
  });
  return { token, expiresAt };
}

/** Set the admin session cookie on a response (HTTP-only, SameSite=Lax). */
export function setAdminSessionCookie(res: NextResponse, token: string, expiresAt: Date): void {
  res.cookies.set({
    name: ADMIN_SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

/** Clear the admin session cookie (logout / failed auth). */
export function clearAdminSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: ADMIN_SESSION_COOKIE,
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

/**
 * CSRF defense for cookie-authenticated requests: for state-changing
 * methods, when the browser supplied an Origin (or fallback Referer), it
 * MUST match the request's own host. Browsers always send Origin for
 * cross-site POSTs, so a forged cross-site form/fetch is rejected; non-
 * browser clients without Origin (curl, tests) pass — they are not a CSRF
 * vector (no ambient cookie credential gets attached by them).
 */
function originAllowed(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const host = req.headers.get('host');
  if (!host) return false;

  const check = (url: string): boolean => {
    try {
      return new URL(url).host === host;
    } catch {
      return false;
    }
  };

  if (origin !== null) return origin === 'null' ? false : check(origin);
  if (referer !== null) return check(referer);
  return true; // non-browser client without Origin/Referer
}

/**
 * Resolve the fully authenticated admin principal from the request's
 * session cookie — signature + expiry + DB revocation + user state.
 * Returns null for ANY failure (callers treat null as unauthenticated).
 */
export async function resolveAdminSession(
  req: NextRequest,
): Promise<AdminPrincipalResolved | null> {
  const cookie = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const payload = await verifyAdminToken(cookie, 'admin_session');
  if (!payload) return null;

  const session = await findValidAdminSession(payload.jti);
  if (!session) return null;

  // The session must still belong to a live admin user. The user row is
  // the source of truth for role demotion (defence in depth — sessions
  // die with the account).
  const user = await repos.users.findById(session.userId);
  if (!user) return null;
  if (user.role !== 'admin' && user.isAdmin !== true) return null;

  if (!originAllowed(req)) return null;

  return {
    userId: user.id,
    email: user.email,
    user,
    sessionId: session.id,
    expiresAt: session.expiresAt,
  };
}

/** Revoke the session named by the request cookie (idempotent). */
export async function revokeSessionFromRequest(req: NextRequest): Promise<void> {
  const cookie = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  const payload = await verifyAdminToken(cookie, 'admin_session');
  if (payload) await revokeAdminSession(payload.jti);
}

export { revokeAllAdminSessions };
