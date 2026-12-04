import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop } from '@/lib/console/guard';
import { audit } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/console/account — the AUTHENTICATED caller's profile + shop staff
 * list. (Phase 2: previously returned the demo shop's fixed owner row to
 * anyone; now it returns the verified caller, scoped to their shop.)
 */
export const GET = withConsoleAuth(async (_req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const me = await db.user.findUnique({ where: { id: principal.userId } });
    if (!me) return fail('Account not found', 404, 'NOT_FOUND');
    const staff = await db.user.findMany({
      where: { shopId: shop.id },
      select: { id: true, name: true, email: true, role: true, lastLoginAt: true },
      orderBy: { role: 'asc' },
    });
    return ok({
      user: {
        id: me.id,
        name: me.name,
        email: me.email,
        phone: me.phone,
        role: me.role,
        lastLoginAt: me.lastLoginAt?.toISOString() ?? null,
      },
      staff,
    });
  });
});

/** PATCH /api/console/account — update the caller's OWN profile (name, phone). */
export const PATCH = withConsoleAuth(async (req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const me = await db.user.findUnique({ where: { id: principal.userId } });
    if (!me) return fail('Account not found', 404, 'NOT_FOUND');
    const body = (await req.json().catch(() => ({}))) as { name?: string; phone?: string };
    const data: { name?: string; phone?: string } = {};
    if (typeof body.name === 'string' && body.name.trim().length >= 2 && body.name.trim().length <= 60) {
      data.name = body.name.trim();
    }
    if (typeof body.phone === 'string' && body.phone.trim().length >= 6 && body.phone.trim().length <= 20) {
      data.phone = body.phone.trim();
    }
    if (Object.keys(data).length === 0) return fail('Nothing to update');
    const updated = await db.user.update({ where: { id: me.id }, data });
    await audit(shop.id, me.id, 'account.update', 'user', me.id, { fields: Object.keys(data) });
    return ok({
      user: {
        id: updated.id, name: updated.name, email: updated.email, phone: updated.phone,
        role: updated.role, lastLoginAt: updated.lastLoginAt?.toISOString() ?? null,
      },
      message: 'Profile updated.',
    });
  });
}, { rateLimit: { limit: 20, windowSeconds: 60 } });
