import { db } from '@/lib/db';
import { fail, handle, ok, parseSlabs } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OWNER } from '@/lib/console/guard';
import { audit } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

/** GET /api/console/pricing — price rules, addons and billing settings. */
export const GET = withConsoleAuth(async (_req, principal) => {
  return handle(async () => {
    const shop = await requireConsoleShop(principal);
    const [rules, addons] = await Promise.all([
      db.priceRule.findMany({
        where: { shopId: shop.id },
        orderBy: [{ paperSize: 'asc' }, { colorMode: 'asc' }, { sides: 'asc' }, { paperType: 'asc' }],
      }),
      db.addon.findMany({ where: { shopId: shop.id }, orderBy: { kind: 'asc' } }),
    ]);
    return ok({
      rules: rules.map((r) => ({
        id: r.id,
        paperSize: r.paperSize,
        paperType: r.paperType,
        colorMode: r.colorMode,
        sides: r.sides,
        slabs: r.slabs,
        active: r.active,
        effectiveFrom: r.effectiveFrom.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      addons: addons.map((a) => ({
        id: a.id,
        kind: a.kind,
        label: a.label,
        pricePaise: a.pricePaise,
        pricingUnit: a.pricingUnit,
        active: a.active,
      })),
      billing: {
        urgencySurchargePaise: shop.urgencySurchargePaise,
        paymentMode: shop.paymentMode,
        colorSheetBilling: shop.colorSheetBilling,
      },
    });
  });
});

type RuleInput = {
  id?: string;
  paperSize: string;
  paperType: string;
  colorMode: string;
  sides: string;
  slabs: { minPages: number; perPagePaise: number }[];
  active: boolean;
};

/** PUT /api/console/pricing — full replace of rules + addons with validation.
 * OWNER tier: pricing is financial configuration. */
export const PUT = withConsoleAuth(
  async (req, principal) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const body = (await req.json().catch(() => ({}))) as {
        rules?: RuleInput[];
        addons?: { id: string; label: string; pricePaise: number; active: boolean }[];
      };

      if (!Array.isArray(body.rules)) return fail('rules array is required');
      const seen = new Set<string>();
      for (const r of body.rules) {
        if (!r.paperSize || !r.colorMode || !r.sides) return fail('Each rule needs paperSize, colorMode and sides');
        const key = `${r.paperSize}|${r.paperType ?? 'PLAIN'}|${r.colorMode}|${r.sides}`;
        if (seen.has(key)) return fail(`Duplicate rule for ${key.replace(/\|/g, ' / ')}`);
        seen.add(key);
        const slabs = parseSlabs(r.slabs);
        if (!slabs) return fail(`Invalid slabs for ${r.paperSize} ${r.colorMode} — need ascending unique minPages and positive paise`);
        if (r.colorMode !== 'BW' && r.colorMode !== 'COLOR') return fail('colorMode must be BW or COLOR');
        if (r.sides !== 'SINGLE' && r.sides !== 'DOUBLE') return fail('sides must be SINGLE or DOUBLE');
      }

      await db.$transaction(async (tx) => {
        const keepIds = new Set<string>();
        for (const r of body.rules!) {
          const data = {
            shopId: shop.id,
            paperSize: r.paperSize.toUpperCase(),
            paperType: (r.paperType ?? 'PLAIN').toUpperCase(),
            colorMode: r.colorMode,
            sides: r.sides,
            slabs: r.slabs,
            active: r.active ?? true,
          };
          if (r.id) {
            const existing = await tx.priceRule.findFirst({ where: { id: r.id, shopId: shop.id } });
            if (existing) {
              await tx.priceRule.update({ where: { id: existing.id }, data });
              keepIds.add(existing.id);
              continue;
            }
          }
          const created = await tx.priceRule.create({ data });
          keepIds.add(created.id);
        }
        // Remove rules not in the payload (full-replace semantics) — scoped
        // to THIS shop only; other tenants' rules are never touched.
        await tx.priceRule.deleteMany({ where: { shopId: shop.id, id: { notIn: [...keepIds] } } });

        if (Array.isArray(body.addons)) {
          for (const a of body.addons) {
            if (!a.id) continue;
            const existing = await tx.addon.findFirst({ where: { id: a.id, shopId: shop.id } });
            if (!existing) continue;
            const pricePaise = Math.round(Number(a.pricePaise));
            if (!Number.isFinite(pricePaise) || pricePaise < 0 || pricePaise > 100_000) continue;
            await tx.addon.update({
              where: { id: existing.id },
              data: { label: a.label.slice(0, 60), pricePaise, active: a.active },
            });
          }
        }
      });

      await audit(shop.id, principal.userId, 'pricing.update', 'shop', shop.id, {
        rules: body.rules.length,
        addons: Array.isArray(body.addons) ? body.addons.length : 0,
      });

      return ok({ message: `Pricing saved — ${body.rules.length} rules updated.` });
    });
  },
  { minTier: TIER_OWNER, rateLimit: { limit: 30, windowSeconds: 60 } },
);
