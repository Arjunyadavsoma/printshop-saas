import { BaseRepository } from '@/lib/repositories/base.repository';
import { AppError, NotFoundError } from '@platform/core/errors';
import { parseEntitlements, stringifyEntitlements, type EntitlementSet } from './features';

/**
 * Plan catalogue repository (Phase E) — Plan + PlanVersion + PlanPrice over
 * the generic adapter ('plan' / 'planVersion' / 'planPrice' tables; the
 * Prisma delegate mapping is first-letter-lowercased model names).
 *
 * ── IMMUTABILITY CONTRACT (the load-bearing rule of Phase E) ────────────
 * A PlanVersion row with `publishedAt != null` is an immutable published
 * commercial term. This repository enforces that at the ONLY write paths
 * that could violate it:
 *
 *   - `updateVersion` / `deleteVersion` THROW (409 PLAN_VERSION_IMMUTABLE)
 *     for published rows. They exist for draft staging rows only (and for
 *     the version-immutability smoke proof).
 *   - `publish` never mutates a published version: it either STAMPS the
 *     plan's draft staging row (publishedAt null → now) or INSERTS a new
 *     version row. Version numbers only ever go up.
 *   - Price mutations (`replaceWorkingPrices`) only touch rows attached to
 *     the plan's DRAFT staging version — a different planVersionId from
 *     every published version's rows, so published price rows are never
 *     matched by the delete/insert filters.
 *
 * There is deliberately NO method that updates PlanVersion.entitlementsJson,
 * name or prices on a published version. If a future phase needs a
 * correction, the correct move is publishing a new version (audited,
 * step-up-gated) — not editing history: historical invoices and grandfathered
 * subscribers (Phase G) read these rows.
 *
 * ── Working-copy model (why draft staging rows exist) ───────────────────
 * Draft CONTENT (name/description/entitlements) lives on the Plan row. Draft
 * PRICES need a parent PlanVersion (the FK is mandatory — prices are per
 * version by design), so a plan's WORKING price set hangs off a lazily
 * created draft staging version (publishedAt=null). `publish` snapshots:
 *   - content from the Plan row (the working copy),
 *   - prices from the draft staging version if one exists (the admin set
 *     working prices), otherwise a COPY of the latest published version's
 *     active prices (price continuity — publishing a terms change keeps the
 *     price book unless the admin changed it).
 *
 * ── Grandfathering (Phase G will wire the subscriber side) ──────────────
 * Publishing v2 does not touch v1: subscribers pinned to a PlanVersion (the
 * Phase-G ShopSubscription.planVersionId) keep their purchased terms.
 * Phase-E resolution (`entitlements-v2`) resolves the LATEST published
 * version; `findVersionById` + `resolveEntitlementsForVersion` resolve a
 * pinned one — that pair is the seam Phase G builds on.
 */

export interface PlanRow {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: string; // draft | published | archived (zod/state-machine enforced)
  entitlementsJson: string;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlanVersionRow {
  id: string;
  planId: string;
  version: number;
  name: string;
  description: string | null;
  entitlementsJson: string;
  /** null = draft staging row (mutable); non-null = published (immutable). */
  publishedAt: Date | null;
  publishedByUserId: string | null;
  createdAt: Date;
}

export interface PlanPriceRow {
  id: string;
  planVersionId: string;
  currency: string;
  billingPeriod: string; // monthly | quarterly | half_yearly | yearly
  amountPaise: number;
  saleAmountPaise: number | null;
  regionCode: string | null;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  active: boolean;
  createdAt: Date;
}

/** Parsed price input accepted by the working-price mutations. The route
 * layer validates (paise ints, period enum, sale ≤ list); the repository
 * trusts its caller and owns persistence integrity. */
export interface PriceInput {
  billingPeriod: string;
  amountPaise: number;
  saleAmountPaise?: number | null;
  regionCode?: string | null;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
  active?: boolean;
}

export class PlanCatalogueRepository extends BaseRepository<PlanRow> {
  constructor() {
    super('plan');
  }

  // ── Reads ───────────────────────────────────────────────────────────────

  /** All plans, status-ordered then display-ordered (admin list view). */
  async listPlans(): Promise<PlanRow[]> {
    return this.findMany({}, { order: ['sortOrder', 'asc'], limit: 500 });
  }

  async findPlanById(id: string): Promise<PlanRow | null> {
    return this.findOne({ id });
  }

  async findPlanByKey(key: string): Promise<PlanRow | null> {
    return this.findOne({ key });
  }

  /**
   * The plan's versions, newest first. Includes draft staging rows
   * (publishedAt null) — the admin version history needs them labeled
   * "draft", and publish needs to find one to stamp.
   */
  async listVersions(planId: string): Promise<PlanVersionRow[]> {
    return (await this.adapter.findMany<PlanVersionRow>(
      'planVersion',
      { planId },
      { order: ['version', 'desc'], limit: 200 },
    )) as PlanVersionRow[];
  }

  async findVersionById(id: string): Promise<PlanVersionRow | null> {
    return this.adapter.findOne<PlanVersionRow>('planVersion', { id });
  }

  /** Prices attached to one version, period-ordered (read-only helper). */
  async listPrices(planVersionId: string): Promise<PlanPriceRow[]> {
    return (await this.adapter.findMany<PlanPriceRow>(
      'planPrice',
      { planVersionId },
      { order: ['billingPeriod', 'asc'], limit: 200 },
    )) as PlanPriceRow[];
  }

  /**
   * Latest PUBLISHED version of the plan with this key — the version Phase-E
   * entitlement resolution uses. Deliberately independent of Plan.status:
   * an ARCHIVED plan's published versions keep resolving (grandfathering —
   * archiving stops NEW sales, it must never strip features from shops
   * already mapped to the key; Phase G formalizes this with subscriber
   * records).
   */
  async findLatestPublishedVersionByKey(
    key: string,
  ): Promise<{ plan: PlanRow; version: PlanVersionRow } | null> {
    const plan = await this.findOne({ key });
    if (!plan) return null;
    const version = await this.findLatestPublishedVersion(plan.id);
    if (!version) return null;
    return { plan, version };
  }

  /** Latest published version of a plan by id (null when none published). */
  async findLatestPublishedVersion(planId: string): Promise<PlanVersionRow | null> {
    const rows = (await this.adapter.findMany<PlanVersionRow>(
      'planVersion',
      { planId, publishedAt: { not: null } },
      { order: ['version', 'desc'], limit: 1 },
    )) as PlanVersionRow[];
    return rows[0] ?? null;
  }

  /** The plan's WORKING price set (the draft staging version's rows; empty
   * when the admin never set working prices — publish then falls back to
   * copying the latest published version's prices). */
  async listWorkingPrices(planId: string): Promise<PlanPriceRow[]> {
    const draft = await this.findDraftVersion(planId);
    if (!draft) return [];
    return this.listPrices(draft.id);
  }

  // ── Mutations ───────────────────────────────────────────────────────────

  /** Create a draft plan (key uniqueness is the DB unique constraint; the
   * route surfaces a clean 409 on collision). */
  async createDraft(input: {
    key: string;
    name: string;
    description?: string | null;
    entitlements?: EntitlementSet;
    sortOrder?: number;
  }): Promise<PlanRow> {
    const entitlementsJson = input.entitlements
      ? stringifyEntitlements(input.entitlements)
      : '{}';
    return this.insertOne({
      id: crypto.randomUUID(),
      key: input.key,
      name: input.name,
      description: input.description ?? null,
      status: 'draft',
      entitlementsJson,
      sortOrder: input.sortOrder ?? 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as PlanRow);
  }

  /**
   * Edit a plan's working copy — DRAFT plans only. A published plan's row is
   * the identity of live commercial terms (and its entitlementsJson mirrors
   * what the latest published version granted when it was published), so
   * editing it is refused: change → duplicate-as-draft or publish a new
   * version. Thrown as 409 so the route maps it without translation.
   */
  async updateDraft(
    id: string,
    patch: {
      key?: string;
      name?: string;
      description?: string | null;
      entitlements?: EntitlementSet;
      sortOrder?: number;
    },
  ): Promise<PlanRow> {
    const plan = await this.requirePlan(id);
    if (plan.status !== 'draft') {
      throw new AppError(
        `Plan '${plan.key}' is ${plan.status} — only draft plans can be edited. Duplicate it as a draft or publish a new version instead.`,
        'PLAN_NOT_DRAFT',
        409,
      );
    }
    const row: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.key !== undefined) row.key = patch.key;
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.description !== undefined) row.description = patch.description;
    if (patch.sortOrder !== undefined) row.sortOrder = patch.sortOrder;
    if (patch.entitlements !== undefined) {
      row.entitlementsJson = stringifyEntitlements(patch.entitlements);
    }
    const [updated] = await this.updateWhere({ id }, row as Partial<PlanRow>);
    return updated ?? plan;
  }

  /**
   * Publish a new immutable version (the ONLY path that creates published
   * PlanVersion rows). Atomic on the adapter's transaction:
   *
   *   1. stamp the draft staging version (if any) with the plan's current
   *      working copy, else INSERT the next version copying the latest
   *      published version's active prices (price continuity),
   *   2. validate the resulting version carries an active default-region
   *      MONTHLY price (the roadmap's free-plan rule: every plan needs a
   *      monthly price — free's is 0) — a failure rolls the whole publish
   *      back via the transaction,
   *   3. flip Plan.status → 'published'.
   *
   * Version numbers are computed as max(version)+1 inside the transaction;
   * UNIQUE(planId, version) is the DB backstop against a concurrent publish
   * race (the loser's insert throws and rolls back — retryable, never a
   * silent overwrite).
   */
  async publish(
    planId: string,
    opts: { publishedByUserId: string },
  ): Promise<{ plan: PlanRow; version: PlanVersionRow; prices: PlanPriceRow[] }> {
    return this.adapter.transaction(async () => {
      const plan = await this.requirePlan(planId);
      if (plan.status === 'archived') {
        throw new AppError(
          `Plan '${plan.key}' is archived — archived plans cannot be published again.`,
          'PLAN_ARCHIVED',
          409,
        );
      }

      const versions = await this.listVersions(planId);
      const draft = versions.find((v) => v.publishedAt === null) ?? null;
      const latestPublished =
        versions.find((v) => v.publishedAt !== null) ?? null; // list is version-desc
      const now = new Date();
      const content = {
        name: plan.name,
        description: plan.description,
        entitlementsJson: plan.entitlementsJson,
      };

      let versionId: string;
      if (draft) {
        // Stamp the staging row: content := the plan's current working copy.
        // (The staging row's content is a stale copy from creation time; the
        // plan row is the live draft the admin edited.)
        const [stamped] = await this.adapter.update<PlanVersionRow>(
          'planVersion',
          { id: draft.id },
          {
            ...content,
            publishedAt: now,
            publishedByUserId: opts.publishedByUserId,
          },
        );
        versionId = stamped.id;
      } else {
        const nextVersion = (latestPublished?.version ?? 0) + 1;
        const inserted = (await this.adapter.insert<PlanVersionRow>('planVersion', {
          id: crypto.randomUUID(),
          planId,
          version: nextVersion,
          ...content,
          publishedAt: now,
          publishedByUserId: opts.publishedByUserId,
          createdAt: now,
        } as unknown as Record<string, unknown>)) as PlanVersionRow;
        versionId = inserted.id;

        // Price continuity: no working prices were ever set for the next
        // version, so the new version carries forward the latest published
        // price book (a terms-only republish keeps prices unchanged).
        if (latestPublished) {
          const srcPrices = await this.listPrices(latestPublished.id);
          for (const p of srcPrices.filter((p) => p.active)) {
            await this.adapter.insert<PlanPriceRow>('planPrice', {
              id: crypto.randomUUID(),
              planVersionId: versionId,
              currency: p.currency,
              billingPeriod: p.billingPeriod,
              amountPaise: p.amountPaise,
              saleAmountPaise: p.saleAmountPaise,
              regionCode: p.regionCode,
              effectiveFrom: p.effectiveFrom,
              effectiveTo: p.effectiveTo,
              active: p.active,
              createdAt: now,
            } as unknown as Record<string, unknown>);
          }
        }
      }

      // The published price book must contain an active default-region
      // monthly price (free = 0). Enforced HERE so the seed, the API and any
      // future caller all get the same guarantee — throwing inside the
      // transaction rolls the stamp/copy back entirely.
      const prices = await this.listPrices(versionId);
      const hasMonthly = prices.some(
        (p) => p.billingPeriod === 'monthly' && p.active && p.regionCode === null,
      );
      if (!hasMonthly) {
        throw new AppError(
          `Plan '${plan.key}' cannot be published without an active default-region monthly price (free plans publish monthly at 0). Add prices first.`,
          'PLAN_PRICE_MONTHLY_REQUIRED',
          400,
        );
      }

      const [updatedPlan] = await this.updateWhere(
        { id: planId },
        { status: 'published', updatedAt: now },
      );

      return {
        plan: updatedPlan ?? { ...plan, status: 'published' },
        version: (await this.findVersionById(versionId))!,
        prices: await this.listPrices(versionId),
      };
    });
  }

  /**
   * Archive a plan — a STATUS FLIP ONLY. Published versions and their prices
   * remain (grandfathering: shops mapped to the key keep resolving; the
   * audit trail records the cohort size at archive time — the route passes
   * nothing, the ROUTE computes the cohort for its audit entry). Archived
   * plans cannot be edited, published or duplicated-into-version changes.
   */
  async archive(planId: string): Promise<PlanRow> {
    const plan = await this.requirePlan(planId);
    if (plan.status === 'archived') {
      throw new AppError(
        `Plan '${plan.key}' is already archived.`,
        'PLAN_ALREADY_ARCHIVED',
        409,
      );
    }
    const [updated] = await this.updateWhere(
      { id: planId },
      { status: 'archived', updatedAt: new Date() },
    );
    return updated ?? plan;
  }

  /**
   * Duplicate a plan as a NEW DRAFT (key derived: 'pro' → 'pro-copy',
   * 'pro-copy-2', …; name suffixed). Copies the working copy (identity +
   * entitlements) and the source's current price set — draft staging prices
   * when the source has them, else the latest published version's prices —
   * so the duplicate is immediately editable + publishable. Versions are
   * NEVER copied (the duplicate starts its own version history at v1).
   */
  async duplicate(planId: string): Promise<{ plan: PlanRow; prices: PlanPriceRow[] }> {
    const source = await this.requirePlan(planId);

    // Derive a free key — the plan key is UNIQUE and the duplicate must not
    // shadow the source's tier mapping.
    let candidate = `${source.key}-copy`;
    let n = 2;
    while (await this.findPlanByKey(candidate)) {
      candidate = `${source.key}-copy-${n}`;
      n += 1;
    }

    const plan = await this.insertOne({
      id: crypto.randomUUID(),
      key: candidate,
      name: `${source.name} (copy)`,
      description: source.description,
      status: 'draft',
      entitlementsJson: source.entitlementsJson,
      sortOrder: source.sortOrder,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as PlanRow);

    // Working price set: draft staging prices if the source has them, else
    // its latest published price book (a duplicate of a published plan
    // starts from its current commercial terms — that's the point of
    // duplicating).
    let srcPrices: PlanPriceRow[] = [];
    const draft = await this.findDraftVersion(source.id);
    if (draft) {
      srcPrices = await this.listPrices(draft.id);
    } else {
      const latest = await this.findLatestPublishedVersion(source.id);
      if (latest) srcPrices = await this.listPrices(latest.id);
    }
    let prices: PlanPriceRow[] = [];
    if (srcPrices.length > 0) {
      prices = await this.writeWorkingPrices(plan.id, srcPrices);
    }
    return { plan, prices };
  }

  /**
   * REPLACE the plan's working price set (the rows the NEXT publish will
   * snapshot). Only ever touches the draft staging version's rows — the
   * delete filter is scoped to that version's id, so published versions'
   * price rows cannot be matched. The route validates shape (integer paise,
   * period enum, sale ≤ list, monthly present) BEFORE calling; the
   * publish-time monthly check remains the final backstop.
   */
  async replaceWorkingPrices(planId: string, prices: PriceInput[]): Promise<PlanPriceRow[]> {
    const plan = await this.requirePlan(planId);
    if (plan.status === 'archived') {
      throw new AppError(
        `Plan '${plan.key}' is archived — its prices cannot be edited.`,
        'PLAN_ARCHIVED',
        409,
      );
    }
    return this.writeWorkingPrices(planId, prices);
  }

  // ── Version immutability surface (deliberately minimal) ────────────────

  /**
   * Update a version row — DRAFT STAGING ROWS ONLY. Throws 409 for published
   * rows: published versions are immutable commercial history (the Phase-G
   * subscriber contract + invoice provenance read them). This method exists
   * so the draft-stamping in `publish` and the immutability guarantee share
   * one chokepoint, and so the Phase-E smoke proves the rejection.
   */
  async updateVersion(
    versionId: string,
    patch: Partial<Pick<PlanVersionRow, 'name' | 'description' | 'entitlementsJson'>>,
  ): Promise<PlanVersionRow> {
    const version = await this.requireVersion(versionId);
    if (version.publishedAt !== null) {
      throw new AppError(
        `PlanVersion ${version.planId}#${version.version} is published and immutable — publish a new version instead of editing history.`,
        'PLAN_VERSION_IMMUTABLE',
        409,
      );
    }
    const [updated] = await this.adapter.update<PlanVersionRow>(
      'planVersion',
      { id: versionId },
      { ...patch },
    );
    return updated ?? version;
  }

  /**
   * Delete a version row — draft staging rows only, same contract as
   * updateVersion. (Published rows are retained forever; even a mistaken
   * publish is corrected by publishing a superseding version, so history
   * stays auditable.)
   */
  async deleteVersion(versionId: string): Promise<void> {
    const version = await this.requireVersion(versionId);
    if (version.publishedAt !== null) {
      throw new AppError(
        `PlanVersion ${version.planId}#${version.version} is published and immutable.`,
        'PLAN_VERSION_IMMUTABLE',
        409,
      );
    }
    await this.adapter.delete('planPrice', { planVersionId: versionId });
    await this.adapter.delete('planVersion', { id: versionId });
  }

  // ── Internals ───────────────────────────────────────────────────────────

  private async requirePlan(id: string): Promise<PlanRow> {
    const plan = await this.findOne({ id });
    if (!plan) throw new NotFoundError(`Plan ${id} not found`);
    return plan;
  }

  private async requireVersion(id: string): Promise<PlanVersionRow> {
    const version = await this.findVersionById(id);
    if (!version) throw new NotFoundError(`PlanVersion ${id} not found`);
    return version;
  }

  /** The plan's draft staging version (publishedAt null), if one exists. */
  private async findDraftVersion(planId: string): Promise<PlanVersionRow | null> {
    const versions = await this.listVersions(planId);
    return versions.find((v) => v.publishedAt === null) ?? null;
  }

  /**
   * Get-or-create the draft staging version, then swap its price rows for
   * `prices`. Creating the staging row snapshots the plan's current working
   * copy (name/description/entitlements) — publish re-stamps it with the
   * then-current copy, so the staging row's content is only ever a
   * placeholder, never the source of truth.
   */
  private async writeWorkingPrices(
    planId: string,
    prices: PriceInput[],
  ): Promise<PlanPriceRow[]> {
    const plan = await this.requirePlan(planId);
    const versions = await this.listVersions(planId);
    let draft = versions.find((v) => v.publishedAt === null) ?? null;
    if (!draft) {
      const nextVersion = (versions[0]?.version ?? 0) + 1; // list is version-desc
      draft = (await this.adapter.insert<PlanVersionRow>('planVersion', {
        id: crypto.randomUUID(),
        planId,
        version: nextVersion,
        name: plan.name,
        description: plan.description,
        entitlementsJson: plan.entitlementsJson,
        publishedAt: null,
        publishedByUserId: null,
        createdAt: new Date(),
      } as unknown as Record<string, unknown>)) as PlanVersionRow;
    }

    // Scoped to the STAGING version only — published price rows live under
    // different planVersionIds and can never be matched by this filter.
    await this.adapter.delete('planPrice', { planVersionId: draft.id });

    const now = new Date();
    for (const p of prices) {
      await this.adapter.insert<PlanPriceRow>('planPrice', {
        id: crypto.randomUUID(),
        planVersionId: draft.id,
        currency: 'INR',
        billingPeriod: p.billingPeriod,
        amountPaise: p.amountPaise,
        saleAmountPaise: p.saleAmountPaise ?? null,
        regionCode: p.regionCode ?? null,
        effectiveFrom: p.effectiveFrom ?? null,
        effectiveTo: p.effectiveTo ?? null,
        active: p.active ?? true,
        createdAt: now,
      } as unknown as Record<string, unknown>);
    }
    return this.listPrices(draft.id);
  }

  /** Parsed entitlements of a version row (defensive — corrupt JSON grants
   * nothing). Shared by the resolver + admin serialization. */
  entitlementsOf(row: { entitlementsJson: string }): EntitlementSet {
    return parseEntitlements(row.entitlementsJson);
  }
}
