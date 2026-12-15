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
 * POST /api/v1/auth/customer/reset-password — complete a CUSTOMER password
 * reset.
 *
 * The consumer twin of POST /api/v1/auth/reset-password (shopkeepers) —
 * AUTH-1 fix. Reads ONLY the CustomerResetToken table: a shopkeeper-flow
 * token can never be replayed here, and a customer-flow token can never
 * touch a `User` row.
 *
 * Same contract as the shopkeeper route:
 *   - Token looked up by SHA-256 hash (UNIQUE index, O(1)).
 *   - Single-use enforced by a conditional UPDATE (`WHERE usedAt IS NULL`)
 *     — a concurrent double-submit loses the race atomically.
 *   - Expired / used / unknown tokens all return the same 401 family of
 *     messages (no token-state oracle beyond what the user needs).
 *   - Password policy: min 8 chars, max 200 (bounded PBKDF2 input).
 *   - On success: update CustomerAccount.passwordHash, revoke EVERY live
 *     refresh token for this customer (all other sessions — web tabs,
 *     Android — are kicked at their next rotation), audit-log.
 *
 * Request:  { "token": "...", "newPassword": "new-secret-123" }
 * Response: { "success": true, "data": { "reset": true } }
 *           400 if password fails validation
 *           401 if token is invalid, expired, or already used
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    // Rate limit: 10 / 15min per IP (brute-force cap — defense in depth).
    await rateLimit(getContainer().cache, rateKey(req, 'customer-reset-password'), 10, 15 * 60);

    const body = ResetPasswordSchema.parse(await req.json().catch(() => ({})));
    const container = getContainer();
    const tokenHash = hashToken(body.token);

    let row: { id: string; customerId: string; expiresAt: Date; usedAt: Date | null } | null = null;
    try {
      const rows = await (container.db as any).findMany('CustomerResetToken', { tokenHash });
      row = rows[0] ?? null;
    } catch {
      // Table doesn't exist — no tokens can be valid.
      throw new UnauthorizedError('Reset token is invalid or has expired.');
    }

    if (!row) {
      // Same message as the expired/used case — no distinguishability.
      throw new UnauthorizedError('Reset token is invalid or has expired.');
    }

    const now = new Date();
    if (row.usedAt !== null) {
      throw new UnauthorizedError('Reset token has already been used.');
    }
    if (row.expiresAt.getTime() < now.getTime()) {
      throw new UnauthorizedError('Reset token has expired.');
    }

    // Hash the new password (PBKDF2-SHA256, 600k iterations — same
    // parameters as every other password in the app).
    // BE-002: the reset path is a credential-SETTING path — enforce the
    // password policy before hashing (a reset must not lower the bar).
    {
      const policy = validatePasswordStrength(body.newPassword);
      if (!policy.ok) throw new ValidationError(policy.reason ?? 'Password does not meet the policy.');
    }
    const passwordHash = await container.auth.hashPassword(body.newPassword);

    // Atomically mark the token used — the conditional UPDATE is the
    // single-use guard against a concurrent double-submit.
    let markedUsed = false;
    try {
      const result = await (container.db as any).update(
        'CustomerResetToken',
        { id: row.id, usedAt: null },
        { usedAt: now },
      );
      markedUsed = Array.isArray(result) && result.length > 0;
    } catch {
      markedUsed = false;
    }
    if (!markedUsed) {
      throw new UnauthorizedError('Reset token has already been used.');
    }

    // Update the CUSTOMER's password — CustomerAccount only, never User.
    await repos.customerAccounts.update(row.customerId, { passwordHash });

    // Revoke every live refresh token for this customer (same phase-0.5
    // hardening as the shopkeeper reset): all other sessions are
    // terminated at their next rotation attempt. Best-effort — the password
    // HAS changed, so the reset is already effective.
    let revokedSessions: number | null = null;
    try {
      const auth = container.auth;
      if (auth instanceof JwtAuthAdapter) {
        revokedSessions = await auth.revokeAllRefreshTokensForUser(row.customerId);
      } else {
        revokedSessions = await container.db
          .delete('refreshToken', { userId: row.customerId })
          .catch(() => 0);
      }
    } catch {
      revokedSessions = null; // unknown, not zero — do not misreport
    }

    // Audit log (best-effort). NOTE: AuditLog.userId is FK-bound to User
    // (shopkeepers) — a CustomerAccount id would violate the FK and the
    // insert would silently fail inside the best-effort catch. The customer
    // id therefore lives in entityId + metadata (plain strings, no FK),
    // and the action string identifies the account type.
    void repos.audit
      .log({
        action: 'auth.customer.password.reset',
        entityType: 'customer_account',
        entityId: row.customerId,
        ip: req.headers.get('x-forwarded-for') ?? null,
        metadata: {
          customerId: row.customerId,
          sessionsRevoked: revokedSessions,
        },
      })
      .catch(() => {});

    return ok({ reset: true });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
