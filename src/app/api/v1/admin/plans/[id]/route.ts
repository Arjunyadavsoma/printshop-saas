import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { parseEntitlements } from '@/lib/subscriptions/features';
import { PatchPlanSchema } from '@/lib/subscriptions/plan-schemas';

/**
 * PATCH /api/v1/admin/plans/:id — edit a plan's DRAFT working copy
 * (Phase E.4, permission `plans.write`).
 *
 * DRAFT PLANS ONLY: the repository refuses (409 PLAN_NOT_DRAFT) once a plan
 * is published or archived. This is the task's immutability rule at the
 * plan level — a published plan's working copy is locked so it can never
 * silently diverge from the version its subscribers bought; the supported
 * path for content changes on a published plan is duplicate-as-draft →
 * edit → publish (a fresh key + version history), while price changes for
 * the SAME plan key go through POST /prices (the working price set) and
 * publish (a new version snapshotting it).
 *
 * Key edits are allowed ONLY while draft: nothing resolves through a plan
 * without a published version, so renaming a draft is safe. On a published
 * plan the key is the installed base's mapping anchor and PATCH is refused
 * wholesale anyway.
 */
export const PATCH = withAdminPermission<{ id: string }>(
  'plans.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    const { id } = await ctx.params;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new AppError(
        'Request body must be valid JSON: { "name"?, "key"?, "description"?, "sortOrder"?, "entitlements"? }.',
        'VALIDATION_ERROR',
        400,
      );
    }
    const body = PatchPlanSchema.parse(raw);

    // Pre-check the target so a missing plan 404s BEFORE a key-conflict 409
    // (error specificity matters to the editor UI).
    const plan = await repos.plans.findPlanById(id);
    if (!plan) {
      throw new AppError(`Plan ${id} not found.`, 'NOT_FOUND', 404);
    }
    if (body.key !== undefined && body.key !== plan.key) {
      const clash = await repos.plans.findPlanByKey(body.key);
      if (clash) {
        throw new AppError(
          `A plan with key '${body.key}' already exists.`,
          'PLAN_KEY_CONFLICT',
          409,
        );
      }
    }

    // Draft-only enforcement lives in the repository (single chokepoint —
    // the seed, future scripts and every route inherit it); a non-draft
    // plan throws 409 PLAN_NOT_DRAFT from here on.
    const updated = await repos.plans.updateDraft(id, {
      key: body.key,
      name: body.name,
      description: body.description,
      sortOrder: body.sortOrder,
      entitlements: body.entitlements,
    });

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.plans.update',
      entityType: 'plan',
      entityId: id,
      metadata: {
        key: updated.key,
        before: {
          key: plan.key,
          name: plan.name,
          description: plan.description,
          sortOrder: plan.sortOrder,
          entitlements: parseEntitlements(plan.entitlementsJson),
        },
        after: {
          key: updated.key,
          name: updated.name,
          description: updated.description,
          sortOrder: updated.sortOrder,
          entitlements: parseEntitlements(updated.entitlementsJson),
        },
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({
      plan: {
        id: updated.id,
        key: updated.key,
        name: updated.name,
        description: updated.description,
        status: updated.status,
        sortOrder: updated.sortOrder,
        entitlements: parseEntitlements(updated.entitlementsJson),
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      },
    });
  },
);
