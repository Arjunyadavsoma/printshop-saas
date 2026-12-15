import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withCustomerAuth } from '@/lib/api/with-auth';
import { UnauthorizedError } from '@platform/core/errors';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';

const ChangePasswordSchema = z
  .object({
    oldPassword: z.string().max(200).optional().default(''),
    newPassword: z.string().min(8).max(200),
  })
  .refine((d) => d.oldPassword !== d.newPassword, {
    message: 'The new password must be different from the current password.',
    path: ['newPassword'],
  });

/**
 * POST /api/v1/customer/password — change (or first set) the signed-in
 * customer's password. Customer twin of POST /api/v1/me/password
 * (shopkeepers); until now customers could register/login/reset by
 * email but had NO in-account change-password path.
 *
 * - Account already has a password: oldPassword must verify.
 * - Google-only account (passwordHash null): oldPassword is ignored and
 *   this SETS a password, so the customer can also sign in by email.
 * - All refresh tokens are revoked, then a fresh pair is minted for the
 *   calling session (it proved knowledge of the old password / holds a
 *   valid customer session). Other devices re-login at token expiry.
 */
export const POST = withCustomerAuth(async (req: NextRequest, _ctx, principal) => {
  try {
    const body = ChangePasswordSchema.parse(await req.json().catch(() => ({})));
    const container = getContainer();
    const customer = principal.customer;

    if (customer.passwordHash) {
      const matches = await container.auth.verifyPassword(
        body.oldPassword,
        customer.passwordHash,
      );
      if (!matches) {
        throw new UnauthorizedError('The current password you entered is incorrect.');
      }
    }

    const newHash = await container.auth.hashPassword(body.newPassword);
    await repos.customerAccounts.update(customer.id, { passwordHash: newHash });

    let freshTokens: { accessToken: string; refreshToken: string } | null = null;
    try {
      const auth = container.auth;
      if (auth instanceof JwtAuthAdapter) {
        await auth.revokeAllRefreshTokensForUser(customer.id);
        const access = await auth.issueAccessToken({
          id: customer.id,
          shopId: null,
          role: 'customer',
        });
        const refresh = await auth.issueRefreshToken({
          id: customer.id,
          shopId: null,
          role: 'customer',
        });
        freshTokens = { accessToken: access.token, refreshToken: refresh.token };
      }
    } catch {
      freshTokens = null;
    }

    return ok({ changed: true, ...(freshTokens ?? {}) });
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
