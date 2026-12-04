import { type NextRequest } from 'next/server';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { CreateCampaignSchema } from '@/lib/subscriptions/promotions-schemas';
import { serializeCampaign } from '@/lib/subscriptions/promotions-serialize';

/**
 * Admin promotion campaigns (Phase F.4).
 *
 * GET  (permission `campaigns.read`): every campaign, priority-ordered.
 * POST (permission `campaigns.write`): create a campaign. auto_discount
 * campaigns REQUIRE discountType+discountValue (they carry the discount);
 * coupon_campaign campaigns carry only the window/targeting — their member
 * coupons bring the discount.
 *
 * Creating a campaign as ACTIVE directly is allowed (the schema accepts
 * status) but the UI creates drafts and activates via the PATCH route's
 * step-up-gated flip — activating an auto campaign changes prices for every
 * matching shop instantly, which is exactly the risk class step-up exists
 * for.
 */
export const GET = withAdminPermission('campaigns.read', async () => {
  await assertSubscriptionsCatalogueEnabled();

  const campaigns = await repos.promotions.listCampaigns();
  return ok({
    campaigns: campaigns.map(serializeCampaign),
    total: campaigns.length,
  });
});

export const POST = withAdminPermission('campaigns.write', async (req: NextRequest, principal) => {
  await assertSubscriptionsCatalogueEnabled();

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "name", "type", "discountType", "discountValue", … }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = CreateCampaignSchema.parse(raw);

  const campaign = await repos.promotions.createCampaign({
    name: body.name,
    description: body.description ?? null,
    type: body.type,
    status: body.status ?? 'draft',
    priority: body.priority,
    discountType: body.discountType ?? null,
    discountValue: body.discountValue ?? null,
    startsAt: body.startsAt ?? null,
    endsAt: body.endsAt ?? null,
    regionCode: body.regionCode ?? null,
    appliesToNewSubscribersOnly: body.appliesToNewSubscribersOnly ?? false,
    maxRedemptions: body.maxRedemptions ?? null,
  });

  await repos.audit.log({
    shopId: null,
    userId: principal.userId,
    action: 'admin.campaigns.create',
    entityType: 'promotionCampaign',
    entityId: campaign.id,
    metadata: {
      name: campaign.name,
      before: null,
      after: serializeCampaign(campaign),
    },
    ip: req.headers.get('x-forwarded-for') ?? null,
  });

  return created({ campaign: serializeCampaign(campaign) });
});
