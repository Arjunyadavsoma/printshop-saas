import { BaseRepository } from '@/lib/repositories/base.repository';
import { AppError, NotFoundError } from '@platform/core/errors';

/**
 * Promotions repository (Phase F) — PromotionCampaign / Coupon /
 * CouponRedemption / ShopContract / PriceQuoteSnapshot over the generic
 * adapter ('promotionCampaign' / 'coupon' / 'couponRedemption' /
 * 'shopContract' / 'priceQuoteSnapshot' tables; the Prisma delegate mapping
 * is first-letter-lowercased model names).
 *
 * ── THE RACE-SAFE REDEMPTION CORE (payments-core discipline) ────────────
 * `persistQuoteSnapshot` is the ONLY path that mints a coupon discount, and
 * it runs inside ONE adapter transaction:
 *
 *   1. perShopLimit counting query (live CouponRedemption rows for the
 *      (coupon, shop) pair) — rejected BEFORE any write when at the limit;
 *   2. conditional counter bump on the Coupon row —
 *        UPDATE coupon SET redemptionsCount = redemptionsCount + 1
 *        WHERE id = $1 AND (maxRedemptions IS NULL OR redemptionsCount < max)
 *      expressed through the generic adapter as an `{ increment: 1 }` patch
 *      with an `OR: [{ maxRedemptions: null }, { redemptionsCount: { lt: max } }]`
 *      guard. A ZERO-row result means the cap was hit concurrently →
 *      COUPON_LIMIT_REACHED, transaction rolled back. This is the same
 *      conditional-update + affected-rows discipline as the payment
 *      lifecycle core (READ COMMITTED; the guard is evaluated atomically
 *      with the increment inside the single UPDATE statement, so two
 *      concurrent redeemers cannot both pass an n-1<max guard);
 *   3. the same guarded bump on the owning campaign's counter (if any);
 *   4. INSERT CouponRedemption(couponId, shopId) — the database's
 *      UNIQUE(couponId, shopId) arbitrates the double-redemption race: of
 *      two concurrent quotes for the same coupon+shop exactly ONE insert
 *      commits; the loser violates the constraint and maps to
 *      COUPON_NOT_ELIGIBLE (with the transaction rolling back its already-
 *      committed-in-tx counter bump from steps 2–3);
 *   5. INSERT PriceQuoteSnapshot — the persisted price of record.
 *
 * Staleness note (documented trade-off, same as the payments core): the cap
 * value used in step 2's guard is read moments earlier (resolver → persist
 * call window). An admin CHANGING maxRedemptions exactly while a redemption
 * is in flight can be arbitraged by one redemption; the guard still prevents
 * every form of systematic cap bypass (repeat quoting, concurrent quoting).
 *
 * ── WHY REDemption IS COUNTED AT SNAPSHOT TIME, NOT CHECKOUT ───────────
 * The coupon budget is consumed when the DISCOUNT IS QUOTED (the snapshot is
 * the price of record), not when payment succeeds. This prevents the
 * cap-bypass where a shop quotes many times (each quote locking the
 * discounted price) and only then picks which to pay. The cost: an abandoned
 * quote would permanently burn budget. That is why snapshots EXPIRE (24h)
 * and why `sweepExpiredQuoteSnapshots` releases unconsumed redemptions:
 * it deletes the redemption row (freeing the per-shop slot) and decrements
 * the coupon/campaign counters (freeing the global budget). Phase G's
 * checkout consumes a snapshot BEFORE expiry; a consumed redemption carries
 * orderId != null and is never released.
 *
 * ── ONE ACTIVE ShopContract PER SHOP ────────────────────────────────────
 * A partial UNIQUE("shopId") WHERE status='active' is not expressible in
 * Prisma (it would surface as unresolvable drift on every migrate diff), so
 * `createContract` enforces the invariant transactionally: conditionally end
 * every currently-active contract for the shop, then insert the new one.
 * Residual race: two CONCURRENT createContract calls for the same shop can
 * both pass the end-previous step (each sees the other's insert only after
 * commit) and leave two active rows — mitigated three ways: creation is
 * admin-only + step-up-gated (single trusted actor in practice), the
 * resolver deterministically picks the NEWEST active row when more than one
 * exists (createdAt desc), and a future phase may relax the Prisma schema
 * constraint set to add the partial index. Documented, not hidden.
 */

// ── Row types ────────────────────────────────────────────────────────────

export interface CampaignRow {
  id: string;
  name: string;
  description: string | null;
  type: string; // auto_discount | coupon_campaign
  status: string; // draft | active | paused | ended
  priority: number;
  discountType: string | null; // percent | flat_paise (required for auto_discount)
  discountValue: number | null;
  startsAt: Date | null;
  endsAt: Date | null;
  regionCode: string | null;
  appliesToNewSubscribersOnly: boolean;
  maxRedemptions: number | null;
  redemptionsCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CouponRow {
  id: string;
  campaignId: string | null;
  code: string; // stored UPPERCASE
  description: string | null;
  status: string; // active | paused | expired
  discountType: string; // percent | flat_paise
  discountValue: number;
  maxRedemptions: number | null;
  redemptionsCount: number;
  perShopLimit: number;
  appliesToPlanKeys: string | null; // JSON array of plan keys
  appliesToPeriods: string | null; // JSON array of billing periods
  regionCode: string | null;
  validFrom: Date | null;
  validUntil: Date | null;
  minAmountPaise: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CouponRedemptionRow {
  id: string;
  couponId: string;
  shopId: string;
  orderId: string | null;
  redeemedAt: Date;
}

export interface ShopContractRow {
  id: string;
  shopId: string;
  planKey: string;
  billingPeriod: string;
  customPricePaise: number;
  currency: string;
  status: string; // active | ended
  startsAt: Date;
  endsAt: Date | null;
  note: string | null;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PriceQuoteSnapshotRow {
  id: string;
  shopId: string;
  planKey: string;
  billingPeriod: string;
  planVersionId: string;
  currency: string;
  regionCode: string | null;
  listPaise: number;
  discountPaise: number;
  finalPaise: number;
  applied: string; // contract | campaign | coupon | none
  couponId: string | null;
  campaignId: string | null;
  contractId: string | null;
  breakdownJson: string;
  expiresAt: Date;
  createdAt: Date;
}

// ── Helpers ──────────────────────────────────────────────────────────────

/** Coerce a Date | ISO string | null to epoch ms (defensive: the generic
 * adapter returns Date on Prisma, but JSON-serialized rows carry strings). */
export function asTime(v: Date | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

/**
 * Detect a database unique-constraint violation across providers: Prisma
 * raises P2002, PostgreSQL/pg raises 23505, and defensive string matching
 * covers adapter-wrapped rethrows. Used to map the redemption-race loser to
 * its eligibility error instead of a generic 500.
 */
export function isUniqueViolation(cause: unknown): boolean {
  const code = (cause as { code?: string } | null)?.code;
  if (code === 'P2002' || code === '23505') return true;
  const msg = cause instanceof Error ? cause.message : String(cause ?? '');
  return /unique constraint/i.test(msg);
}

/** Parse a JSON string-array column defensively; null/invalid → null (= all). */
function parseStringArray(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    const items = v.filter((x): x is string => typeof x === 'string');
    return items.length > 0 ? items : null;
  } catch {
    return null;
  }
}

/** Window filter fragment: (from IS NULL OR from <= now) AND (until IS NULL
 * OR until >= now). Expressed with Prisma-style nested OR so it runs on the
 * Prisma provider AND the in-memory adapter (both support nested operators). */
function windowFilter(fromKey: string, toKey: string, now: Date) {
  return {
    AND: [
      { OR: [{ [fromKey]: null }, { [fromKey]: { lte: now } }] },
      { OR: [{ [toKey]: null }, { [toKey]: { gte: now } }] },
    ],
  };
}

// ── Repository ───────────────────────────────────────────────────────────

export class PromotionsRepository extends BaseRepository<PriceQuoteSnapshotRow> {
  constructor() {
    super('priceQuoteSnapshot');
  }

  // ── Campaigns ─────────────────────────────────────────────────────────

  async listCampaigns(): Promise<CampaignRow[]> {
    return (await this.adapter.findMany<CampaignRow>(
      'promotionCampaign',
      {},
      { order: ['priority', 'asc'], limit: 500 },
    )) as CampaignRow[];
  }

  async findCampaignById(id: string): Promise<CampaignRow | null> {
    return this.adapter.findOne<CampaignRow>('promotionCampaign', { id });
  }

  async createCampaign(input: {
    name: string;
    description?: string | null;
    type: string;
    status?: string;
    priority?: number;
    discountType?: string | null;
    discountValue?: number | null;
    startsAt?: Date | null;
    endsAt?: Date | null;
    regionCode?: string | null;
    appliesToNewSubscribersOnly?: boolean;
    maxRedemptions?: number | null;
  }): Promise<CampaignRow> {
    const now = new Date();
    return this.adapter.insert<CampaignRow>('promotionCampaign', {
      id: crypto.randomUUID(),
      name: input.name,
      description: input.description ?? null,
      type: input.type,
      status: input.status ?? 'draft',
      priority: input.priority ?? 100,
      discountType: input.discountType ?? null,
      discountValue: input.discountValue ?? null,
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
      regionCode: input.regionCode ?? null,
      appliesToNewSubscribersOnly: input.appliesToNewSubscribersOnly ?? false,
      maxRedemptions: input.maxRedemptions ?? null,
      redemptionsCount: 0,
      createdAt: now,
      updatedAt: now,
    } as unknown as Record<string, unknown>) as Promise<CampaignRow>;
  }

  /**
   * Patch a campaign — status machine + metadata edits.
   *
   * Status machine: draft→active|paused, active→paused (the INSTANT-KILL
   * rollback switch — no step-up, deliberately frictionless), paused→active
   * |ended, ended→TERMINAL (create a new campaign; history stays auditable).
   * Discount fields (discountType/discountValue) are editable only while
   * draft or paused: an ACTIVE campaign's discount is live commercial terms
   * mid-flight — pause first, edit, re-activate (the re-activation demands
   * step-up at the route, which makes the edit chain an audited action).
   */
  async patchCampaign(
    id: string,
    patch: {
      name?: string;
      description?: string | null;
      status?: string;
      priority?: number;
      discountType?: string | null;
      discountValue?: number | null;
      startsAt?: Date | null;
      endsAt?: Date | null;
      regionCode?: string | null;
      appliesToNewSubscribersOnly?: boolean;
      maxRedemptions?: number | null;
    },
  ): Promise<{ before: CampaignRow; after: CampaignRow }> {
    const before = await this.requireCampaign(id);
    if (patch.status !== undefined) {
      this.assertCampaignTransition(before.status, patch.status);
    }
    if (
      (patch.discountType !== undefined || patch.discountValue !== undefined) &&
      before.status === 'active'
    ) {
      throw new AppError(
        `Campaign '${before.name}' is active — pause it before editing its discount (live terms must not change mid-flight).`,
        'CAMPAIGN_ACTIVE_IMMUTABLE_DISCOUNT',
        409,
      );
    }
    const row: Record<string, unknown> = { updatedAt: new Date() };
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) row[k] = v === undefined ? null : v;
    }
    const [after] = await this.adapter.update<CampaignRow>(
      'promotionCampaign',
      { id },
      row,
    );
    return { before, after: after ?? before };
  }

  private assertCampaignTransition(from: string, to: string): void {
    const allowed: Record<string, Set<string>> = {
      draft: new Set(['active', 'paused']),
      active: new Set(['paused']),
      paused: new Set(['active', 'ended']),
      ended: new Set(),
    };
    if (from === to) return;
    if (!allowed[from]?.has(to)) {
      throw new AppError(
        `Campaign status transition ${from} → ${to} is not allowed${from === 'ended' ? ' (ended is terminal — create a new campaign)' : ''}.`,
        'CAMPAIGN_STATUS_CONFLICT',
        409,
      );
    }
  }

  // ── Coupons ───────────────────────────────────────────────────────────

  async listCoupons(): Promise<CouponRow[]> {
    return (await this.adapter.findMany<CouponRow>(
      'coupon',
      {},
      { order: ['createdAt', 'desc'], limit: 500 },
    )) as CouponRow[];
  }

  async findCouponById(id: string): Promise<CouponRow | null> {
    return this.adapter.findOne<CouponRow>('coupon', { id });
  }

  /** Lookup by code — the caller must pass an ALREADY-NORMALIZED code
   * (normalizeCouponCode); the stored value is uppercase. */
  async findCouponByCode(code: string): Promise<CouponRow | null> {
    return this.adapter.findOne<CouponRow>('coupon', { code });
  }

  async createCoupon(input: {
    code: string; // already normalized uppercase
    description?: string | null;
    campaignId?: string | null;
    discountType: string;
    discountValue: number;
    maxRedemptions?: number | null;
    perShopLimit?: number;
    appliesToPlanKeys?: string[] | null;
    appliesToPeriods?: string[] | null;
    regionCode?: string | null;
    validFrom?: Date | null;
    validUntil?: Date | null;
    minAmountPaise?: number | null;
    status?: string;
  }): Promise<CouponRow> {
    const now = new Date();
    if (input.campaignId) {
      const campaign = await this.findCampaignById(input.campaignId);
      if (!campaign) throw new NotFoundError(`Campaign ${input.campaignId} not found`);
      if (campaign.type !== 'coupon_campaign') {
        throw new AppError(
          `Campaign '${campaign.name}' is type '${campaign.type}' — coupons can only attach to coupon_campaign campaigns.`,
          'COUPON_CAMPAIGN_TYPE_CONFLICT',
          409,
        );
      }
    }
    return this.adapter.insert<CouponRow>('coupon', {
      id: crypto.randomUUID(),
      campaignId: input.campaignId ?? null,
      code: input.code,
      description: input.description ?? null,
      status: input.status ?? 'active',
      discountType: input.discountType,
      discountValue: input.discountValue,
      maxRedemptions: input.maxRedemptions ?? null,
      redemptionsCount: 0,
      perShopLimit: input.perShopLimit ?? 1,
      appliesToPlanKeys:
        input.appliesToPlanKeys && input.appliesToPlanKeys.length > 0
          ? JSON.stringify(input.appliesToPlanKeys)
          : null,
      appliesToPeriods:
        input.appliesToPeriods && input.appliesToPeriods.length > 0
          ? JSON.stringify(input.appliesToPeriods)
          : null,
      regionCode: input.regionCode ?? null,
      validFrom: input.validFrom ?? null,
      validUntil: input.validUntil ?? null,
      minAmountPaise: input.minAmountPaise ?? null,
      createdAt: now,
      updatedAt: now,
    } as unknown as Record<string, unknown>) as Promise<CouponRow>;
  }

  /**
   * Patch a coupon — status rules: active↔paused freely (pausing is the
   * instant-kill switch), →expired allowed (terminal), expired→anything
   * refused. In-place edits of terms are allowed while NOT expired — an
   * admin tightening a live coupon's caps is a legitimate commercial action
   * and is audited by the route with before/after. redemptionsCount is NOT
   * patchable: the counter belongs to the redemption transaction + sweep.
   */
  async patchCoupon(
    id: string,
    patch: {
      description?: string | null;
      status?: string;
      discountType?: string;
      discountValue?: number;
      maxRedemptions?: number | null;
      perShopLimit?: number;
      appliesToPlanKeys?: string[] | null;
      appliesToPeriods?: string[] | null;
      regionCode?: string | null;
      validFrom?: Date | null;
      validUntil?: Date | null;
      minAmountPaise?: number | null;
    },
  ): Promise<{ before: CouponRow; after: CouponRow }> {
    const before = await this.requireCoupon(id);
    if (patch.status !== undefined && patch.status !== before.status) {
      if (before.status === 'expired') {
        throw new AppError(
          `Coupon ${before.code} is expired (terminal) — create a new coupon instead.`,
          'COUPON_STATUS_CONFLICT',
          409,
        );
      }
      const allowed = new Set(['active', 'paused', 'expired']);
      if (!allowed.has(patch.status)) {
        throw new AppError(
          `Coupon status '${patch.status}' is not a valid coupon status.`,
          'COUPON_STATUS_CONFLICT',
          409,
        );
      }
    }
    const row: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.description !== undefined) row.description = patch.description;
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.discountType !== undefined) row.discountType = patch.discountType;
    if (patch.discountValue !== undefined) row.discountValue = patch.discountValue;
    if (patch.maxRedemptions !== undefined) row.maxRedemptions = patch.maxRedemptions;
    if (patch.perShopLimit !== undefined) row.perShopLimit = patch.perShopLimit;
    if (patch.appliesToPlanKeys !== undefined) {
      row.appliesToPlanKeys =
        patch.appliesToPlanKeys && patch.appliesToPlanKeys.length > 0
          ? JSON.stringify(patch.appliesToPlanKeys)
          : null;
    }
    if (patch.appliesToPeriods !== undefined) {
      row.appliesToPeriods =
        patch.appliesToPeriods && patch.appliesToPeriods.length > 0
          ? JSON.stringify(patch.appliesToPeriods)
          : null;
    }
    if (patch.regionCode !== undefined) row.regionCode = patch.regionCode;
    if (patch.validFrom !== undefined) row.validFrom = patch.validFrom;
    if (patch.validUntil !== undefined) row.validUntil = patch.validUntil;
    if (patch.minAmountPaise !== undefined) row.minAmountPaise = patch.minAmountPaise;
    const [after] = await this.adapter.update<CouponRow>('coupon', { id }, row);
    return { before, after: after ?? before };
  }

  // ── Redemptions + snapshot persistence (the race-safe core) ───────────

  /** Live redemption slots a shop currently holds for a coupon. Under the
   * UNIQUE(couponId, shopId) floor this is 0 or 1 — see the class header
   * for the perShopLimit interplay. */
  async countShopRedemptions(couponId: string, shopId: string): Promise<number> {
    return this.adapter.count('couponRedemption', { couponId, shopId });
  }

  /**
   * ALL coupon redemption rows, newest first, bounded (Phase J analytics:
   * redemptions-per-coupon performance). Bounded — the analytics service
   * documents the cap.
   */
  async listAllRedemptions(limit = 2000): Promise<CouponRedemptionRow[]> {
    return (await this.adapter.findMany<CouponRedemptionRow>(
      'couponRedemption',
      {},
      { order: ['redeemedAt', 'desc'], limit },
    )) as CouponRedemptionRow[];
  }

  /**
   * ALL price-quote snapshots, newest first, bounded (Phase J analytics:
   * coupon → subscription attribution via snapshot.couponId). Includes
   * expired/unconsumed snapshots — the caller filters; expired-swept rows
   * are gone by design (their budget was released).
   */
  async listAllSnapshots(limit = 5000): Promise<PriceQuoteSnapshotRow[]> {
    return (await this.adapter.findMany<PriceQuoteSnapshotRow>(
      'priceQuoteSnapshot',
      {},
      { order: ['createdAt', 'desc'], limit },
    )) as PriceQuoteSnapshotRow[];
  }

  /**
   * Guarded conditional counter bump — THE cap enforcement primitive.
   * `UPDATE … SET count = count + 1 WHERE id AND (cap IS NULL OR count < cap)`
   * via an `{ increment: 1 }` patch + an OR guard. Zero affected rows =
   * the cap was hit (possibly concurrently) → COUPON_LIMIT_REACHED /
   * CAMPAIGN_LIMIT_REACHED. The cap value comes from the row loaded moments
   * earlier (staleness documented in the class header).
   */
  private async bumpCounterUnderCap(
    table: 'coupon' | 'promotionCampaign',
    id: string,
    cap: number | null,
    errorCode: string,
    entityLabel: string,
  ): Promise<void> {
    // cap === null (loaded row was uncapped) → no count guard: the OR arm
    // below exists for rows whose cap was REMOVED after our read (removing
    // a cap must not block a redemption). Staleness trade-off documented in
    // the class header.
    const filter: Record<string, unknown> =
      cap === null
        ? { id }
        : { id, OR: [{ maxRedemptions: null }, { redemptionsCount: { lt: cap } }] };
    const updated = await this.adapter.update(table, filter, {
      redemptionsCount: { increment: 1 },
    });
    if (!updated || updated.length === 0) {
      throw new AppError(
        `${entityLabel} redemption cap reached.`,
        errorCode,
        422,
      );
    }
  }

  /**
   * Persist a resolved quote as the price of record — the ONLY redemption
   * path (see the class header for the full ordering + race analysis).
   *
   * The coupon/campaign rows are RE-LOADED here (not trusted from the
   * resolver's read) so the guards see current caps; a coupon deleted
   * between resolve and persist fails closed with COUPON_INVALID.
   */
  async persistQuoteSnapshot(input: {
    shopId: string;
    planKey: string;
    billingPeriod: string;
    planVersionId: string;
    currency?: string;
    regionCode?: string | null;
    listPaise: number;
    discountPaise: number;
    finalPaise: number;
    applied: 'contract' | 'campaign' | 'coupon' | 'none';
    couponId?: string | null;
    campaignId?: string | null;
    contractId?: string | null;
    breakdown: string[];
    now?: Date;
    ttlMs?: number;
  }): Promise<PriceQuoteSnapshotRow> {
    const now = input.now ?? new Date();
    const expiresAt = new Date(now.getTime() + (input.ttlMs ?? 24 * 60 * 60 * 1000));

    return this.adapter.transaction(async () => {
      let coupon: CouponRow | null = null;
      if (input.couponId) {
        coupon = await this.adapter.findOne<CouponRow>('coupon', { id: input.couponId });
        if (!coupon) {
          // Deleted between resolve and persist — the discount no longer
          // exists; fail closed rather than persisting an orphan reference.
          throw new AppError('The coupon is no longer available.', 'COUPON_INVALID', 422);
        }
      }
      let campaign: CampaignRow | null = null;
      if (input.campaignId) {
        campaign = await this.adapter.findOne<CampaignRow>('promotionCampaign', {
          id: input.campaignId,
        });
        if (!campaign) {
          throw new AppError(
            'The promotion campaign backing this quote is no longer available.',
            'CAMPAIGN_LIMIT_REACHED',
            422,
          );
        }
      }

      if (coupon) {
        // 1. Per-shop limit (counting query — see class header for the
        //    UNIQUE-floor interplay).
        const live = await this.adapter.count('couponRedemption', {
          couponId: coupon.id,
          shopId: input.shopId,
        });
        if (live >= coupon.perShopLimit) {
          throw new AppError(
            `Coupon ${coupon.code} has already been redeemed by this shop (per-shop limit ${coupon.perShopLimit}).`,
            'COUPON_NOT_ELIGIBLE',
            422,
          );
        }
        // 2. Coupon global cap (conditional update; 0 rows → cap hit).
        await this.bumpCounterUnderCap(
          'coupon',
          coupon.id,
          coupon.maxRedemptions,
          'COUPON_LIMIT_REACHED',
          'Coupon',
        );
      }

      // 3. Campaign cap — applies to BOTH coupon-campaign quotes (the
      //    coupon's parent budget) and auto-campaign quotes.
      if (campaign) {
        await this.bumpCounterUnderCap(
          'promotionCampaign',
          campaign.id,
          campaign.maxRedemptions,
          'CAMPAIGN_LIMIT_REACHED',
          'Campaign',
        );
      }

      // 4. The per-shop redemption slot — UNIQUE(couponId, shopId) is the
      //    double-redemption race guard: the concurrent loser lands here.
      if (coupon) {
        try {
          await this.adapter.insert<CouponRedemptionRow>('couponRedemption', {
            id: crypto.randomUUID(),
            couponId: coupon.id,
            shopId: input.shopId,
            orderId: null,
            redeemedAt: now,
          } as unknown as Record<string, unknown>);
        } catch (cause) {
          if (isUniqueViolation(cause)) {
            throw new AppError(
              `Coupon ${coupon.code} has already been redeemed by this shop.`,
              'COUPON_NOT_ELIGIBLE',
              422,
            );
          }
          throw cause;
        }
      }

      // 5. The snapshot — the price of record.
      return this.adapter.insert<PriceQuoteSnapshotRow>('priceQuoteSnapshot', {
        id: crypto.randomUUID(),
        shopId: input.shopId,
        planKey: input.planKey,
        billingPeriod: input.billingPeriod,
        planVersionId: input.planVersionId,
        currency: input.currency ?? 'INR',
        regionCode: input.regionCode ?? null,
        listPaise: input.listPaise,
        discountPaise: input.discountPaise,
        finalPaise: input.finalPaise,
        applied: input.applied,
        couponId: coupon ? coupon.id : null,
        campaignId: campaign ? campaign.id : null,
        contractId: input.contractId ?? null,
        breakdownJson: JSON.stringify(input.breakdown ?? []),
        expiresAt,
        createdAt: now,
      } as unknown as Record<string, unknown>) as Promise<PriceQuoteSnapshotRow>;
    });
  }

  // ── Snapshots (read + sweep) ──────────────────────────────────────────

  async findSnapshotById(id: string): Promise<PriceQuoteSnapshotRow | null> {
    return this.adapter.findOne<PriceQuoteSnapshotRow>('priceQuoteSnapshot', { id });
  }

  /**
   * Sweep EXPIRED quote snapshots and release the redemption budget they
   * hold (the cleanup-cron hook, Phase F):
   *
   *   for each snapshot with expiresAt < now (bounded batch):
   *     - if it carried a coupon and the redemption slot is still
   *       UNCONSUMED (orderId null — Phase G checkout stamps it), delete the
   *       CouponRedemption row → the shop's per-shop slot is freed;
   *     - decrement the coupon's and campaign's redemptionsCount (guarded
   *       `count > 0`, floored at 0) → the global budget is freed;
   *     - delete the snapshot row.
   *
   * Idempotent by construction: the decrements only run when the redemption
   * row was actually deleted by THIS sweep pass (the row is the count
   * token), so re-running never double-decrements. Each snapshot is
   * released in its own transaction — one poisoned row cannot block the
   * batch.
   */
  async sweepExpiredQuoteSnapshots(
    now: Date = new Date(),
    limit = 200,
  ): Promise<{ sweptSnapshots: number; releasedRedemptions: number }> {
    const expired = (await this.adapter.findMany<PriceQuoteSnapshotRow>(
      'priceQuoteSnapshot',
      { expiresAt: { lt: now } },
      { order: ['expiresAt', 'asc'], limit },
    )) as PriceQuoteSnapshotRow[];

    let sweptSnapshots = 0;
    let releasedRedemptions = 0;

    for (const snap of expired) {
      try {
        await this.adapter.transaction(async () => {
          if (snap.couponId) {
            // Release the shop's slot ONLY when unconsumed. A consumed
            // redemption (orderId set by Phase G checkout) is permanent
            // history — its snapshot expiry must not claw back budget that
            // was actually converted to a charge.
            const deleted = await this.adapter.delete('couponRedemption', {
              couponId: snap.couponId,
              shopId: snap.shopId,
              orderId: null,
            });
            if (deleted > 0) {
              releasedRedemptions += deleted;
              await this.adapter.update(
                'coupon',
                { id: snap.couponId, redemptionsCount: { gt: 0 } },
                { redemptionsCount: { increment: -1 } },
              );
              if (snap.campaignId) {
                await this.adapter.update(
                  'promotionCampaign',
                  { id: snap.campaignId, redemptionsCount: { gt: 0 } },
                  { redemptionsCount: { increment: -1 } },
                );
              }
            }
          }
          await this.adapter.delete('priceQuoteSnapshot', { id: snap.id });
          sweptSnapshots += 1;
        });
      } catch {
        // One poisoned row must not block the batch — the next cron run
        // retries it.
      }
    }
    return { sweptSnapshots, releasedRedemptions };
  }

  // ── Shop contracts ────────────────────────────────────────────────────

  async listContracts(): Promise<ShopContractRow[]> {
    return (await this.adapter.findMany<ShopContractRow>(
      'shopContract',
      {},
      { order: ['createdAt', 'desc'], limit: 500 },
    )) as ShopContractRow[];
  }

  async findContractById(id: string): Promise<ShopContractRow | null> {
    return this.adapter.findOne<ShopContractRow>('shopContract', { id });
  }

  /**
   * The shop's ACTIVE contract for a plan+period — precedence tier (a) of
   * the resolver. Window: startsAt <= now AND (endsAt IS NULL OR endsAt >=
   * now). Ordered createdAt DESC + first match: even in the documented
   * residual duplicate-active race (see class header) the resolver picks
   * deterministically.
   */
  async findActiveContract(
    shopId: string,
    planKey: string,
    billingPeriod: string,
    now: Date = new Date(),
  ): Promise<ShopContractRow | null> {
    const rows = (await this.adapter.findMany<ShopContractRow>(
      'shopContract',
      {
        shopId,
        planKey,
        billingPeriod,
        status: 'active',
        AND: [
          { startsAt: { lte: now } },
          { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        ],
      },
      { order: ['createdAt', 'desc'], limit: 1 },
    )) as ShopContractRow[];
    return rows[0] ?? null;
  }

  /**
   * Create (or replace) a shop's contract — ONE ACTIVE PER SHOP, enforced
   * transactionally: conditionally end every currently-active contract for
   * the shop, then insert. See the class header for the residual concurrent
   * create race + mitigations.
   */
  async createContract(input: {
    shopId: string;
    planKey: string;
    billingPeriod: string;
    customPricePaise: number;
    note?: string | null;
    endsAt?: Date | null;
    createdByUserId?: string | null;
  }): Promise<{ endedPrevious: number; contract: ShopContractRow }> {
    const now = new Date();
    return this.adapter.transaction(async () => {
      const ended = await this.adapter.update(
        'shopContract',
        { shopId: input.shopId, status: 'active' },
        { status: 'ended', endsAt: now, updatedAt: now },
      );
      const contract = (await this.adapter.insert<ShopContractRow>('shopContract', {
        id: crypto.randomUUID(),
        shopId: input.shopId,
        planKey: input.planKey,
        billingPeriod: input.billingPeriod,
        customPricePaise: input.customPricePaise,
        currency: 'INR',
        status: 'active',
        startsAt: now,
        endsAt: input.endsAt ?? null,
        note: input.note ?? null,
        createdByUserId: input.createdByUserId ?? null,
        createdAt: now,
        updatedAt: now,
      } as unknown as Record<string, unknown>)) as ShopContractRow;
      return { endedPrevious: ended ? ended.length : 0, contract };
    });
  }

  /** End a contract (conditional — a double-end is a clean 409). */
  async endContract(
    id: string,
    note?: string,
    now: Date = new Date(),
  ): Promise<ShopContractRow> {
    const contract = await this.requireContract(id);
    const patch: Record<string, unknown> = { status: 'ended', endsAt: now, updatedAt: now };
    if (note !== undefined) patch.note = note;
    const [ended] = await this.adapter.update<ShopContractRow>(
      'shopContract',
      { id, status: 'active' },
      patch,
    );
    if (!ended) {
      if (contract.status === 'ended') {
        throw new AppError('Contract is already ended.', 'CONTRACT_ALREADY_ENDED', 409);
      }
      throw new AppError(
        'Contract could not be ended — it is no longer active (concurrent update).',
        'CONTRACT_STATE_CONFLICT',
        409,
      );
    }
    return ended;
  }

  // ── Read-side helpers for the offers endpoint ─────────────────────────

  /**
   * Auto campaigns that COULD apply right now (status active, window valid,
   * auto type). Region + new-subscriber filtering stays in the resolver /
   * route (they need the caller's context); this is the shared read.
   */
  async listActiveAutoCampaigns(now: Date = new Date()): Promise<CampaignRow[]> {
    return (await this.adapter.findMany<CampaignRow>(
      'promotionCampaign',
      {
        status: 'active',
        type: 'auto_discount',
        ...windowFilter('startsAt', 'endsAt', now),
      },
      { order: ['priority', 'asc'], limit: 100 },
    )) as CampaignRow[];
  }

  /**
   * Coupons the shop can SEE as offers (status active, window valid). The
   * caller filters by region and serializes WITHOUT the code — codes are
   * entered by the shopkeeper from marketing material; the offers surface
   * never enumerates them.
   */
  async listVisibleCoupons(now: Date = new Date()): Promise<CouponRow[]> {
    return (await this.adapter.findMany<CouponRow>(
      'coupon',
      {
        status: 'active',
        ...windowFilter('validFrom', 'validUntil', now),
      },
      { order: ['createdAt', 'desc'], limit: 200 },
    )) as CouponRow[];
  }

  /** Parsed plan-key eligibility (null = all plans). */
  couponPlanKeys(coupon: CouponRow): string[] | null {
    return parseStringArray(coupon.appliesToPlanKeys);
  }

  /** Parsed period eligibility (null = all periods). */
  couponPeriods(coupon: CouponRow): string[] | null {
    return parseStringArray(coupon.appliesToPeriods);
  }

  // ── Internals ─────────────────────────────────────────────────────────

  private async requireCampaign(id: string): Promise<CampaignRow> {
    const row = await this.findCampaignById(id);
    if (!row) throw new NotFoundError(`Campaign ${id} not found`);
    return row;
  }

  private async requireCoupon(id: string): Promise<CouponRow> {
    const row = await this.findCouponById(id);
    if (!row) throw new NotFoundError(`Coupon ${id} not found`);
    return row;
  }

  private async requireContract(id: string): Promise<ShopContractRow> {
    const row = await this.findContractById(id);
    if (!row) throw new NotFoundError(`ShopContract ${id} not found`);
    return row;
  }
}
