/**
 * Entitlement resolution service v2 (Phase E.3).
 *
 * ── What this module is ─────────────────────────────────────────────────
 * The catalogue-backed replacement for the hard-coded 4-tier map:
 *
 *   resolveEffectiveEntitlements(shopId)
 *     → { features, quotas, planKey, planVersionId, source }
 *
 * Resolution order (roadmap: "entitlement resolution service v2 (plan +
 * overrides → effective set) behind the existing entitlements.ts call
 * sites" — overrides are the Phase-F/G extension point):
 *
 *   1. Read the shop's legacy columns (Shop.subscriptionTier +
 *      subscriptionExpiresAt) and run the SAME state machine as the legacy
 *      gate (grace window, downgrade-to-free on expiry). Phase E maps the
 *      installed base through these columns — no data migration.
 *   2. CATALOGUE: tier → Plan.key → the plan's LATEST PUBLISHED version →
 *      its entitlementsJson (registry-validated parse). This is the source
 *      of truth once the catalogue is seeded.
 *   3. LEGACY FALLBACK: the hard-coded map (legacy-tiers.ts) when the
 *      catalogue cannot answer — tables absent (pre-migration DB),
 *      SUBSCRIPTIONS_ENABLED=false, no published plan for the tier, or a
 *      lookup error. The fail-closed semantics of the old gate are
 *      preserved: the fallback is exactly yesterday's behavior, and the
 *      gate above it still denies on unresolvable shops.
 *
 * ── Zero-behavior-change guarantee ──────────────────────────────────────
 * The seeded catalogue mirrors PLAN_FEATURES exactly (the seed imports the
 * legacy map), so every shop on a current tier resolves to the same
 * features it had yesterday — whether via the catalogue or the fallback.
 * Divergence only happens when an admin PUBLISHES a diverging version,
 * which is the point of the catalogue.
 *
 * ── Grandfathering seam (Phase G wires the subscriber side) ────────────
 * `resolveEntitlementsForVersion(planVersionId)` resolves a SPECIFIC pinned
 * version — the function Phase G's ShopSubscription resolution will call so
 * subscribers keep their purchased terms when a new version is published.
 * Phase E's by-shop resolution uses the latest published version.
 */

import { repos } from '@/lib/repositories';
import type { Shop } from '@platform/core/domain';
import { AppError } from '@platform/core/errors';
import { parseEntitlements, totalQuotas, type TotalQuotas } from './features';
import {
  resolveState,
  effectiveTierFor,
  planFeaturesFor,
  legacyQuotasFor,
} from './legacy-tiers';

// ── SUBSCRIPTIONS_ENABLED flag (Phase E.6) ───────────────────────────────

/** PlatformSetting key gating the whole catalogue surface. */
export const SUBSCRIPTIONS_ENABLED_KEY = 'SUBSCRIPTIONS_ENABLED';

/**
 * Is the subscription catalogue enabled? Default TRUE (absent setting =
 * enabled — the catalogue is the going-forward source of truth and the flag
 * exists as the rollback switch, roadmap Phase E: "code flag
 * SUBSCRIPTIONS_ENABLED gates all new routes"). Only the explicit string
 * 'false' (case-insensitive, trimmed) disables it — a corrupt/blank value
 * must not silently switch the platform's commercial model off.
 *
 * Read failures default to ENABLED: the settings table is not load-bearing
 * for resolution (the catalogue lookup itself falls back to legacy on any
 * error), and a missing table in a pre-migration DB must not 503 reads.
 */
export async function isSubscriptionsCatalogueEnabled(): Promise<boolean> {
  try {
    const row = await repos.platformSettings.findByKey(SUBSCRIPTIONS_ENABLED_KEY);
    if (!row) return true;
    return row.value.trim().toLowerCase() !== 'false';
  } catch {
    return true;
  }
}

/**
 * Admin-route guard: throws 503 SUBSCRIPTIONS_DISABLED when the catalogue is
 * explicitly off. Entitlement RESOLUTION never calls this — it falls back to
 * the legacy map instead (nothing user-facing breaks when the flag is off;
 * only the catalogue management surface returns a clear error).
 */
export async function assertSubscriptionsCatalogueEnabled(): Promise<void> {
  if (!(await isSubscriptionsCatalogueEnabled())) {
    throw new AppError(
      'The subscription catalogue is disabled (SUBSCRIPTIONS_ENABLED=false). Re-enable it in Admin → Settings to manage plans.',
      'SUBSCRIPTIONS_DISABLED',
      503,
    );
  }
}

// ── Resolution ───────────────────────────────────────────────────────────

/** The effective entitlement set every consumer (gates, summaries, Phase H
 * enforcement) resolves through. Superset of the task's minimal shape: the
 * plan id/name ride along so the subscription summary populates its
 * catalogue fields from ONE resolution instead of a second lookup. */
export interface EffectiveEntitlements {
  /** Granted boolean feature keys (registry-validated). */
  features: string[];
  /** Numeric quotas; null = unlimited. */
  quotas: TotalQuotas;
  /** The plan key that resolved ('free' fallback for unknown tiers). */
  planKey: string;
  /** Catalogue plan id; null on the legacy path. */
  planId: string | null;
  /** Published version's display name; null on the legacy path. */
  planName: string | null;
  /** Published PlanVersion id (the grandfathering pin); null on legacy. */
  planVersionId: string | null;
  /** Where the answer came from — 'legacy' means the hard-coded map. */
  source: 'catalogue' | 'legacy';
}

/** Legacy-path result (the pre-Phase-E answer, verbatim). */
function legacyResult(effectiveTier: string): EffectiveEntitlements {
  return {
    features: planFeaturesFor(effectiveTier),
    quotas: legacyQuotasFor(effectiveTier),
    planKey: effectiveTier,
    planId: null,
    planName: null,
    planVersionId: null,
    source: 'legacy',
  };
}

/**
 * Resolve a shop's effective entitlements from its (already-fetched) row.
 * Never throws for catalogue-side problems — any lookup failure falls back
 * to the legacy map, preserving the old gate's fail-closed posture (the
 * CALLER's shop fetch is the only remaining failure point, exactly as
 * before Phase E).
 *
 * Shared by isEntitled/getSubscriptionStatus (which already hold the shop)
 * and resolveEffectiveEntitlements (which fetches it).
 */
export async function resolveEffectiveEntitlementsForShop(
  shop: Pick<Shop, 'subscriptionTier' | 'subscriptionExpiresAt'>,
): Promise<EffectiveEntitlements> {
  const tier = shop.subscriptionTier ?? 'free';
  const state = resolveState(tier, shop.subscriptionExpiresAt);
  const effectiveTier = effectiveTierFor(tier, state);

  // Catalogue-first. An archived plan still resolves (grandfathering — the
  // latest PUBLISHED version is what the installed base bought); only the
  // flag, missing tables or a missing plan push us to legacy.
  if (await isSubscriptionsCatalogueEnabled()) {
    try {
      const found = await repos.plans.findLatestPublishedVersionByKey(effectiveTier);
      if (found) {
        const set = parseEntitlements(found.version.entitlementsJson);
        return {
          features: set.features,
          quotas: totalQuotas(set.quotas),
          planKey: found.plan.key,
          planId: found.plan.id,
          // The VERSION's name — the published commercial snapshot, which
          // is what a subscriber bought (the plan row's name is a draft).
          planName: found.version.name,
          planVersionId: found.version.id,
          source: 'catalogue',
        };
      }
    } catch {
      // Catalogue tables absent (pre-migration DB), adapter error, or a
      // corrupt row — the legacy map is the documented fallback. NOT a
      // silent grant: legacy mirrors pre-Phase-E behavior exactly.
    }
  }

  return legacyResult(effectiveTier);
}

/**
 * Resolve a shop's effective entitlements by id — the public Phase-E entry
 * point. Unknown/missing shop → the FREE legacy set (callers like
 * isEntitled fail closed on unknown shops; resolvers must never invent
 * paid features for a shop they cannot read).
 */
export async function resolveEffectiveEntitlements(
  shopId: string,
): Promise<EffectiveEntitlements> {
  let shop: Pick<Shop, 'subscriptionTier' | 'subscriptionExpiresAt'> | null = null;
  try {
    shop = await repos.shops.findById(shopId);
  } catch {
    shop = null;
  }
  if (!shop) return legacyResult('free');
  return resolveEffectiveEntitlementsForShop(shop);
}

/**
 * Resolve the entitlements of a SPECIFIC published PlanVersion — the
 * grandfathering seam. Phase G's ShopSubscription carries planVersionId;
 * when a plan publishes v2, subscribers pinned to v1 resolve HERE (their
 * purchased terms) while new/latest resolution moves to v2. Returns null
 * when the version is missing or not published (an unpublished staging row
 * is not purchasable terms — fail-closed).
 */
export async function resolveEntitlementsForVersion(
  planVersionId: string,
): Promise<EffectiveEntitlements | null> {
  try {
    const version = await repos.plans.findVersionById(planVersionId);
    if (!version || version.publishedAt === null) return null;
    const plan = await repos.plans.findPlanById(version.planId);
    const set = parseEntitlements(version.entitlementsJson);
    return {
      features: set.features,
      quotas: totalQuotas(set.quotas),
      planKey: plan?.key ?? 'unknown',
      planId: version.planId,
      planName: version.name,
      planVersionId: version.id,
      source: 'catalogue',
    };
  } catch {
    return null;
  }
}
