import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { createHash, timingSafeEqual } from 'node:crypto';
import { withAdminAuth } from '@/lib/admin/permissions';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError, UnauthorizedError } from '@platform/core/errors';

const ReauthSchema = z.object({
  password: z.string().min(1).max(200),
});

/**
 * POST /api/v1/admin/reauth — step-up re-authentication (Phase D.2).
 *
 * The admin re-enters their password; on success the response carries a
 * short-lived (15 min) signed step-up token. High-risk operations (Phase E
 * plan publish, destructive admin ops) require that token in the
 * `x-stepup-token` header — verified by requireStepUp() in
 * src/lib/admin/permissions.ts.
 *
 * Why a fresh password proof helps: an admin access token lives 15 minutes
 * and refreshes silently for up to 30 days. A hijacked session therefore
 * has long-lived READ/MUTATE powers, but it cannot prove knowledge of the
 * password — the step-up gate turns "high-risk operation" into something
 * the thief can't perform without the secret, and its short TTL keeps the
 * re-proving frequent (05-ADMIN-UX-SPEC §5: "password confirm within a
 * short window").
 *
 * The token is STATELESS by design: nothing is stored, revocation is TTL
 * expiry (15 min). Acceptable because (a) the damage window is short,
 * (b) every operation that consumes a step-up proof is itself audited with
 * the admin's identity, and (c) a DB-backed revocation list would add a
 * write on the hot path for marginal benefit.
 *
 * Authorization: admin ROLE only (withAdminAuth — no specific permission:
 * re-proving identity is the authorization itself; the downstream route
 * still checks the operation's permission). Tight per-user rate limit
 * (10/min) because this endpoint VERIFIES A PASSWORD — brute-force surface
 * must be far below the guard's default mutation budget.
 */
export const POST = withAdminAuth(
  async (req: NextRequest, principal) => {
    // Malformed / missing JSON must be a 400 VALIDATION_ERROR, not a 500
    // (same defensive pattern as the login route).
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new AppError(
        'Request body must be valid JSON: { "password": "…" }.',
        'VALIDATION_ERROR',
        400,
      );
    }
    const body = ReauthSchema.parse(raw);

    const container = getContainer();
    const ip = req.headers.get('x-forwarded-for') ?? null;

    // ── Password verification against the CURRENT credential mechanism ──
    //
    // The platform admin is env-credential based (ADMIN_EMAIL/ADMIN_PASSWORD):
    // the User row's passwordHash is a RANDOM value nobody knows (H1 fix —
    // the env password is never persisted). So the env credentials are
    // checked FIRST and constant-time; only a non-env admin (future
    // DB-credential admins) falls through to the passwordHash verify.
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;
    const isEnvAdmin =
      !!adminEmail &&
      !!adminPassword &&
      principal.email.toLowerCase() === adminEmail.toLowerCase();

    let verified = false;
    if (isEnvAdmin) {
      verified = timingSafeStringEqual(body.password, adminPassword);
    } else {
      // Future DB-credential admins: PBKDF2 verify via the auth adapter
      // (constant-time key compare inside the adapter).
      verified = await container.auth.verifyPassword(
        body.password,
        principal.user.passwordHash,
      );
    }

    if (!verified) {
      // Security-relevant failure — audit it (best-effort, never throws)
      // so repeated attempts are visible in the admin audit trail the
      // spec's §5 requires. Same generic message as login: no oracle about
      // WHICH check failed.
      await repos.audit.log({
        shopId: null,
        userId: principal.userId,
        action: 'admin.reauth.failed',
        entityType: 'user',
        entityId: principal.userId,
        metadata: { route: req.nextUrl.pathname, credentialSource: isEnvAdmin ? 'env' : 'hash' },
        ip,
      });
      throw new UnauthorizedError('Invalid password');
    }

    // ── Mint the step-up proof ──
    // Fail-closed when the adapter cannot mint step-up tokens (e.g. a test
    // double): a missing capability must degrade into "high-risk ops are
    // unavailable", never "skip the proof".
    if (typeof container.auth.issueAdminStepUpToken !== 'function') {
      throw new AppError(
        'Step-up re-authentication is not available on this deployment — high-risk operations are disabled.',
        'STEP_UP_UNAVAILABLE',
        403,
      );
    }
    const { token, claims } = await container.auth.issueAdminStepUpToken({
      id: principal.userId,
      role: 'admin',
    });

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.reauth.success',
      entityType: 'user',
      entityId: principal.userId,
      metadata: { expiresAt: new Date(claims.exp * 1000).toISOString() },
      ip,
    });

    return ok({
      stepUpToken: token,
      tokenType: 'admin_stepup',
      // Absolute epoch seconds — the client can show a countdown without
      // trusting its own clock for the decision (server re-verifies exp).
      expiresAt: claims.exp,
      expiresIn: claims.exp - claims.iat,
    });
  },
  // Password-verification endpoint: much tighter than the guard's default
  // mutation budget (60/min) — 10 attempts/min/user is plenty for a human
  // typing their password and starves scripted guessing.
  { rateLimit: { limit: 10, windowSeconds: 60 } },
);

/**
 * Constant-time string comparison — identical helper to the login route's
 * (and access-check's): both sides are hashed to fixed 32-byte SHA-256
 * digests, so `crypto.timingSafeEqual` never throws on length mismatch and
 * no length/timing oracle exists.
 */
function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}
