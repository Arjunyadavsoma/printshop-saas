import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { PatchContractSchema } from '@/lib/subscriptions/promotions-schemas';
import { serializeContract } from '@/lib/subscriptions/promotions-serialize';

/**
 * PATCH /api/v1/admin/contracts/:id (Phase F.4, permission
 * `contracts.write`) — END a contract (the rollback path for shop-specific
 * pricing: status → 'ended' ends it immediately; the resolver stops
 * matching it and the shop falls back to catalogue + campaign/coupon
 * pricing). No step-up: like campaign pausing, removing a custom price is
 * the direction of LESS commercial exposure and must stay frictionless
 * (the roadmap's instant rollback requirement); CREATING/replacing a
 * contract keeps the step-up gate on the POST route.
 */
export const PATCH = withAdminPermission<{ id: string }>(
  'contracts.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    const { id } = await ctx.params;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new AppError(
        'Request body must be valid JSON: { "status": "ended", "note"? }.',
        'VALIDATION_ERROR',
        400,
      );
    }
    const body = PatchContractSchema.parse(raw);

    const existing = await repos.promotions.findContractById(id);
    if (!existing) {
      throw new AppError(`ShopContract ${id} not found.`, 'NOT_FOUND', 404);
    }

    const ended = await repos.promotions.endContract(id, body.note);

    await repos.audit.log({
      shopId: ended.shopId,
      userId: principal.userId,
      action: 'admin.contracts.end',
      entityType: 'shopContract',
      entityId: id,
      metadata: {
        before: serializeContract(existing, null),
        after: serializeContract(ended, null),
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({ contract: serializeContract(ended, null) });
  },
);
