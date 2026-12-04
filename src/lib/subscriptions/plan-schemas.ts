import { z } from 'zod';
import { BOOLEAN_FEATURE_KEYS, type BooleanFeatureKey } from './features';

/**
 * Shared zod schemas for the admin plan-catalogue routes (Phase E.4).
 *
 * One module because every route validates the SAME shapes (entitlements,
 * prices, plan identity) — duplicating zod definitions across six route
 * files is how a "monthly required" rule ends up enforced on one route and
 * not another. Money is INTEGER PAISE everywhere (z.number().int(); floats
 * are rejected at the boundary, never rounded). Every object is `.strict()`
 * so unknown fields fail loudly instead of silently dropping.
 */

/** Billing periods the catalogue sells (Deliverable 5 §3; prepaid terms are
 * Phase F/G — adding them here is a schema + registry change, not a route
 * change). */
export const BILLING_PERIODS = ['monthly', 'quarterly', 'half_yearly', 'yearly'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];

/** Boolean feature keys straight from the registry (single source). */
const BooleanFeatureSchema = z.enum(
  BOOLEAN_FEATURE_KEYS as [BooleanFeatureKey, ...BooleanFeatureKey[]],
);

/** Plan key: lowercase slug. Must stay compatible with
 * Shop.subscriptionTier values for the big four ('free'|'starter'|'pro'|
 * 'enterprise') but any new slug is valid — the catalogue is N plans. */
export const PlanKeySchema = z
  .string()
  .trim()
  .min(2, 'Plan key must be at least 2 characters')
  .max(40)
  .regex(/^[a-z][a-z0-9_-]*$/, 'Plan key must be a lowercase slug (letters, digits, -, _)');

/** The feature/quota map (Plan.entitlementsJson wire shape). */
export const EntitlementsSchema = z
  .object({
    features: z.array(BooleanFeatureSchema).max(20, 'Too many feature keys'),
    quotas: z
      .object({
        maxDevices: z.number().int().min(1).max(100_000).nullable(),
        maxPrinters: z.number().int().min(1).max(100_000).nullable(),
        maxStaffUsers: z.number().int().min(1).max(100_000).nullable(),
      })
      .strict(),
  })
  .strict();

/** One price-book row (integer paise; sale ≤ list enforced here so the
 * invariant can never reach the repository). */
export const PriceInputSchema = z
  .object({
    billingPeriod: z.enum(BILLING_PERIODS),
    amountPaise: z.number().int().min(0).max(1_000_000_000),
    saleAmountPaise: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
    regionCode: z.string().trim().max(32).nullable().optional(),
    effectiveFrom: z.coerce.date().nullable().optional(),
    effectiveTo: z.coerce.date().nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(
    (p) => p.saleAmountPaise == null || p.saleAmountPaise <= p.amountPaise,
    { message: 'Sale price (paise) must be ≤ list price — a higher sale is a disguised hike', path: ['saleAmountPaise'] },
  );

/** POST /plans body. */
export const CreatePlanSchema = z
  .object({
    key: PlanKeySchema,
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(500).nullable().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    entitlements: EntitlementsSchema.optional(),
  })
  .strict();

/** PATCH /plans/:id body — every field optional, but at least one required
 * (an empty patch is a client bug, not a no-op success). */
export const PatchPlanSchema = z
  .object({
    key: PlanKeySchema.optional(),
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    entitlements: EntitlementsSchema.optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'Patch body must contain at least one field' });

/** POST /plans/:id/prices body. `mode: 'replace'` swaps the whole working
 * set; `'add'` upserts the submitted rows by (billingPeriod, regionCode). */
export const PricesSchema = z
  .object({
    mode: z.enum(['replace', 'add']).default('replace'),
    prices: z.array(PriceInputSchema).min(1).max(50),
  })
  .strict();

/** Price identity key for dedupe within one submission + 'add' merging. */
export function priceIdentity(p: { billingPeriod: string; regionCode?: string | null }): string {
  return `${p.billingPeriod}|${p.regionCode ?? ''}`;
}

/**
 * The roadmap's free-plan rule: a publishable price book must contain an
 * ACTIVE default-region (regionCode null) MONTHLY row — free plans publish
 * monthly at 0. Enforced on every working-set mutation AND at publish (the
 * repo's final backstop), so an admin can never save the catalogue into an
 * unpublishable state by accident.
 */
export function hasActiveDefaultMonthly(
  prices: Array<{ billingPeriod: string; regionCode?: string | null; active?: boolean }>,
): boolean {
  return prices.some(
    (p) => p.billingPeriod === 'monthly' && (p.active ?? true) && (p.regionCode ?? null) === null,
  );
}

export type CreatePlanInput = z.infer<typeof CreatePlanSchema>;
export type PatchPlanInput = z.infer<typeof PatchPlanSchema>;
export type PricesInput = z.infer<typeof PricesSchema>;
export type PriceRowInput = z.infer<typeof PriceInputSchema>;
