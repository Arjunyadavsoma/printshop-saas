import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import {
  PricesSchema,
  priceIdentity,
  hasActiveDefaultMonthly,
  type PriceRowInput,
} from '@/lib/subscriptions/plan-schemas';
import type { PriceInput } from '@/lib/subscriptions/catalogue.repository';

/**
 * POST /api/v1/admin/plans/:id/prices — edit the plan's WORKING price set
 * (Phase E.4, permission `plans.write`; no step-up — working prices affect
 * nobody until publish, matching the draft-edit risk class).
 *
 * Body: { mode: 'replace' | 'add', prices: [...] }. 'replace' swaps the
 * whole working set; 'add' upserts rows by (billingPeriod, regionCode).
 *
 * Validation (shared schemas + route-level set checks):
 *   - integer paise only (floats rejected by zod, never rounded);
 *   - billingPeriod ∈ monthly|quarterly|half_yearly|yearly;
 *   - saleAmountPaise ≤ amountPaise (schema-level);
 *   - at most ONE row per (billingPeriod, regionCode) in the resulting set;
 *   - the RESULTING set must contain an active default-region monthly row
 *     (the roadmap's free-plan rule — every plan needs a monthly price,
 *     free's is 0) so the working set is always publishable.
 *
 * Published versions' price rows are untouchable by construction: the
 * repository's replace only matches rows on the plan's DRAFT STAGING
 * version (a different planVersionId from every published version's rows).
 */
export const POST = withAdminPermission<{ id: string }>(
  'plans.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    const { id } = await ctx.params;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new AppError(
        'Request body must be valid JSON: { "mode": "replace"|"add", "prices": [...] }.',
        'VALIDATION_ERROR',
        400,
      );
    }
    const body = PricesSchema.parse(raw);

    const plan = await repos.plans.findPlanById(id);
    if (!plan) {
      throw new AppError(`Plan ${id} not found.`, 'NOT_FOUND', 404);
    }

    // No duplicate (billingPeriod, regionCode) rows within the submission.
    const seen = new Set<string>();
    for (const p of body.prices) {
      const identity = priceIdentity(p);
      if (seen.has(identity)) {
        throw new AppError(
          `Duplicate price row for billingPeriod '${p.billingPeriod}'${
            p.regionCode ? ` region '${p.regionCode}'` : ' (default region)'
          } — one row per period × region.`,
          'PLAN_PRICE_DUPLICATE',
          400,
        );
      }
      seen.add(identity);
    }

    // Compute the resulting working set for the chosen mode.
    const toRepoPrice = (p: PriceRowInput): PriceInput => ({
      billingPeriod: p.billingPeriod,
      amountPaise: p.amountPaise,
      saleAmountPaise: p.saleAmountPaise ?? null,
      regionCode: p.regionCode ?? null,
      effectiveFrom: p.effectiveFrom ?? null,
      effectiveTo: p.effectiveTo ?? null,
      active: p.active ?? true,
    });

    let resulting: PriceInput[];
    if (body.mode === 'add') {
      // Upsert by identity: submitted rows win over the current working set.
      const current = await repos.plans.listWorkingPrices(id);
      const byIdentity = new Map<string, PriceInput>();
      for (const c of current) {
        byIdentity.set(priceIdentity(c), {
          billingPeriod: c.billingPeriod,
          amountPaise: c.amountPaise,
          saleAmountPaise: c.saleAmountPaise,
          regionCode: c.regionCode,
          effectiveFrom: c.effectiveFrom,
          effectiveTo: c.effectiveTo,
          active: c.active,
        });
      }
      for (const p of body.prices) {
        byIdentity.set(priceIdentity(p), toRepoPrice(p));
      }
      resulting = [...byIdentity.values()];
    } else {
      resulting = body.prices.map(toRepoPrice);
    }

    // The roadmap's free-plan rule on the RESULTING set: an active
    // default-region monthly price must survive the edit (the repository
    // re-checks at publish time as the final backstop).
    if (!hasActiveDefaultMonthly(resulting)) {
      throw new AppError(
        'The working price set must include an active default-region monthly price (free plans publish monthly at 0).',
        'PLAN_PRICE_MONTHLY_REQUIRED',
        400,
      );
    }

    const before = await repos.plans.listWorkingPrices(id);
    const prices = await repos.plans.replaceWorkingPrices(id, resulting);

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.plans.prices',
      entityType: 'plan',
      entityId: id,
      metadata: {
        key: plan.key,
        mode: body.mode,
        before: before.map((p) => ({
          billingPeriod: p.billingPeriod,
          regionCode: p.regionCode,
          amountPaise: p.amountPaise,
          saleAmountPaise: p.saleAmountPaise,
          active: p.active,
        })),
        after: prices.map((p) => ({
          billingPeriod: p.billingPeriod,
          regionCode: p.regionCode,
          amountPaise: p.amountPaise,
          saleAmountPaise: p.saleAmountPaise,
          active: p.active,
        })),
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({
      planId: id,
      mode: body.mode,
      workingPrices: prices.map((p) => ({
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
      })),
    });
  },
);
