import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import { UnauthorizedError, ValidationError } from '@platform/core/errors';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { validatePasswordStrength } from '@/lib/auth/password-policy';

const ResetPasswordSchema = z.object({
  token: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200), // BE-002: strength checked below
});

function hashToken(plaintext: string): string {
  return createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

/**
 * POST /api/v1/auth/reset-password — complete a password reset.
 *
 * H16 fix: the second half of the forgot-password flow. Validates the
 * single-use token, updates the user's passwordHash, marks the token as
 * used, and writes an audit log entry.
 *
 * Single-use enforcement: the `usedAt` column is checked AND set in the
 * same UPDATE — a concurrent request submitting the same token will see
 * `usedAt` set by the first request and fail. (The UNIQUE constraint on
 * `tokenHash` doesn't help here because we're not inserting a new row,
 * we're updating an existing one — but the conditional UPDATE
 * `WHERE usedAt IS NULL` is the atomic single-use guard.)
 *
 * Password policy: minimum 8 chars, maximum 200 chars (the PBKDF2 hash
 * input is bounded to prevent DoS via a multi-MB password string). The
 * frontend should additionally guide the user toward strong passwords
 * via a strength meter, but the server enforces the floor.
 *
 * Token revocation after reset: Phase 0.5 fix — on a successful reset we
 * now revoke ALL of the user's refresh tokens via the DB-backed
 * RefreshToken store (jti→userId table added by the serverless-refresh
 * fix). Every other logged-in session — web dashboard, PrintEXE — is
 * kicked back to the login screen on its next 15-minute access-token
 * expiry. This closes the up-to-30-day residual-access window the old
 * comment below documented.
 *
 * (Historical note: before the RefreshToken table existed, jtis lived only
 * in the per-instance cache keyed by `refresh:${jti}` with no reverse
 * index to userId — enumeration was impossible, so old tokens were left
 * to expire naturally.)
 *
 * Rate-limited: 10 requests / 15min per IP. Caps brute-force attempts on
 * the reset token (32 bytes → infeasible, but the rate limit is defense
 * in depth).
 *
 * Request:  { "token": "...", "newPassword": "new-secret-123" }
 * Response: { "success": true, "data": { "reset": true } }
 *           400 if password fails validation
 *           401 if token is invalid, expired, or already used
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    // Rate limit: 10 requests / 15min per IP.
    await rateLimit(getContainer().cache, rateKey(req, 'reset-password'), 10, 15 * 60);

    const body = ResetPasswordSchema.parse(await req.json().catch(() => ({})));
    const container = getContainer();
    const tokenHash = hashToken(body.token);

    // Look up the token by hash. The UNIQUE index on tokenHash makes this
    // O(1).
    let row: { id: string; userId: string; expiresAt: Date; usedAt: Date | null } | null = null;
    try {
      const rows = await (container.db as any).findMany('PasswordResetToken', { tokenHash });
      row = rows[0] ?? null;
    } catch {
      // Table doesn't exist — no tokens can be valid.
      throw new UnauthorizedError('Reset token is invalid or has expired.');
    }

    if (!row) {
      // No row matches this hash — the token is wrong. Use the same error
      // message as the expired/used case so the caller can't distinguish
      // "token doesn't exist" from "token was valid but expired".
      throw new UnauthorizedError('Reset token is invalid or has expired.');
    }

    // Check expiry + single-use. Both checks use the row we just read —
    // the atomic single-use guard is the conditional UPDATE below.
    const now = new Date();
    if (row.usedAt !== null) {
      throw new UnauthorizedError('Reset token has already been used.');
    }
    if (row.expiresAt.getTime() < now.getTime()) {
      throw new UnauthorizedError('Reset token has expired.');
    }

    // Hash the new password (PBKDF2-SHA256, 600k iterations — see
    // JwtAuthAdapter.hashPassword).
    // BE-002: the reset path is a credential-SETTING path — enforce the
    // password policy before hashing (a reset must not lower the bar).
    {
      const policy = validatePasswordStrength(body.newPassword);
      if (!policy.ok) throw new ValidationError(policy.reason ?? 'Password does not meet the policy.');
    }
    const passwordHash = await container.auth.hashPassword(body.newPassword);

    // Atomically mark the token as used. The `usedAt: null` condition in
    // the filter is the single-use guard — if a concurrent request won
    // the race, this UPDATE returns count=0 and we fail.
    let markedUsed = false;
    try {
      const result = await (container.db as any).update(
        'PasswordResetToken',
        { id: row.id, usedAt: null },
        { usedAt: now },
      );
      markedUsed = Array.isArray(result) && result.length > 0;
    } catch {
      markedUsed = false;
    }
    if (!markedUsed) {
      // A concurrent request already used this token.
      throw new UnauthorizedError('Reset token has already been used.');
    }

    // Update the user's password.
    await repos.users.update(row.userId, { passwordHash });

    // Phase 0.5: revoke every live refresh token for this user so all
    // other sessions (including any attacker session holding an old
    // refresh token) are terminated at their next rotation attempt.
    // Best-effort: a failure here must not fail the reset itself — the
    // password HAS changed, so the reset is already effective. The count
    // (if obtained) goes into the audit entry.
    let revokedSessions: number | null = null;
    try {
      const auth = container.auth;
      if (auth instanceof JwtAuthAdapter) {
        revokedSessions = await auth.revokeAllRefreshTokensForUser(row.userId);
      } else {
        revokedSessions = await container.db
          .delete('refreshToken', { userId: row.userId })
          .catch(() => 0);
      }
    } catch {
      revokedSessions = null; // unknown, not zero — do not misreport
    }

    // Audit log (best-effort).
    void repos.audit
      .log({
        userId: row.userId,
        action: 'auth.password.reset',
        entityType: 'user',
        entityId: row.userId,
        ip: req.headers.get('x-forwarded-for') ?? null,
        metadata: {
          sessionsRevoked: revokedSessions,
        },
      })
      .catch(() => {});

    return ok({ reset: true });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
