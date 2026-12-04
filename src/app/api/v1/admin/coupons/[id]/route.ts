import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { PatchCouponSchema } from '@/lib/subscriptions/promotions-schemas';
import { serializeCoupon } from '@/lib/subscriptions/promotions-serialize';

/**
 * PATCH /api/v1/admin/coupons/:id (Phase F.4, permission `coupons.write`) —
 * pause/resume/edit within status rules.
 *
 * Status machine (repository-enforced): active↔paused freely (pausing is
 * the instant-kill rollback switch), →expired allowed (terminal). In-place
 * term edits are allowed while not expired — the admin tightening a live
 * coupon's caps is a legitimate commercial action. redemptionsCount is not
 * patchable (owned by the redemption transaction + expiry sweep).
 *
 * A discountType change is validated against the resulting type/value pair
 * (the stored type when only the value changes). Audited with before/after.
 */
export const PATCH = withAdminPermission<{ id: string }>(
  'coupons.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    const { id } = await ctx.params;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new AppError(
        'Request body must be valid JSON: { "status"?, "discountValue"?, … }.',
        'VALIDATION_ERROR',
        400,
      );
    }
    const body = PatchCouponSchema.parse(raw);

    const existing = await repos.promotions.findCouponById(id);
    if (!existing) {
      throw new AppError(`Coupon ${id} not found.`, 'NOT_FOUND', 404);
    }

    // Resulting type/value pair must stay within its bounds when either
    // side changes (the schema bounds the submitted side; the pair check
    // needs the stored row).
    const resultingType = body.discountType ?? existing.discountType;
    const resultingValue = body.discountValue ?? existing.discountValue;
    const max = resultingType === 'percent' ? 100 : 1_000_000_000;
    if (resultingValue < 1 || resultingValue > max) {
      throw new AppError(
        resultingType === 'percent'
          ? 'Percent discount must be an integer 1-100.'
          : 'Flat discount must be integer paise ≥ 1 (₹1 or more).',
        'VALIDATION_ERROR',
        400,
      );
    }

    const { before, after } = await repos.promotions.patchCoupon(id, {
      description: body.description,
      status: body.status,
      discountType: body.discountType,
      discountValue: body.discountValue,
      maxRedemptions: body.maxRedemptions,
      perShopLimit: body.perShopLimit,
      appliesToPlanKeys: body.appliesToPlanKeys,
      appliesToPeriods: body.appliesToPeriods,
      regionCode: body.regionCode,
      validFrom: body.validFrom,
      validUntil: body.validUntil,
      minAmountPaise: body.minAmountPaise,
    });

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.coupons.update',
      entityType: 'coupon',
      entityId: id,
      metadata: {
        code: after.code,
        before: serializeCoupon(before),
        after: serializeCoupon(after),
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({ coupon: serializeCoupon(after) });
  },
);
