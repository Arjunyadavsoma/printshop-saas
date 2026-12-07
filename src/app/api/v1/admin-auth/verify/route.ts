import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { UnauthorizedError, ValidationError } from '@platform/core/errors';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import {
  consumeChallenge,
  markTotpSuccess,
} from '@/lib/admin-auth/store';
import { logAdminAuthEvent } from '@/lib/admin-auth/audit';
import { decryptTotpSecret } from '@/lib/admin-auth/totp-cipher';
import { verifyTotp } from '@/lib/admin-auth/totp';
import { establishAdminSession, failOtpAttempt, resolveChallenge } from '@/lib/admin-auth/flow';

const VerifySchema = z.object({
  challengeToken: z.string().min(10).max(2000),
  code: z.string().min(6).max(6),
});

/**
 * POST /api/v1/admin-auth/verify — STEP 2 (enrolled admin).
 *
 * Validates the six-digit Microsoft Authenticator code (RFC 6238 TOTP,
 * ±1 timestep window) against the ENCRYPTED-at-rest secret, with replay
 * prevention (timestep floor) and full failure accounting. Only on
 * success is the DB-backed admin session issued — never before.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const container = getContainer();
    await rateLimit(container.cache, rateKey(req, 'admin-auth-verify'), 15, 60);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(toAppError(new ValidationError('Request body must be valid JSON: { "challengeToken", "code" }.')));
    }
    const body = VerifySchema.parse(raw);
    const ip = req.headers.get('x-forwarded-for') ?? null;

    const ctx = await resolveChallenge(body.challengeToken, 'verify');
    if (!ctx.mfa.totpSecretEnc || !ctx.mfa.enrolledAt) {
      // Enrolled admins always have a confirmed secret; if not, this
      // challenge is stale — restart.
      await consumeChallenge(ctx.challenge.id);
      return fail(toAppError(new UnauthorizedError('Authenticator setup is incomplete. Please sign in again.')));
    }

    const secret = await decryptTotpSecret(ctx.mfa.totpSecretEnc);
    const result = verifyTotp(secret, body.code, ctx.mfa.lastTotpCounter ?? 0);

    if (!result.valid) {
      await failOtpAttempt({
        ctx,
        reason: result.replayed ? 'replayed' : 'invalid',
        ip,
      });
    }

    // Valid, non-replayed code → complete authentication.
    await consumeChallenge(ctx.challenge.id);
    await markTotpSuccess(ctx.userId, result.counter!);
    await logAdminAuthEvent('admin_auth.otp.verified', {
      userId: ctx.userId,
      ip,
      metadata: { stage: 'step2', method: 'totp' },
    });
    await logAdminAuthEvent('admin_auth.session.issued', {
      userId: ctx.userId,
      ip,
      metadata: { method: 'totp' },
    });

    return await establishAdminSession({ userId: ctx.userId, req });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
