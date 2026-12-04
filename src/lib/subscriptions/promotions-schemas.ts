import { z } from 'zod';
import { BILLING_PERIODS, PlanKeySchema } from './plan-schemas';

/**
 * Shared zod schemas for the Phase-F pricing & promotions surface — the
 * admin routes (coupons / campaigns / contracts) and the shopkeeper quote
 * route validate the SAME shapes through this module, mirroring how
 * plan-schemas.ts serves the Phase-E plan routes.
 *
 * Invariants enforced HERE so they can never reach the repository:
 *   - integer paise everywhere (z.number().int(); floats rejected at the
 *     boundary, never rounded);
 *   - coupon codes are UPPERCASE A-Z0-9 (storage + lookup normalize with the
 *     same rule, so case never creates a second coupon);
 *   - region codes are stored/compared UPPERCASE (v1 convention: the shop's
 *     verified state name, uppercased — see resolve-price.ts);
 *   - discount value bounds per type (percent 1-100; flat paise ≥ 1);
 *   - `.strict()` objects so unknown fields fail loudly.
 */

// ── Coupon codes ─────────────────────────────────────────────────────────

/** Minimum length for a coupon code — short codes are enumerable. */
export const COUPON_CODE_MIN_LENGTH = 6;

/**
 * Normalize a coupon code the way it is STORED and LOOKED UP: trim +
 * uppercase. Every read path (resolver, admin lookup) and every write path
 * (create) applies this, so 'save20' and 'SAVE20' are the same coupon and
 * can never both exist.
 */
export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Coupon code: high-entropy admin-generated, uppercase alphanumeric + - _ */
export const CouponCodeSchema = z
  .string()
  .trim()
  .transform(normalizeCouponCode)
  .refine((c) => c.length >= COUPON_CODE_MIN_LENGTH, {
    message: `Coupon code must be at least ${COUPON_CODE_MIN_LENGTH} characters (high-entropy — short codes are enumerable)`,
  })
  .refine((c) => /^[A-Z0-9_-]+$/.test(c), {
    message: 'Coupon code may only contain A-Z, 0-9, - and _',
  });

// ── Region codes ─────────────────────────────────────────────────────────

/** Region codes are stored/compared UPPERCASE (v1: shop state, uppercased). */
export function normalizeRegionCode(raw: string): string {
  return raw.trim().toUpperCase();
}

const RegionCodeSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .transform(normalizeRegionCode);

// ── Discount shapes ──────────────────────────────────────────────────────

export const DISCOUNT_TYPES = ['percent', 'flat_paise'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

/** Discount value bound check per type (percent 1-100; flat paise 1..1e9). */
export function discountValueBound(type: DiscountType) {
  return type === 'percent'
    ? z.number().int().min(1).max(100)
    : z.number().int().min(1).max(1_000_000_000);
}

/** Refine helper: validates discountValue against discountType on an object
 * carrying both fields. Shared by coupons and auto campaigns. */
function discountPair<T extends { discountType: DiscountType; discountValue: number }>(
  body: T,
  ctx: z.RefinementCtx,
): void {
  const max = body.discountType === 'percent' ? 100 : 1_000_000_000;
  if (body.discountValue < 1 || body.discountValue > max) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['discountValue'],
      message:
        body.discountType === 'percent'
          ? 'Percent discount must be an integer 1-100'
          : 'Flat discount must be integer paise ≥ 1 (₹1 or more)',
    });
  }
}

// ── Coupons ──────────────────────────────────────────────────────────────

/** Plan-key eligibility list (JSON array in storage; array on the wire). */
const PlanKeysSchema = z.array(PlanKeySchema).min(1).max(50);

/** Billing-period eligibility list. */
const PeriodsSchema = z.enum(BILLING_PERIODS).array().min(1).max(4);

/** POST /admin/coupons body. */
export const CreateCouponSchema = z
  .object({
    code: CouponCodeSchema,
    description: z.string().trim().max(500).nullable().optional(),
    campaignId: z.string().uuid().nullable().optional(),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: z.number().int(),
    maxRedemptions: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
    perShopLimit: z.number().int().min(1).max(1000).default(1),
    appliesToPlanKeys: PlanKeysSchema.nullable().optional(),
    appliesToPeriods: PeriodsSchema.nullable().optional(),
    regionCode: RegionCodeSchema.nullable().optional(),
    validFrom: z.coerce.date().nullable().optional(),
    validUntil: z.coerce.date().nullable().optional(),
    minAmountPaise: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
    status: z.enum(['active', 'paused']).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    discountPair(b, ctx);
    if (
      b.validFrom instanceof Date &&
      b.validUntil instanceof Date &&
      b.validUntil.getTime() <= b.validFrom.getTime()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['validUntil'],
        message: 'validUntil must be after validFrom',
      });
    }
  });

/**
 * PATCH /admin/coupons/:id body — every field optional (status flips +
 * in-place edits within the rules). Edits that would rewrite redemption
 * HISTORY (redemptionsCount) are not accepted; the counter is owned by the
 * redemption transaction and the expiry sweep.
 */
export const PatchCouponSchema = z
  .object({
    description: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['active', 'paused', 'expired']).optional(),
    discountType: z.enum(DISCOUNT_TYPES).optional(),
    discountValue: z.number().int().optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
    perShopLimit: z.number().int().min(1).max(1000).optional(),
    appliesToPlanKeys: PlanKeysSchema.nullable().optional(),
    appliesToPeriods: PeriodsSchema.nullable().optional(),
    regionCode: RegionCodeSchema.nullable().optional(),
    validFrom: z.coerce.date().nullable().optional(),
    validUntil: z.coerce.date().nullable().optional(),
    minAmountPaise: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, {
    message: 'Patch body must contain at least one field',
  })
  .superRefine((b, ctx) => {
    if (b.discountType !== undefined || b.discountValue !== undefined) {
      // Validate the POST-pair result: the patched type/value combination.
      const type = b.discountType; // may be undefined → checked in the route against the stored row
      if (type !== undefined) {
        discountPair(
          {
            discountType: type,
            discountValue: b.discountValue ?? (type === 'percent' ? 1 : 1),
          },
          ctx,
        );
      } else if (b.discountValue !== undefined) {
        // Type comes from the stored row — bound-check permissively here;
        // the route re-validates the pair against the stored type.
        if (b.discountValue < 1 || b.discountValue > 1_000_000_000) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['discountValue'],
            message: 'Discount value must be a positive integer',
          });
        }
      }
    }
  });

// ── Campaigns ────────────────────────────────────────────────────────────

/** POST /admin/campaigns body (auto_discount campaigns carry the discount). */
export const CreateCampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).nullable().optional(),
    // Phase F builds the auto_discount editor; coupon_campaign campaigns are
    // created implicitly by linking coupons (campaignId) — the admin may
    // still create one here for grouping/marketing metadata.
    type: z.enum(['auto_discount', 'coupon_campaign']).default('auto_discount'),
    status: z.enum(['draft', 'active', 'paused']).optional(),
    priority: z.number().int().min(0).max(10_000).default(100),
    discountType: z.enum(DISCOUNT_TYPES).nullable().optional(),
    discountValue: z.number().int().nullable().optional(),
    startsAt: z.coerce.date().nullable().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    regionCode: RegionCodeSchema.nullable().optional(),
    appliesToNewSubscribersOnly: z.boolean().optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.type === 'auto_discount') {
      // The discount lives on the campaign row for auto campaigns.
      if (b.discountType == null || b.discountValue == null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['discountType'],
          message:
            'auto_discount campaigns require discountType + discountValue (coupon campaigns get their discount from member coupons)',
        });
      } else {
        discountPair(
          { discountType: b.discountType, discountValue: b.discountValue },
          ctx,
        );
      }
    }
    if (
      b.startsAt instanceof Date &&
      b.endsAt instanceof Date &&
      b.endsAt.getTime() <= b.startsAt.getTime()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'endsAt must be after startsAt',
      });
    }
  });

/**
 * PATCH /admin/campaigns/:id body — status flips + editable metadata.
 * Status machine (enforced in the repository):
 *   draft  → active | paused        (activate is high-risk: step-up)
 *   active → paused                 (instant kill — the rollback switch)
 *   paused → active | ended         (re-activate also demands step-up)
 *   ended  → (terminal — create a new campaign instead)
 */
export const PatchCampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['draft', 'active', 'paused', 'ended']).optional(),
    priority: z.number().int().min(0).max(10_000).optional(),
    discountType: z.enum(DISCOUNT_TYPES).nullable().optional(),
    discountValue: z.number().int().nullable().optional(),
    startsAt: z.coerce.date().nullable().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    regionCode: RegionCodeSchema.nullable().optional(),
    appliesToNewSubscribersOnly: z.boolean().optional(),
    maxRedemptions: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, {
    message: 'Patch body must contain at least one field',
  })
  .superRefine((b, ctx) => {
    if (b.discountType !== undefined || b.discountValue !== undefined) {
      const type = b.discountType;
      if (type != null && b.discountValue != null) {
        discountPair({ discountType: type, discountValue: b.discountValue }, ctx);
      }
    }
  });

// ── Shop contracts ───────────────────────────────────────────────────────

/** POST /admin/contracts body — the shop-specific price (step-up gated). */
export const CreateContractSchema = z
  .object({
    shopId: z.string().min(1),
    planKey: PlanKeySchema,
    billingPeriod: z.enum(BILLING_PERIODS),
    customPricePaise: z.number().int().min(0).max(1_000_000_000),
    note: z.string().trim().min(3, 'A commercial note/reason is mandatory for shop contracts').max(500),
    endsAt: z.coerce.date().nullable().optional(),
  })
  .strict();

/** PATCH /admin/contracts/:id body — end a contract (or adjust its window). */
export const PatchContractSchema = z
  .object({
    status: z.enum(['ended']),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, {
    message: 'Patch body must contain at least one field',
  });

// ── Shopkeeper quote ─────────────────────────────────────────────────────

/** Query params of GET /shops/me/subscription/quote (validated manually —
 * GET query strings don't round-trip zod .strict() objects the way JSON
 * bodies do, but the shapes live here so both surfaces share one module). */
export const QuoteQuerySchema = z
  .object({
    plan: PlanKeySchema,
    period: z.enum(BILLING_PERIODS),
    coupon: CouponCodeSchema.optional(),
  })
  .strict();

export type CreateCouponInput = z.infer<typeof CreateCouponSchema>;
export type PatchCouponInput = z.infer<typeof PatchCouponSchema>;
export type CreateCampaignInput = z.infer<typeof CreateCampaignSchema>;
export type PatchCampaignInput = z.infer<typeof PatchCampaignSchema>;
export type CreateContractInput = z.infer<typeof CreateContractSchema>;
export type PatchContractInput = z.infer<typeof PatchContractSchema>;
export type QuoteQueryInput = z.infer<typeof QuoteQuerySchema>;
