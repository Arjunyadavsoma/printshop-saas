import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { parseEntitlements } from '@/lib/subscriptions/features';

/**
 * POST /api/v1/admin/plans/:id/duplicate — copy a plan as a NEW DRAFT
 * (Phase E.4, permission `plans.write`; no step-up — creating a draft
 * affects nobody until it is published, the same risk reasoning as POST
 * /plans).
 *
 * The duplicate gets a derived free key ('pro' → 'pro-copy', then
 * 'pro-copy-2', …) and starts its own version history; versions are never
 * copied (a duplicate is a new plan, not a fork of commercial history).
 * The working copy (identity + entitlements) and the source's current
 * price set (draft staging prices, else the latest published price book)
 * ARE copied so the duplicate is immediately editable and publishable —
 * this is the supported path for changing a published plan's entitlements.
 */
export const POST = withAdminPermission<{ id: string }>(
  'plans.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    const { id } = await ctx.params;

    const source = await repos.plans.findPlanById(id);
    if (!source) {
      throw new AppError(`Plan ${id} not found.`, 'NOT_FOUND', 404);
    }

    const { plan, prices } = await repos.plans.duplicate(id);

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.plans.duplicate',
      entityType: 'plan',
      entityId: plan.id,
      metadata: {
        source: { id: source.id, key: source.key, status: source.status },
        created: {
          id: plan.id,
          key: plan.key,
          name: plan.name,
          entitlements: parseEntitlements(plan.entitlementsJson),
          workingPriceCount: prices.length,
        },
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return created({
      plan: {
        id: plan.id,
        key: plan.key,
        name: plan.name,
        description: plan.description,
        status: plan.status,
        sortOrder: plan.sortOrder,
        entitlements: parseEntitlements(plan.entitlementsJson),
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt,
      },
      workingPrices: prices.map((p) => ({
        id: p.id,
        billingPeriod: p.billingPeriod,
        amountPaise: p.amountPaise,
        saleAmountPaise: p.saleAmountPaise,
        regionCode: p.regionCode,
        active: p.active,
      })),
    });
  },
);
