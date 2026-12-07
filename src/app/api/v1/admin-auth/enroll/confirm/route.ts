import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { UnauthorizedError, ValidationError } from '@platform/core/errors';
import { fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import { activateAdminTotp, consumeChallenge, replaceBackupCodes } from '@/lib/admin-auth/store';
import { logAdminAuthEvent } from '@/lib/admin-auth/audit';
import { decryptTotpSecret } from '@/lib/admin-auth/totp-cipher';
import { verifyTotp } from '@/lib/admin-auth/totp';
import { establishAdminSession, failOtpAttempt, resolveChallenge } from '@/lib/admin-auth/flow';

const EnrollConfirmSchema = z.object({
  challengeToken: z.string().min(10).max(2000),
  code: z.string().min(6).max(6),
});

/**
 * POST /api/v1/admin-auth/enroll/confirm — complete first-time enrollment.
 *
 * Requires the pending ENROLLMENT challenge (password already verified in
 * step 1). Verifies the code the admin typed from Microsoft Authenticator
 * against the not-yet-active secret; only then:
 *   1. activates 2FA (enrolledAt + replay floor set),
 *   2. generates the single-use backup codes (returned ONCE — only their
 *      SHA-256 hashes are stored),
 *   3. issues the admin session.
 * After this, every login requires a valid authenticator code.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const container = getContainer();
    await rateLimit(container.cache, rateKey(req, 'admin-auth-enroll'), 15, 60);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(toAppError(new ValidationError('Request body must be valid JSON: { "challengeToken", "code" }.')));
    }
    const body = EnrollConfirmSchema.parse(raw);
    const ip = req.headers.get('x-forwarded-for') ?? null;

    const ctx = await resolveChallenge(body.challengeToken, 'enroll');
    if (ctx.mfa.enrolledAt) {
      // Already enrolled — this challenge is stale; the admin should log
      // in again through the normal verify path.
      await consumeChallenge(ctx.challenge.id);
      return fail(toAppError(new UnauthorizedError('Authenticator is already set up. Please sign in again.')));
    }
    if (!ctx.mfa.totpSecretEnc) {
      await consumeChallenge(ctx.challenge.id);
      return fail(toAppError(new UnauthorizedError('Enrollment did not start correctly. Please sign in again.')));
    }

    const secret = await decryptTotpSecret(ctx.mfa.totpSecretEnc);
    const result = verifyTotp(secret, body.code, 0); // fresh secret — no floor

    if (!result.valid) {
      await failOtpAttempt({ ctx, reason: 'invalid', ip });
    }

    // Activate 2FA with the verified timestep as the replay floor.
    await consumeChallenge(ctx.challenge.id);
    await activateAdminTotp(ctx.userId, result.counter!);

    // Single-use backup codes — plaintext returned exactly once.
    const backupCodes = await replaceBackupCodes(ctx.userId);

    await logAdminAuthEvent('admin_auth.enroll.completed', {
      userId: ctx.userId,
      ip,
      metadata: { stage: 'enroll', backupCodes: backupCodes.length },
    });
    await logAdminAuthEvent('admin_auth.session.issued', {
      userId: ctx.userId,
      ip,
      metadata: { method: 'enrollment' },
    });

    return await establishAdminSession({ userId: ctx.userId, req, data: { backupCodes } });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
