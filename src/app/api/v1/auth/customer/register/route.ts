import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { rateLimit, rateKey } from '@/lib/api/rate-limit';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { setRefreshCookie } from '@/lib/auth/refresh-cookie';

const RegisterSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().email(),
  phone: z
    .string()
    .trim()
    .regex(/^(\+91)?[6-9]\d{9}$/, 'Enter a valid Indian mobile number')
    .optional()
    .or(z.literal('')),
  password: z.string().min(8).max(200), // BE-002: strength checked below (schema floor kept for legacy parsing)
});

/**
 * POST /api/v1/auth/customer/register — CUSTOMER email + password signup.
 *
 * Creates a `CustomerAccount` row (the consumer identity table) — never a
 * `User` row. The consumer signup page previously prefilled the
 * SHOPKEEPER registration wizard, which combined the two account types;
 * this endpoint is the consumer's own signup path (2026-12-07
 * account-separation requirement).
 *
 * If the email already exists as a customer account the route returns a
 * 400 with a clear "already have an account" message (sign-in hint), not
 * a raw unique-constraint error. If the email exists only as a
 * SHOKEEPER (User) account that is irrelevant here — the tables are
 * independent; a shopkeeper can additionally create a customer account
 * with the same email without either flow touching the other.
 *
 * Request:  { "name", "email", "phone"?, "password" }
 * Response: 201 { "success": true, "data": { "accessToken",
 *             "refreshToken", "role": "customer", "user": {...} } }
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await rateLimit(getContainer().cache, rateKey(req, 'customer-register'), 10, 60);
    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request body must be valid JSON: { "name", "email", "password" }.',
          },
        },
        { status: 400 },
      );
    }
    const body = RegisterSchema.parse(raw);
    const container = getContainer();

    // BE-002: server-side password policy (min 10 chars, 2 character
    // classes, common/breached list).
    {
      const policy = validatePasswordStrength(body.password);
      if (!policy.ok) {
        return NextResponse.json(
          { success: false, error: { code: 'VALIDATION_ERROR', message: policy.reason ?? 'Password does not meet the policy.' } },
          { status: 400 },
        );
      }
    }

    const customer = await repos.customerAccounts.createWithPassword(
      {
        email: body.email.toLowerCase(),
        password: body.password,
        name: body.name,
        phone: body.phone ? body.phone.replace(/[\s-]/g, '') : null,
      },
      container.auth,
    );

    // Sign the customer in immediately — signup completes into a session,
    // the same UX as the Google path (sign-in IS the signup).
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
    return setRefreshCookie(
      NextResponse.json(
        {
          success: true,
          data: {
            accessToken: access.token,
            refreshToken: refresh.token,
            role: 'customer',
            user: { id: customer.id, email: customer.email, name: customer.name },
          },
        },
        { status: 201 },
      ),
      refresh.token,
    );
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
