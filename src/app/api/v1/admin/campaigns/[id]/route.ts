import { type NextRequest } from 'next/server';
import { withAdminPermission, requireStepUp } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { PatchCampaignSchema } from '@/lib/subscriptions/promotions-schemas';
import { serializeCampaign } from '@/lib/subscriptions/promotions-serialize';

/**
 * PATCH /api/v1/admin/campaigns/:id (Phase F.4, permission
 * `campaigns.write`) — status flips + metadata edits.
 *
 * STEP-UP POLICY (the asymmetry is deliberate):
 *   - status → 'active' (ACTIVATION, from draft or paused) demands a fresh
 *     x-stepup-token: activating an auto_discount campaign changes prices
 *     for every matching shop INSTANTLY — a hijacked long-lived admin
 *     session must not be able to do that silently.
 *   - status → 'paused' (the rollback switch) is deliberately frictionless:
 *     the roadmap requires campaigns to be disable-able INSTANTLY, so
 *     pausing must never be blocked behind a password prompt. Same for
 *     'ended' (terminal retirement).
 *
 * Status machine (repository-enforced): draft→active|paused, active→paused,
 * paused→active|ended, ended→terminal. Discount edits are refused while
 * active (pause → edit → re-activate, which re-enters the step-up chain).
 */
export const PATCH = withAdminPermission<{ id: string }>(
  'campaigns.write',
  async (req: NextRequest, principal, ctx) => {
    await assertSubscriptionsCatalogueEnabled();
    const { id } = await ctx.params;

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      throw new AppError(
        'Request body must be valid JSON: { "status"?, "priority"?, … }.',
        'VALIDATION_ERROR',
        400,
      );
    }
    const body = PatchCampaignSchema.parse(raw);

    const existing = await repos.promotions.findCampaignById(id);
    if (!existing) {
      throw new AppError(`Campaign ${id} not found.`, 'NOT_FOUND', 404);
    }

    // Step-up: ONLY for activation (draft/paused → active). Checked BEFORE
    // the mutation; requireStepUp throws 403 STEP_UP_REQUIRED without it.
    const isActivation =
      body.status === 'active' && existing.status !== 'active';
    if (isActivation) {
      await requireStepUp(req, principal.userId);
    }

    // Resulting discount pair bound-check (mirrors the coupon PATCH route).
    if (body.discountType !== undefined || body.discountValue !== undefined) {
      const resultingType = body.discountType ?? existing.discountType;
      const resultingValue = body.discountValue ?? existing.discountValue;
      if (resultingType !== null && resultingValue !== null) {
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
      }
    }

    const { before, after } = await repos.promotions.patchCampaign(id, {
      name: body.name,
      description: body.description,
      status: body.status,
      priority: body.priority,
      discountType: body.discountType,
      discountValue: body.discountValue,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      regionCode: body.regionCode,
      appliesToNewSubscribersOnly: body.appliesToNewSubscribersOnly,
      maxRedemptions: body.maxRedemptions,
    });

    await repos.audit.log({
      shopId: null,
      userId: principal.userId,
      action: 'admin.campaigns.update',
      entityType: 'promotionCampaign',
      entityId: id,
      metadata: {
        name: after.name,
        stepUp: isActivation,
        before: serializeCampaign(before),
        after: serializeCampaign(after),
      },
      ip: req.headers.get('x-forwarded-for') ?? null,
    });

    return ok({ campaign: serializeCampaign(after) });
  },
);
