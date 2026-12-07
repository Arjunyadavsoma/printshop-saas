import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { UnauthorizedError, ValidationError } from '@platform/core/errors';
import { resolveAdminSession, clearAdminSessionCookie } from '@/lib/admin-auth/session';
import { rotateAdminPassword } from '@/lib/admin-auth/provision';

const RotateSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(1).max(200),
});

/**
 * POST /api/v1/admin-auth/rotate-password — EXPLICIT password rotation.
 *
 * Requires a FULLY authenticated admin session (both factors passed) plus
 * the CURRENT password. On success every active admin session is revoked
 * (including this one — the client redirects to login), satisfying the
 * "session invalidation after password change" requirement.
 *
 * This is the in-app path; the offline operator path is
 * `bun run admin:rotate-password` (scripts/admin-rotate-password.ts).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const principal = await resolveAdminSession(req);
    if (!principal) throw new UnauthorizedError('Admin session required');

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(toAppError(new ValidationError('Request body must be valid JSON: { "currentPassword", "newPassword" }.')));
    }
    const body = RotateSchema.parse(raw);

    // Re-verify the current password (step-up proof for a security change).
    const container = getContainer();
    const currentOk = await container.auth.verifyPassword(
      body.currentPassword,
      principal.user.passwordHash,
    );
    if (!currentOk) {
      throw new UnauthorizedError('Current password is incorrect.');
    }

    const result = await rotateAdminPassword({
      userId: principal.userId,
      newPassword: body.newPassword,
      ip: req.headers.get('x-forwarded-for') ?? null,
    });
    if (!result.ok) {
      return fail(toAppError(new ValidationError(result.reason ?? 'Password does not meet the policy.')));
    }

    const res = ok({ ok: true, revokedSessions: result.revokedSessions ?? 0, reloginRequired: true });
    clearAdminSessionCookie(res); // this session was revoked too
    return res;
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
