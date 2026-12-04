import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';

/**
 * GET /api/v1/companion/pricing — device-token-authed (READ-ONLY).
 *
 * The Windows Pricing & services screen's data source: the shop's ACTIVE
 * price rules (paper size/type × color × sides with per-page slabs) and
 * ACTIVE addons. Read-only by contract — editing pricing is a shopkeeper
 * action on the web dashboard (versioned, authorized); the Windows screen
 * displays what customers are charged and says where editing lives.
 *
 * Wire shape mirrors the repositories' rows (dates ISO-serialized) so the
 * client maps them with one code path.
 */
export const GET = withDeviceAuth(async (_req, _ctx, { shopId }) => {
  // activeForShop: ACTIVE rows only — the pricing a customer is charged
  // right now. Inactive/historical rules stay off the device surface.
  const [rules, addons] = await Promise.all([
    repos.priceRules.activeForShop(shopId),
    repos.addons.activeForShop(shopId),
  ]);

  return ok({
    pricing: {
      rules: rules.map((r) => ({
        id: r.id,
        paperSize: r.paperSize,
        paperType: r.paperType,
        colorMode: r.colorMode,
        sides: r.sides,
        slabs: r.slabs,
        effectiveFrom: r.effectiveFrom instanceof Date ? r.effectiveFrom.toISOString() : String(r.effectiveFrom),
      })),
      addons: addons.map((a) => ({
        id: a.id,
        kind: a.kind,
        label: a.label,
        pricePaise: a.pricePaise,
        pricingUnit: a.pricingUnit,
      })),
    },
  });
});
