import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { getConsoleShop, getConsoleOwner, audit } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/account — signed-in operator profile. */
export async function GET() {
  return handle(async () => {
    const shop = await getConsoleShop();
    const owner = await getConsoleOwner(shop.id);
    const staff = await db.user.findMany({
      where: { shopId: shop.id },
      select: { id: true, name: true, email: true, role: true, lastLoginAt: true },
      orderBy: { role: 'asc' },
    });
    if (!owner) return fail('Owner account not found', 404);
    return ok({
      user: {
        id: owner.id,
        name: owner.name,
        email: owner.email,
        phone: owner.phone,
        role: owner.role,
        lastLoginAt: owner.lastLoginAt?.toISOString() ?? null,
      },
      staff,
    });
  });
}

/** PATCH /api/console/account — update own profile (name, phone). */
export async function PATCH(req: Request) {
  return handle(async () => {
    const shop = await getConsoleShop();
    const owner = await getConsoleOwner(shop.id);
    if (!owner) return fail('Owner account not found', 404);
    const body = (await req.json().catch(() => ({}))) as { name?: string; phone?: string };
    const data: { name?: string; phone?: string } = {};
    if (typeof body.name === 'string' && body.name.trim().length >= 2 && body.name.trim().length <= 60) {
      data.name = body.name.trim();
    }
    if (typeof body.phone === 'string' && body.phone.trim().length >= 6 && body.phone.trim().length <= 20) {
      data.phone = body.phone.trim();
    }
    if (Object.keys(data).length === 0) return fail('Nothing to update');
    const updated = await db.user.update({ where: { id: owner.id }, data });
    await audit(shop.id, owner.id, 'account.update', 'user', owner.id, { fields: Object.keys(data) });
    return ok({
      user: {
        id: updated.id, name: updated.name, email: updated.email, phone: updated.phone,
        role: updated.role, lastLoginAt: updated.lastLoginAt?.toISOString() ?? null,
      },
      message: 'Profile updated.',
    });
  });
}
