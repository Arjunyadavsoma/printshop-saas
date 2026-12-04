import { type NextRequest } from 'next/server';
import { withAdminPermission, requireStepUp } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok, created } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { assertSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import { CreateContractSchema } from '@/lib/subscriptions/promotions-schemas';
import { serializeContract } from '@/lib/subscriptions/promotions-serialize';

/**
 * Admin shop contracts (Phase F.4) — shop-specific pricing.
 *
 * GET  (permission `contracts.read`): every contract with the SHOP NAME
 * resolved (the list is cross-shop; each row is enriched in one batched
 * pass over the shops table).
 *
 * POST (permission `contracts.write` + STEP-UP): create or REPLACE a
 * shop's contract. This rewrites the shop's price of record (the resolver's
 * TOP precedence tier — contract prices beat every discount), so it is the
 * highest-risk promotion operation and demands a fresh step-up proof. The
 * commercial note is mandatory (zod) and the mutation ends the shop's
 * previous active contract transactionally (one active per shop — see the
 * repository header). Audited with before (the ended contract) and after.
 */
export const GET = withAdminPermission('contracts.read', async () => {
  await assertSubscriptionsCatalogueEnabled();

  const contracts = await repos.promotions.listContracts();
  // Batch-resolve shop names (no N+1 per row).
  const shopIds = Array.from(new Set(contracts.map((c) => c.shopId)));
  const shops = await Promise.all(shopIds.map((id) => repos.shops.findById(id)));
  const shopById = new Map(
    shops
      .filter((s): s is NonNullable<typeof s> => s !== null)
      .map((s) => [s.id, { id: s.id, name: s.name, slug: s.slug }]),
  );

  return ok({
    contracts: contracts.map((c) => serializeContract(c, shopById.get(c.shopId) ?? null)),
    total: contracts.length,
  });
});

export const POST = withAdminPermission('contracts.write', async (req: NextRequest, principal) => {
  await assertSubscriptionsCatalogueEnabled();
  // Step-up AFTER the permission gate (the same ordering as plan publish):
  // permission + proof, never proof alone.
  await requireStepUp(req, principal.userId);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new AppError(
      'Request body must be valid JSON: { "shopId", "planKey", "billingPeriod", "customPricePaise", "note" }.',
      'VALIDATION_ERROR',
      400,
    );
  }
  const body = CreateContractSchema.parse(raw);

  const shop = await repos.shops.findById(body.shopId);
  if (!shop) {
    throw new AppError(`Shop ${body.shopId} not found.`, 'NOT_FOUND', 404);
  }
  // The plan key must resolve to a published version — a contract for a
  // non-existent plan can never match a quote and would silently dead-letter.
  const plan = await repos.plans.findLatestPublishedVersionByKey(body.planKey);
  if (!plan) {
    throw new AppError(
      `Plan '${body.planKey}' does not exist or has no published version — a contract must reference a sellable plan.`,
      'PLAN_NOT_FOUND',
      404,
    );
  }

  // The shop's currently-active contract (the "before" for the audit entry).
  const previous = await repos.promotions.findActiveContract(
    body.shopId,
    body.planKey,
    body.billingPeriod,
  );

  const { endedPrevious, contract } = await repos.promotions.createContract({
    shopId: body.shopId,
    planKey: body.planKey,
    billingPeriod: body.billingPeriod,
    customPricePaise: body.customPricePaise,
    note: body.note,
    endsAt: body.endsAt ?? null,
    createdByUserId: principal.userId,
  });

  await repos.audit.log({
    shopId: body.shopId,
    userId: principal.userId,
    action: 'admin.contracts.create',
    entityType: 'shopContract',
    entityId: contract.id,
    metadata: {
      stepUp: true,
      endedPrevious,
      before: previous ? serializeContract(previous, null) : null,
      after: serializeContract(contract, { id: shop.id, name: shop.name, slug: shop.slug }),
    },
    ip: req.headers.get('x-forwarded-for') ?? null,
  });

  return created({
    contract: serializeContract(contract, { id: shop.id, name: shop.name, slug: shop.slug }),
  });
});
