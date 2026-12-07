import { NextResponse, type NextRequest } from 'next/server';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { clearAdminSessionCookie, revokeSessionFromRequest } from '@/lib/admin-auth/session';
import { logAdminAuthEvent } from '@/lib/admin-auth/audit';

/**
 * POST /api/v1/admin-auth/logout — invalidate the admin session server-side.
 *
 * Revokes the DB session row (so the cookie value is dead even if a copy
 * was stolen) and clears the cookie. Idempotent: calling it without a
 * session still succeeds.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await revokeSessionFromRequest(req);
    await logAdminAuthEvent('admin_auth.logout', {
      ip: req.headers.get('x-forwarded-for') ?? null,
    });
    const res = ok({ ok: true });
    clearAdminSessionCookie(res);
    return res;
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
