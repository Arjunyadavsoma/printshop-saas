import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import { UnauthorizedError } from '@platform/core/errors';
import { isAuthorizedAdminIdentifier } from '@/lib/admin-auth/identity';
import { logAdminAuthEvent } from '@/lib/admin-auth/audit';
import { withAccountLockout } from '@/lib/auth/account-lockout';
import { setRefreshCookie } from '@/lib/auth/refresh-cookie';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'login'), 20, 60);
    // Malformed / missing JSON must be a 400 VALIDATION_ERROR, not a 500: a
    // client that posts an empty body (or a proxy that strips it) previously
    // crashed `req.json()` with an unhandled SyntaxError and surfaced as a
    // server error, which looks like "login is broken" on the client side.
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON: { "email", "password" }.' } },
        { status: 400 },
      );
    }
    const body = LoginSchema.parse(raw);
    const container = getContainer();

    // H-2 fix: normalise the email to lowercase before lookup. Previously
    // the lookup was case-sensitive (Postgres `=` on a text column is
    // case-sensitive by default), so a user who registered as
    // `User@Example.com` could NOT log in as `user@example.com`. The user
    // repository ALSO lowercases on findByEmail/verifyCredentials
    // (defense-in-depth), but lowercasing here keeps the admin-path
    // comparison and the audit log consistent with the canonical form.
    body.email = body.email.toLowerCase();

    // ── Admin identity rejection (2FA enforcement) ───────────────────
    // Platform admins authenticate ONLY through the dedicated two-step
    // flow (/api/v1/admin-auth/*): password + mandatory Microsoft
    // Authenticator TOTP. The old password-only env-admin branch that
    // issued an admin JWT from this route was REMOVED — password-only
    // admin access is now impossible. Any admin identity attempting this
    // endpoint (customer/shopkeeper login) gets the same GENERIC error as
    // an unknown account: no existence oracle.
    if (isAuthorizedAdminIdentifier(body.email)) {
      await logAdminAuthEvent('admin_auth.legacy_rejected', {
        ip: req.headers.get('x-forwarded-for') ?? null,
        metadata: { route: '/api/v1/auth/login', stage: 'pre-lookup' },
      });
      throw new UnauthorizedError('Invalid email or password');
    }

    // Normal user login (shop owner or operator).
    // BE-003: per-ACCOUNT lockout (10 failures / 15 min → 15-min lock) +
    // progressive delay — the IP rate limit alone could not stop stuffing
    // across IPs. The lock trip is audited via the generic audit trail.
    const user = await withAccountLockout(
      container.cache,
      'shop',
      body.email,
      () => repos.users.verifyCredentials(body.email, body.password, container.auth),
    )
      .catch(async (cause: unknown) => {
        if ((cause as { __lockTripped?: boolean }).__lockTripped === true) {
          try {
            await repos.audit.log({
              shopId: null,
              userId: null,
              action: 'auth.account_locked',
              entityType: 'user',
              entityId: body.email,
              ip: req.headers.get('x-forwarded-for') ?? null,
              metadata: { kind: 'shop', route: '/api/v1/auth/login' },
            });
          } catch { /* audit best-effort */ }
        }
        throw cause;
      })
      .then((outcome) => outcome.result);
    // Admin-flagged rows are never usable on the shared login — the admin
    // console requires the 2FA cookie session.
    if (user.isAdmin === true || user.role === 'admin') {
      await logAdminAuthEvent('admin_auth.legacy_rejected', {
        userId: user.id,
        ip: req.headers.get('x-forwarded-for') ?? null,
        metadata: { route: '/api/v1/auth/login', stage: 'post-verify' },
      });
      throw new UnauthorizedError('Invalid email or password');
    }
    // Admin rows were already rejected above — a surviving caller without a
    // shop scope is a misconfigured account, not a login target.
    if (!user.shopId) {
      throw new UnauthorizedError('No shop associated with this account');
    }

    const access = await container.auth.issueAccessToken({ id: user.id, shopId: user.shopId, role: user.role });
    const refresh = await container.auth.issueRefreshToken({ id: user.id, shopId: user.shopId, role: user.role });

    await repos.audit.log({
      shopId: user.shopId, userId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id,
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    // BE-001: the refresh token ALSO travels in the HttpOnly cookie for
    // browser sessions — JavaScript can never read it (the JSON body keeps
    // it for the Android companion + non-browser clients).
    return setRefreshCookie(ok({
      accessToken: access.token, refreshToken: refresh.token,
      expiresIn: access.claims.exp - access.claims.iat,
      user: { id: user.id, email: user.email, role: user.role, shopId: user.shopId },
    }), refresh.token);
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
