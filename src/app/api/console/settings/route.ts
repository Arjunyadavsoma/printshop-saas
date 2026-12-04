import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OWNER } from '@/lib/console/guard';
import { audit } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/settings — editable shop settings. */
export const GET = withConsoleAuth(async (_req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    return ok({
      settings: {
        name: shop.name,
        address: shop.address,
        fullAddress: shop.fullAddress,
        city: shop.city,
        state: shop.state,
        pincode: shop.pincode,
        phone: shop.phone,
        upiId: shop.upiId,
        upiPayeeName: shop.upiPayeeName,
        businessHours: shop.businessHours,
        openingHours: shop.openingHours,
        description: shop.description,
        acceptingOrders: shop.acceptingOrders,
        isOpen: shop.isOpen,
        paymentMode: shop.paymentMode,
        paymentMethods: shop.paymentMethods,
        urgencySurchargePaise: shop.urgencySurchargePaise,
        scheduledOrders: shop.scheduledOrders,
        orderExpiryMinutes: shop.orderExpiryMinutes,
        timezone: shop.timezone,
        subscriptionTier: shop.subscriptionTier,
      },
      updatedAt: shop.updatedAt.toISOString(),
    });
  });
});

/** PATCH /api/console/settings — whitelisted fields only, validated.
 * OWNER tier: shop profile + payment configuration. */
export const PATCH = withConsoleAuth(
  async (req, principal) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

      const data: Record<string, unknown> = {};
      const str = (k: string, min: number, max: number) => {
        const v = body[k];
        if (typeof v === 'string' && v.trim().length >= min && v.trim().length <= max) data[k] = v.trim();
      };
      str('name', 2, 80);
      str('address', 4, 160);
      str('fullAddress', 4, 200);
      str('city', 2, 60);
      str('state', 2, 60);
      str('pincode', 4, 10);
      str('phone', 6, 20);
      str('upiId', 4, 60);
      str('upiPayeeName', 2, 80);
      str('businessHours', 4, 120);
      str('description', 0, 300);
      if (typeof body.acceptingOrders === 'boolean') data.acceptingOrders = body.acceptingOrders;
      if (typeof body.isOpen === 'boolean') data.isOpen = body.isOpen;
      if (body.paymentMode === 'UPI_THEN_PRINT' || body.paymentMode === 'PRINT_THEN_PAY' || body.paymentMode === 'BOTH') {
        data.paymentMode = body.paymentMode;
      }
      if (typeof body.urgencySurchargePaise === 'number' && body.urgencySurchargePaise >= 0 && body.urgencySurchargePaise <= 100_000) {
        data.urgencySurchargePaise = Math.round(body.urgencySurchargePaise);
      }
      if (body.openingHours && typeof body.openingHours === 'object') {
        data.openingHours = body.openingHours;
      }

      if (Object.keys(data).length === 0) return fail('No valid fields to update');
      const updated = await db.shop.update({ where: { id: shop.id }, data });
      await audit(shop.id, principal.userId, 'shop.update', 'shop', shop.id, { fields: Object.keys(data) });
      return ok({ message: 'Settings saved.', updatedAt: updated.updatedAt.toISOString() });
    });
  },
  { minTier: TIER_OWNER, rateLimit: { limit: 30, windowSeconds: 60 } },
);
