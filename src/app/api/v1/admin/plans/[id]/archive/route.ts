import { type NextRequest } from 'next/server';
import { withAdminPermission, requireStepUp } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';

/**
 * POST /api/v1/admin/plans/:id/archive — retire a plan from sale
 * (Phase E.4, permission `plans.write` + STEP-UP re-auth).
 *
 * A STATUS FLIP ONLY: published versions and their price books remain
 * intact and keep RESOLVING (grandfathering — shops already mapped to the
 * key keep their entitlements; an archived plan just stops being offered,
 * which is what Phase G's checkout will honor). The repository refuses to
 * re-publish an archived plan.
 *
 * Step-up gated like publish because archiving removes a plan from sale —
 * the inverse commercial lever, same risk class. The audit entry records
 * the cohort size at archive time so the operator's decision is reviewable
 * against "how many shops were on this key when it was retired".
 */
export const POST = withAdminPermission<{ id: string }>(
  'plans.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    await requireStepUp(req, principal.userId);

    const { id } = await ctx.params;

    const plan = await repos.plans.findPlanById(id);
    if (!plan) {
      throw new AppError(`Plan ${id} not found.`, 'NOT_FOUND', 404);
    }
    const cohortShopCount = await repos.shops.countBySubscriptionTier(plan.key);

    const archived = await repos.plans.archive(id);

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.plans.archive',
      entityType: 'plan',
      entityId: id,
      metadata: {
        key: archived.key,
        stepUp: true,
        before: { status: plan.status },
        after: { status: archived.status },
        /** Shops still mapped to this key at archive time (kept resolving). */
        cohortShopCount,
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({
      plan: {
        id: archived.id,
        key: archived.key,
        status: archived.status,
        // Honest provenance: what remains readable after the flip.
        publishedVersionsRemain: true,
      },
    });
  },
);
