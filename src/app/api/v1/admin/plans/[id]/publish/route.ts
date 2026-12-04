import { type NextRequest } from 'next/server';
import { withAdminPermission, requireStepUp } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { parseEntitlements } from '@/lib/subscriptions/features';

/**
 * POST /api/v1/admin/plans/:id/publish — publish a new IMMUTABLE version
 * (Phase E.4, permission `plans.write` + STEP-UP re-auth).
 *
 * Why step-up: publishing changes the commercial terms the platform's
 * shops resolve (entitlements + prices). The permission flag proves the
 * admin may manage plans; the x-stepup-token proves the SAME human just
 * re-entered their password (Phase D.2 — a hijacked long-lived session
 * cannot silently rewrite the catalogue). requireStepUp throws
 * 403 STEP_UP_REQUIRED without it.
 *
 * What publish does (repository transaction, see catalogue.repository.ts):
 *   1. Snapshots the plan's current working copy (name/description/
 *      entitlementsJson) into the next PlanVersion (max+1; the staging row
 *      is stamped when one exists).
 *   2. Attaches the working price set — or, when none was ever set, COPIES
 *      the latest published version's active prices (price continuity: a
 *      republish without price edits keeps the price book).
 *   3. Validates the published book has an active default-region monthly
 *      price (the roadmap's free-plan rule; free publishes monthly at 0).
 *   4. Flips Plan.status → 'published'.
 *
 * GRANDFATHERING: existing subscribers keep their PlanVersion — Phase G
 * wires that (ShopSubscription.planVersionId pins the purchased version;
 * resolveEntitlementsForVersion resolves pinned terms). Phase-E resolution
 * serves the NEWEST published version to the installed base, which is a
 * no-op while the seeded catalogue mirrors the legacy map.
 *
 * Audited with before (previous latest version) and after (the new
 * version's entitlements + prices) so the version history is reconstructible
 * from the audit trail alone.
 */
export const POST = withAdminPermission<{ id: string }>(
  'plans.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    // Step-up AFTER the permission gate: a valid permission + missing proof
    // is a 403 STEP_UP_REQUIRED (the UI prompts for the password).
    await requireStepUp(req, principal.userId);

    const { id } = await ctx.params;

    const plan = await repos.plans.findPlanById(id);
    if (!plan) {
      throw new AppError(`Plan ${id} not found.`, 'NOT_FOUND', 404);
    }
    const previousLatest = await repos.plans.findLatestPublishedVersion(id);
    const cohortShopCount = await repos.shops.countBySubscriptionTier(plan.key);

    const { plan: updatedPlan, version, prices } = await repos.plans.publish(id, {
      publishedByUserId: principal.userId,
    });

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.plans.publish',
      entityType: 'plan',
      entityId: id,
      metadata: {
        key: updatedPlan.key,
        version: version.version,
        versionId: version.id,
        stepUp: true,
        /** Affected-cohort preview snapshot at publish time (UX spec §3.1:
         *  the confirmation dialog shows this count). */
        cohortShopCount,
        before: previousLatest
          ? {
              version: previousLatest.version,
              entitlements: parseEntitlements(previousLatest.entitlementsJson),
            }
          : null,
        after: {
          entitlements: parseEntitlements(version.entitlementsJson),
          prices: prices.map((p) => ({
            billingPeriod: p.billingPeriod,
            regionCode: p.regionCode,
            amountPaise: p.amountPaise,
            saleAmountPaise: p.saleAmountPaise,
            active: p.active,
          })),
        },
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({
      plan: { id: updatedPlan.id, key: updatedPlan.key, status: updatedPlan.status },
      version: {
        id: version.id,
        planId: version.planId,
        version: version.version,
        name: version.name,
        description: version.description,
        entitlements: parseEntitlements(version.entitlementsJson),
        publishedAt: version.publishedAt,
        publishedByUserId: version.publishedByUserId,
        createdAt: version.createdAt,
        prices: prices.map((p) => ({
          id: p.id,
          billingPeriod: p.billingPeriod,
          currency: p.currency,
          amountPaise: p.amountPaise,
          saleAmountPaise: p.saleAmountPaise,
          regionCode: p.regionCode,
          effectiveFrom: p.effectiveFrom,
          effectiveTo: p.effectiveTo,
          active: p.active,
        })),
      },
    });
  },
);
