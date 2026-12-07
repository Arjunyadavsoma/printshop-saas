/**
 * Shared flow helpers for the /api/v1/admin-auth routes.
 *
 * These functions implement the parts of the two-step login that are
 * identical between the "verify" (enrolled admin) and "enroll" (first-time
 * setup) paths: challenge resolution with every check in the right order,
 * failure accounting (attempt counter → per-account OTP counter → lockout),
 * and session establishment after a fully verified second factor.
 */

import type { NextRequest, NextResponse } from 'next/server';
import { AppError, UnauthorizedError } from '@platform/core/errors';
import { verifyAdminToken } from './token';
import { repos } from '@/lib/repositories';
import type { AdminChallengeRow, AdminMfaRow } from './store';
import {
  ADMIN_CHALLENGE_MAX_ATTEMPTS,
  ADMIN_OTP_MAX_FAILURES,
  consumeChallenge,
  findLiveChallenge,
  findAdminMfa,
  lockAdminAccount,
  recordChallengeAttempt,
  recordOtpFailure,
} from './store';
import { logAdminAuthEvent } from './audit';
import { issueAdminSession, setAdminSessionCookie } from './session';

export interface ChallengeContext {
  challenge: AdminChallengeRow;
  mfa: AdminMfaRow;
  userId: string;
}

/**
 * Resolve a pending-2FA challenge bearer token for a specific purpose.
 * Checks, in order: signature + type + expiry (stateless), then the DB row
 * (exists, unconsumed, unexpired), then purpose match, then attempt budget.
 * The user is NOT loaded here — callers that need it use repos.users.
 */
export async function resolveChallenge(
  challengeToken: string,
  expectedPurpose: 'verify' | 'enroll',
): Promise<ChallengeContext> {
  const payload = await verifyAdminToken(challengeToken, 'admin_challenge');
  if (!payload || payload.purpose !== expectedPurpose) {
    throw new UnauthorizedError('Your verification session is invalid or has expired. Please sign in again.');
  }

  const challenge = await findLiveChallenge(challengeToken);
  if (!challenge || challenge.userId !== payload.sub || challenge.purpose !== expectedPurpose) {
    throw new UnauthorizedError('Your verification session is invalid or has expired. Please sign in again.');
  }
  if (challenge.attempts >= ADMIN_CHALLENGE_MAX_ATTEMPTS) {
    await consumeChallenge(challenge.id);
    throw new AppError(
      'Too many incorrect attempts. Please start again.',
      'ADMIN_CHALLENGE_EXHAUSTED',
      401,
    );
  }

  const mfa = await findAdminMfa(challenge.userId);
  if (!mfa) {
    throw new UnauthorizedError('Your verification session is invalid or has expired. Please sign in again.');
  }
  if (mfa.lockedUntil && mfa.lockedUntil.getTime() > Date.now()) {
    throw lockedError(mfa.lockedUntil);
  }

  return { challenge, mfa, userId: challenge.userId };
}

/** The lockout response (also used by the login step). */
export function lockedError(lockedUntil: Date): AppError {
  const retryAfterSeconds = Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000));
  return new AppError(
    'Account temporarily locked due to repeated failed attempts. Try again later.',
    'ADMIN_ACCOUNT_LOCKED',
    403,
    { retryAfterSeconds },
  );
}

/**
 * Account for a failed second-factor attempt: bump the challenge counter,
 * bump the per-account OTP counter, lock the account when the budget is
 * exhausted, audit — and throw the error the caller should return.
 * NEVER includes the submitted code in any log.
 */
export async function failOtpAttempt(input: {
  ctx: ChallengeContext;
  reason: 'invalid' | 'replayed' | 'backup-invalid' | 'backup-reused';
  ip: string | null;
}): Promise<never> {
  const { ctx, reason, ip } = input;
  await recordChallengeAttempt(ctx.challenge.id);
  const { count } = await recordOtpFailure(ctx.userId);

  if (reason === 'replayed' || reason === 'backup-reused') {
    await logAdminAuthEvent(
      reason === 'replayed' ? 'admin_auth.otp.replayed' : 'admin_auth.backup.reuse_rejected',
      { userId: ctx.userId, ip, metadata: { attempts: ctx.challenge.attempts + 1 } },
    );
  } else {
    await logAdminAuthEvent('admin_auth.otp.failed', {
      userId: ctx.userId,
      ip,
      metadata: { attempts: ctx.challenge.attempts + 1, otpFailures: count },
    });
  }

  if (count >= ADMIN_OTP_MAX_FAILURES) {
    const until = await lockAdminAccount(ctx.userId);
    await logAdminAuthEvent('admin_auth.login.locked', {
      userId: ctx.userId,
      ip,
      metadata: { stage: 'otp', retryAfterSeconds: Math.ceil((until.getTime() - Date.now()) / 1000) },
    });
    throw lockedError(until);
  }

  // Generic message — indistinguishable for wrong / expired / replayed codes.
  if (ctx.challenge.attempts + 1 >= ADMIN_CHALLENGE_MAX_ATTEMPTS) {
    await consumeChallenge(ctx.challenge.id);
    throw new AppError(
      'Too many incorrect attempts. Please start again.',
      'ADMIN_CHALLENGE_EXHAUSTED',
      401,
    );
  }
  throw new UnauthorizedError('Invalid or expired verification code.');
}

/**
 * Complete authentication: issue the DB-backed admin session cookie AND a
 * short-lived access JWT for the console's existing data layer.
 *
 * The COOKIE is the durable, revocable credential (4h, DB-backed logout).
 * The JWT (15 min, no refresh token is ever issued for admins — the
 * refresh route refuses the admin role) exists only so the admin console's
 * legacy `useApiClient` pages keep working unchanged; when it expires, the
 * withAuth/withAdminGate cookie fallback keeps every API call
 * authenticated. Minted ONLY here — after both factors verified.
 */
export async function establishAdminSession(input: {
  userId: string;
  req: NextRequest;
  data?: Record<string, unknown>;
}): Promise<NextResponse> {
  const { ok } = await import('@/lib/api/envelope');
  const { getContainer } = await import('@/lib/container');
  const { token, expiresAt } = await issueAdminSession(input.userId, input.req);

  // Compatibility access token for the console's localStorage-based pages.
  const container = getContainer();
  const access = await container.auth.issueAccessToken({
    id: input.userId,
    shopId: null,
    role: 'admin',
  });

  const res = ok({
    ok: true,
    redirectUrl: '/admin',
    sessionExpiresAt: expiresAt.toISOString(),
    accessToken: access.token,
    ...(input.data ?? {}),
  });
  setAdminSessionCookie(res, token, expiresAt);
  return res;
}
