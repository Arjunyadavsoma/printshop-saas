import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { withAccountLockout } from '@/lib/auth/account-lockout';
import { setRefreshCookie } from '@/lib/auth/refresh-cookie';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
});

/**
 * POST /api/v1/auth/customer/login — CUSTOMER email + password sign-in.
 *
 * The consumer twin of POST /api/v1/auth/login (shopkeepers). This route
 * ONLY reads the `CustomerAccount` table — a shopkeeper's credentials can
 * never authenticate here (they live in `User`), and a customer's
 * credentials can never authenticate on the shopkeeper route. The two
 * portals are separate products with separate identity tables (the
 * 2026-12-07 account-separation requirement).
 *
 * Google sign-in remains the primary customer path (Clerk exchange at
 * /api/v1/auth/clerk-session/customer); this endpoint is the email +
 * password path for customers without Google.
 *
 * Request:  { "email", "password" }
 * Response: { "success": true, "data": { "accessToken", "refreshToken",
 *             "role": "customer", "user": { id, email, name } } }
 *           401 INVALID_CREDENTIALS — same generic message for unknown
 *           email, wrong password, and Google-only accounts (fail-closed,
 *           no account-existence oracle).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'customer-login'), 20, 60);
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request body must be valid JSON: { "email", "password" }.',
          },
        },
        { status: 400 },
      );
    }
    const body = LoginSchema.parse(raw);
    const container = getContainer();

    // BE-003: per-ACCOUNT lockout (10 failures / 15 min → 15-min lock) +
    // progressive delay — same guard as the shopkeeper login path.
    const customer = await withAccountLockout(
      container.cache,
      'customer',
      body.email.toLowerCase(),
      () => repos.customerAccounts.verifyCredentials(body.email.toLowerCase(), body.password, container.auth),
    )
      .catch(async (cause: unknown) => {
        if ((cause as { __lockTripped?: boolean }).__lockTripped === true) {
          try {
            await repos.audit.log({
              shopId: null,
              userId: null,
              action: 'auth.account_locked',
              entityType: 'customerAccount',
              entityId: body.email.toLowerCase(),
              ip: req.headers.get('x-forwarded-for') ?? null,
              metadata: { kind: 'customer', route: '/api/v1/auth/customer/login' },
            });
          } catch { /* audit best-effort */ }
        }
        throw cause;
      })
      .then((outcome) => outcome.result);

    // Customer JWTs: role 'customer', shopId null — accepted only by
    // withCustomerAuth routes, never by shopkeeper/admin routes.
    const access = await container.auth.issueAccessToken({
      id: customer.id,
      shopId: null,
      role: 'customer',
    });
    const refresh = await container.auth.issueRefreshToken({
      id: customer.id,
      shopId: null,
      role: 'customer',
    });

    // BE-001: the refresh token ALSO travels in the HttpOnly cookie for
    // browser sessions — JavaScript can never read it (the JSON body keeps
    // it for the Android companion + non-browser clients).
    return setRefreshCookie(ok({
      accessToken: access.token,
      refreshToken: refresh.token,
      role: 'customer',
      user: { id: customer.id, email: customer.email, name: customer.name },
    }), refresh.token);
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
