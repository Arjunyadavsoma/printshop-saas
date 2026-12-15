import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withCustomerAuth } from '@/lib/api/with-auth';

/**
 * GET /api/v1/customer/me — the signed-in customer's profile.
 * PATCH /api/v1/customer/me — update the display name / phone the
 * checkout form prefills. Email is the Google identity and is never
 * editable here (it follows the Clerk account).
 *
 * Both guarded by `withCustomerAuth`: only a JWT minted by the customer
 * exchange route (`role: 'customer'`) is accepted. A shopkeeper JWT is
 * rejected — a shopkeeper's profile lives on the shopkeeper side.
 *
 * `googleLinked` is derived from the stored Clerk id (`clerkId != null`):
 * customer accounts are created by Google sign-in, but a legacy
 * email+password sign-in (POST /api/v1/auth/login, role 'customer') can
 * also mint a customer JWT for an account that never linked Google.
 * The profile page shows this so the customer can tell at a glance how
 * their account is secured. Boolean only — the Clerk id itself is never
 * exposed to the client.
 */

const PatchSchema = z.object({
  name: z.string().trim().max(120).optional().nullable(),
  phone: z
    .string()
    .regex(/^\d{10}$/, 'Enter a 10-digit Indian mobile number')
    .optional()
    .nullable(),
});

function toPublic(customer: { id: string; email: string; name: string | null; phone: string | null; clerkId: string | null; passwordHash?: string | null; createdAt: Date }) {
  return {
    id: customer.id,
    email: customer.email,
    name: customer.name,
    phone: customer.phone,
    googleLinked: customer.clerkId != null,
    hasPassword: customer.passwordHash != null,
    createdAt: customer.createdAt.toISOString(),
  };
}

export const GET = withCustomerAuth(async (_req, _ctx, principal) => {
  try {
    return ok(toPublic(principal.customer));
  } catch (cause) {
    return fail(toAppError(cause));
  }
});

export const PATCH = withCustomerAuth(async (req: NextRequest, _ctx, principal) => {
  try {
    const body = PatchSchema.parse(await req.json());
    const patch: { name?: string | null; phone?: string | null } = {};
    if (body.name !== undefined) patch.name = body.name === '' ? null : body.name;
    if (body.phone !== undefined) patch.phone = body.phone;
    const updated = await repos.customerAccounts.update(principal.customerId, patch);
    return ok(toPublic(updated));
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
