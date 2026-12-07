import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import QRCode from 'qrcode';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import { UnauthorizedError, ValidationError } from '@platform/core/errors';
import {
  getAuthorizedAdminEmail,
  normalizeIdentifier,
  isAuthorizedAdminIdentifier,
} from '@/lib/admin-auth/identity';
import { provisionAdminAccount } from '@/lib/admin-auth/provision';
import {
  ADMIN_CHALLENGE_TTL_SECONDS,
  ADMIN_LOGIN_MAX_FAILURES,
  clearLoginFailures,
  createAdminChallenge,
  ensureAdminMfa,
  findAdminMfaByUsername,
  lockAdminAccount,
  recordLoginFailure,
  setAdminTotpSecret,
} from '@/lib/admin-auth/store';
import { logAdminAuthEvent } from '@/lib/admin-auth/audit';
import { createAdminToken } from '@/lib/admin-auth/token';
import { generateTotpSecret, totpProvisioningUri } from '@/lib/admin-auth/totp';
import { encryptTotpSecret } from '@/lib/admin-auth/totp-cipher';
import { lockedError } from '@/lib/admin-auth/flow';

const LoginSchema = z.object({
  identifier: z.string().min(3).max(200), // email OR username
  password: z.string().min(1).max(200),
});

/**
 * POST /api/v1/admin-auth/login — STEP 1 of the admin login.
 *
 * Verifies username/email + password for the SINGLE authorized admin
 * account, then issues a short-lived pending-2FA challenge. It NEVER
 * issues an admin session — that happens only after the second factor
 * verifies (verify / verify/backup / enroll/confirm).
 *
 * Failure responses are deliberately generic and identical for: unknown
 * identifier, unauthorized identifier, wrong password, unprovisioned
 * account and missing deployment secrets — no account-existence oracle.
 * The lockout response is the only distinct one (required for the UX and
 * only reachable for the authorized identity).
 *
 * Security: IP rate limit (10/min) + per-account lockout (5 wrong
 * passwords → 15 min) + full audit trail.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const container = getContainer();
    await rateLimit(container.cache, rateKey(req, 'admin-auth-login'), 10, 60);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(
        toAppError(new ValidationError('Request body must be valid JSON: { "identifier", "password" }.')),
      );
    }
    const body = LoginSchema.parse(raw);
    const identifier = normalizeIdentifier(body.identifier);
    const ip = req.headers.get('x-forwarded-for') ?? null;

    // ── Server-side enforcement of the single authorized identity ──
    if (!isAuthorizedAdminIdentifier(identifier)) {
      await logAdminAuthEvent('admin_auth.login.failed', {
        ip,
        metadata: { stage: 'step1', reason: 'unauthorized-identity' },
      });
      throw new UnauthorizedError('Invalid identifier or password.');
    }

    // ── Idempotent provisioning from the deployment secret ──
    const provisioned = await provisionAdminAccount();
    if (provisioned.status === 'missing-secret' || provisioned.status === 'weak-secret') {
      // Fail safe, fail QUIET: the outside world sees the same generic
      // error as a wrong password. The operator diagnoses via server logs.
      container.logger.warn('admin login refused: provisioning secret missing or weak', {
        evt: 'admin_auth_provision_refused',
        status: provisioned.status,
      });
      await logAdminAuthEvent('admin_auth.login.failed', {
        ip,
        metadata: { stage: 'step1', reason: `provisioning-${provisioned.status}` },
      });
      throw new UnauthorizedError('Invalid identifier or password.');
    }

    // ── Resolve the identifier to the single admin account ──
    // An email identifier IS the authorized email; a username identifier
    // resolves through the AdminMfa alias (both map to the same account).
    let email = getAuthorizedAdminEmail();
    if (identifier.includes('@')) {
      email = identifier;
    } else {
      const mfaByUsername = await findAdminMfaByUsername(identifier);
      if (mfaByUsername) {
        const aliased = await repos.users.findById(mfaByUsername.userId);
        if (aliased) email = aliased.email;
      }
    }
    const user = await repos.users.findByEmail(email);
    if (!user || user.role !== 'admin') {
      await logAdminAuthEvent('admin_auth.login.failed', {
        ip,
        metadata: { stage: 'step1', reason: 'account-missing' },
      });
      throw new UnauthorizedError('Invalid identifier or password.');
    }

    const mfa = await ensureAdminMfa(user.id, null);

    // ── Lockout gate (before password verification) ──
    if (mfa.lockedUntil && mfa.lockedUntil.getTime() > Date.now()) {
      await logAdminAuthEvent('admin_auth.login.locked', {
        userId: user.id,
        ip,
        metadata: { stage: 'step1' },
      });
      throw lockedError(mfa.lockedUntil);
    }

    // ── Password verification (existing PBKDF2-SHA256 adapter) ──
    const passwordOk = await container.auth.verifyPassword(body.password, user.passwordHash);
    if (!passwordOk) {
      const { count } = await recordLoginFailure(user.id);
      await logAdminAuthEvent('admin_auth.login.failed', {
        userId: user.id,
        ip,
        metadata: { stage: 'step1', reason: 'wrong-password', failures: count },
      });
      if (count >= ADMIN_LOGIN_MAX_FAILURES) {
        const until = await lockAdminAccount(user.id);
        await logAdminAuthEvent('admin_auth.login.locked', {
          userId: user.id,
          ip,
          metadata: {
            stage: 'step1',
            retryAfterSeconds: Math.ceil((until.getTime() - Date.now()) / 1000),
          },
        });
        throw lockedError(until);
      }
      throw new UnauthorizedError('Invalid identifier or password.');
    }

    // Password verified — reset the failure counter.
    await clearLoginFailures(user.id);
    await repos.users.update(user.id, { lastLoginAt: new Date() } as Parameters<typeof repos.users.update>[1]);

    // ── Create the short-lived pending-2FA challenge ──
    const enrolled = mfa.enrolledAt !== null && !!mfa.totpSecretEnc;
    const purpose: 'verify' | 'enroll' = enrolled ? 'verify' : 'enroll';

    let provisioning: { otpauthUri: string; qrDataUrl: string; secret: string } | undefined;

    if (purpose === 'enroll') {
      // Fresh cryptographically random secret for THIS enrollment attempt.
      // Any previous (never-confirmed) secret is replaced — a half-finished
      // enrollment never leaves a stale secret behind.
      const secret = generateTotpSecret();
      await setAdminTotpSecret(user.id, await encryptTotpSecret(secret));
      const otpauthUri = totpProvisioningUri(secret, user.email);
      const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 320,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      provisioning = { otpauthUri, qrDataUrl, secret };
      await logAdminAuthEvent('admin_auth.enroll.started', { userId: user.id, ip });
    }

    const { token, expiresAt } = await createAdminToken({
      typ: 'admin_challenge',
      sub: user.id,
      jti: crypto.randomUUID(),
      purpose,
      ttlSeconds: ADMIN_CHALLENGE_TTL_SECONDS,
    });
    await createAdminChallenge({ userId: user.id, purpose, token, ip, expiresAt });

    await logAdminAuthEvent('admin_auth.login.success', {
      userId: user.id,
      ip,
      metadata: { stage: 'step1', mode: purpose },
    });

    return ok({
      mode: purpose,
      challengeToken: token,
      expiresIn: ADMIN_CHALLENGE_TTL_SECONDS,
      email: user.email,
      ...(provisioning ? { provisioning } : {}),
    });
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
