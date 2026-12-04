import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { parseEntitlements } from '@/lib/subscriptions/features';
import { CreatePlanSchema } from '@/lib/subscriptions/plan-schemas';
import type { PlanPriceRow, PlanVersionRow } from '@/lib/subscriptions/catalogue.repository';

/**
 * Admin plan catalogue (Phase E.4) — GET list + POST create-draft.
 *
 * Both routes are gated on the SUBSCRIPTIONS_ENABLED platform flag (503
 * when explicitly false — the roadmap's rollback switch; entitlement
 * RESOLUTION is unaffected and keeps its legacy fallback).
 *
 * GET (permission `plans.read`): every plan with its full version history
 * (published versions + their immutable price books), the WORKING price set
 * (draft staging rows — what the next publish will snapshot), the parsed
 * entitlements, and the COHORT count (how many shops currently map to the
 * plan key via Shop.subscriptionTier — the affected-cohort preview the UX
 * spec's publish confirmation shows).
 *
 * POST (permission `plans.write`): create a draft plan. The key must be a
 * lowercase slug; uniqueness is the DB constraint surfaced as a clean 409.
 */

/** Serialize a price row (integer paise pass through verbatim — never
 * formatted, never floated, so the admin UI and the future quote API see
 * the exact stored values). */
function serializePrice(p: PlanPriceRow) {
  return {
    id: p.id,
    planVersionId: p.planVersionId,
    currency: p.currency,
    billingPeriod: p.billingPeriod,
    amountPaise: p.amountPaise,
    saleAmountPaise: p.saleAmountPaise,
    regionCode: p.regionCode,
    effectiveFrom: p.effectiveFrom,
    effectiveTo: p.effectiveTo,
    active: p.active,
    createdAt: p.createdAt,
  };
}

export const GET = withAdminPermission('plans.read', async () => {
  await assertSubscriptionsCatalogueEnabled();

  const plans = await repos.plans.listPlans();
  const planPayloads = await Promise.all(
    plans.map(async (plan) => {
      const [versions, workingPrices, cohortShopCount] = await Promise.all([
        repos.plans.listVersions(plan.id),
        repos.plans.listWorkingPrices(plan.id),
        repos.shops.countBySubscriptionTier(plan.key),
      ]);
      const serializeVersion = (v: PlanVersionRow) => ({
        id: v.id,
        version: v.version,
        name: v.name,
        description: v.description,
        entitlements: parseEntitlements(v.entitlementsJson),
        publishedAt: v.publishedAt,
        publishedByUserId: v.publishedByUserId,
        createdAt: v.createdAt,
      });
      const published = versions.filter((v) => v.publishedAt !== null);
      const latestPublished = published[0] ?? null; // list is version-desc
      const pricesByLatest = latestPublished
        ? await repos.plans.listPrices(latestPublished.id)
        : [];

      return {
        id: plan.id,
        key: plan.key,
        name: plan.name,
        description: plan.description,
        status: plan.status,
        sortOrder: plan.sortOrder,
        // Parsed defensively — a corrupt blob surfaces as the empty set,
        // never as a 500 on the whole list.
        entitlements: parseEntitlements(plan.entitlementsJson),
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt,
        /** How many shops map to this plan key today (the cohort preview). */
        cohortShopCount,
        /** Latest PUBLISHED version (what resolution serves). */
        latestVersion: latestPublished
          ? {
              ...serializeVersion(latestPublished),
              prices: pricesByLatest.map(serializePrice),
            }
          : null,
        /** The working price set for the NEXT publish (draft staging rows;
         *  empty when the admin never set working prices — publish then
         *  carries the latest published prices forward). */
        workingPrices: workingPrices.map(serializePrice),
        /** Full version history, newest first, with each published
         *  version's immutable price book. */
        versions: await Promise.all(
          versions.map(async (v) => ({
            ...serializeVersion(v),
            prices: (await repos.plans.listPrices(v.id)).map(serializePrice),
          })),
        ),
      };
    }),
  );

  return ok({ plans: planPayloads, total: planPayloads.length });
});

export const POST = withAdminPermission('plans.write', async (req: NextRequest, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "key": "…", "name": "…", … }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = CreatePlanSchema.parse(raw);

  // Clean 409 on key collision (the DB unique is the race backstop).
  const existing = await repos.plans.findPlanByKey(body.key);
  if (existing) {
    throw new AppError(
      `A plan with key '${body.key}' already exists.`,
      'PLAN_KEY_CONFLICT',
      409,
    );
  }

  const plan = await repos.plans.createDraft({
    key: body.key,
    name: body.name,
    description: body.description ?? null,
    entitlements: body.entitlements,
    sortOrder: body.sortOrder,
  });

  await repos.audit.log({
    shopId: null,
    userId: principal.userId,
    action: 'admin.plans.create',
    entityType: 'plan',
    entityId: plan.id,
    metadata: {
      key: plan.key,
      name: plan.name,
      entitlements: parseEntitlements(plan.entitlementsJson),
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
  });
});
