import { NextResponse, type NextRequest } from 'next/server';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { resolveAdminSession } from '@/lib/admin-auth/session';

/**
 * GET /api/v1/admin-auth/session — is the caller a fully authenticated admin?
 *
 * Used by the admin console layout as its server-verified gate (instead of
 * trusting a localStorage role flag) and by the login screens to detect an
 * already-signed-in administrator.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const principal = await resolveAdminSession(req);
    if (!principal) {
      return fail(toAppError(new (await import('@platform/core/errors')).UnauthorizedError()));
    }
    return ok({
      authenticated: true,
      email: principal.email,
      userId: principal.userId,
      sessionExpiresAt: principal.expiresAt.toISOString(),
    });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
