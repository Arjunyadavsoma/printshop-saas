import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { withRateLimit } from '@/lib/api/with-auth';
import { UnauthorizedError } from '@platform/core/errors';
import { isUniqueConstraintError } from '@/lib/db/is-unique-constraint-error';

/**
 * POST /api/v1/devices/push-token — FCM push-token registration.
 *
 * Called by BOTH Android apps (consumer + shopkeeper) whenever the FCM SDK
 * mints or rotates a registration token, so the backend can later fan out
 * push notifications (order status for consumers, new-job alerts for
 * shopkeepers) to the right installs.
 *
 * AUTH — either identity system is accepted, whichever the app holds a JWT
 * for:
 *   - a shop-side JWT (owner/staff/admin, same principal resolution as
 *     withAuth on the /shops/me routes: user reload + stale-shop-scope
 *     rejection) — the shopkeeper app on login. Records shopId + role.
 *   - a customer JWT (role 'customer', minted by the customer exchange
 *     route, no shop scope — same resolution as withCustomerAuth). Records
 *     userId = CustomerAccount.id, shopId = null.
 *
 * There is no single withAuth-style wrapper that accepts both user JWTs and
 * customer JWTs (the two identity systems are deliberately separate — see
 * with-auth.ts), so the bearer token is resolved here the same way
 * /api/v1/s/[slug]/orders resolves an optional customer JWT — except that
 * here a valid principal of EITHER kind is REQUIRED (401 otherwise).
 *
 * UPSERT — `token` is the unique key (one row per app install). A duplicate
 * registration (app update, re-login, role switch on the same install)
 * updates appVersion/userId/shopId/role/lastSeenAt in place. `lastSeenAt`
 * doubles as the registration heartbeat: a stale-token sweep can prune
 * installs that have not re-registered within FCM's rotation window.
 */

const PushTokenSchema = z.object({
  // FCM registration tokens are ~152-176 chars; 16 is the defensive floor.
  token: z.string().min(16).max(512),
  platform: z.enum(['android', 'ios', 'web']),
  // Which of the two Android apps is registering.
  app: z.enum(['consumer', 'shopkeeper']),
  appVersion: z.string().max(40).optional(),
  deviceName: z.string().max(120).optional(),
});

/** The verified caller of either identity kind. */
interface PushTokenPrincipal {
  /** User.id (shop-side JWT) or CustomerAccount.id (customer JWT). */
  userId: string;
  /** The shop when a shopkeeper app registers; null for the consumer app. */
  shopId: string | null;
  /** 'customer' for consumer registrations; the UserRole otherwise. */
  role: string;
}

/**
 * Resolve the bearer credential into either principal kind. Mirrors the
 * verification semantics of withAuth / withCustomerAuth (with-auth.ts) so a
 * forged role claim, stale shop scope, or deleted principal is rejected the
 * same way those wrappers reject it.
 */
async function resolvePrincipal(req: NextRequest): Promise<PushTokenPrincipal> {
  const container = getContainer();
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new UnauthorizedError('Missing bearer token');

  const claims = await container.auth.verifyAccessToken(token);
  if (!claims) throw new UnauthorizedError('Invalid or expired token');

  if (claims.role === 'customer') {
    // Customer JWT: never carries a shop scope; a token that does is not a
    // customer token, whatever its role claim says (withCustomerAuth rule).
    if (claims.shopId !== null) {
      throw new UnauthorizedError('Token shop scope is stale');
    }
    const customer = await repos.customerAccounts.findById(claims.sub);
    if (!customer) throw new UnauthorizedError('Customer no longer exists');
    return { userId: customer.id, shopId: null, role: 'customer' };
  }

  // Shop-side JWT (owner/staff/admin): reload the user (withAuth rule — the
  // JWT alone is never trusted) and reject a stale shop scope so a token
  // from before a shop reassignment cannot register against the old shop.
  const user = await repos.users.findById(claims.sub);
  if (!user) throw new UnauthorizedError('User no longer exists');
  if (claims.shopId !== user.shopId) {
    throw new UnauthorizedError('Token shop scope is stale');
  }
  return { userId: user.id, shopId: user.shopId, role: user.role };
}

export const POST = withRateLimit('push-token', 20, 60, async (req: NextRequest) => {
  try {
    const body = PushTokenSchema.parse(await req.json());
    const principal = await resolvePrincipal(req);

    const db = getContainer().db;
    const now = new Date();

    // Upsert keyed on the token's UNIQUE index. On duplicate: refresh the
    // identity linkage + app version and bump lastSeenAt (the re-registration
    // heartbeat). platform/app/deviceName are install properties that do not
    // change between registrations of the same token.
    const existing = await db.findOne<{ id: string }>('pushToken', { token: body.token });
    if (existing) {
      await db.update('pushToken', { id: existing.id }, {
        appVersion: body.appVersion ?? null,
        userId: principal.userId,
        shopId: principal.shopId,
        role: principal.role,
        lastSeenAt: now,
      });
      return ok({ registered: true });
    }

    try {
      await db.insert('pushToken', {
        id: crypto.randomUUID(),
        token: body.token,
        platform: body.platform,
        app: body.app,
        appVersion: body.appVersion ?? null,
        deviceName: body.deviceName ?? null,
        userId: principal.userId,
        shopId: principal.shopId,
        role: principal.role,
        createdAt: now,
        updatedAt: now,
        lastSeenAt: now,
      });
    } catch (cause) {
      // Two installs minting the same token raced the findOne -> insert gap;
      // the loser converts its insert into the duplicate-registration update.
      if (!isUniqueConstraintError(cause)) throw cause;
      await db.update('pushToken', { token: body.token }, {
        appVersion: body.appVersion ?? null,
        userId: principal.userId,
        shopId: principal.shopId,
        role: principal.role,
        lastSeenAt: now,
      });
    }

    return ok({ registered: true });
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
