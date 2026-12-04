import { repos } from '@/lib/repositories';
import { EntitlementRequiredError } from '@platform/core/errors';
import { getContainer } from '@/lib/container';
import { resolveEffectiveEntitlementsForShop } from '@/lib/subscriptions/entitlements-v2';
import {
  resolveState as resolveStateImpl,
  planFeaturesFor as planFeaturesForImpl,
} from '@/lib/subscriptions/legacy-tiers';

/**
 * Entitlements middleware — checks if a shop's subscription is active
 * and the requested feature is available in their plan.
 *
 * BEHAVIOR: FAIL-CLOSED. If the subscription status cannot be verified
 * (DB error, missing shop, etc.), access is DENIED for non-free features.
 * Free features are always allowed.
 *
 * Subscription states:
 *   active     — subscription is current, all plan features available
 *   grace      — subscription expired but within 7-day grace period, features still work
 *   expired    — grace period elapsed, downgraded to free
 *   suspended  — manually suspended by admin, all non-free features blocked
 *   canceled   — subscription canceled, downgraded to free
 *
 * Plans (legacy map — the fallback; the Phase-E catalogue is the primary
 * source once seeded, mirroring this map exactly):
 *   free       — basic print ordering (always available, no subscription needed)
 *   starter    — + analytics + daily reports
 *   pro        — + multiple devices + delivery tracking
 *   enterprise — + advanced pricing + priority support
 *
 * ── Phase E integration ─────────────────────────────────────────────────
 * isEntitled/requireEntitlement/getSubscriptionStatus now consult the
 * catalogue resolver FIRST (src/lib/subscriptions/entitlements-v2.ts):
 * tier → published plan version → entitlementsJson. The hard-coded map
 * above remains the fallback for pre-migration databases, a disabled
 * catalogue (SUBSCRIPTIONS_ENABLED=false) and tiers without a published
 * plan — so the 4 existing call sites (analytics, reports/daily,
 * shop-snapshot analytics block, agents/register + companion pairing
 * multi_device gates) behave IDENTICALLY for current tiers. The fail-closed
 * contract is unchanged: a shop that cannot be read denies non-free
 * features, a catalogue that cannot answer falls back, and neither path
 * ever invents a grant.
 */

// Phase-B surface, re-exported for import-path stability (the tier model
// moved to legacy-tiers.ts in Phase E to avoid a module cycle with the v2
// resolver — see that file's header).
export type {
  Feature,
  SubscriptionState,
} from '@/lib/subscriptions/legacy-tiers';
export { resolveState, planFeaturesFor } from '@/lib/subscriptions/legacy-tiers';

import type { Feature, SubscriptionState } from '@/lib/subscriptions/legacy-tiers';
import { effectiveTierFor } from '@/lib/subscriptions/legacy-tiers';

/**
 * Check if a shop is entitled to a feature.
 * FAIL-CLOSED: returns false on error for non-free features.
 * Catalogue-first (Phase E); legacy map fallback — see the module header.
 */
export async function isEntitled(shopId: string, feature: Feature): Promise<boolean> {
  try {
    const shop = await repos.shops.findById(shopId);
    if (!shop) return false; // fail-closed: unknown shop

    // Phase E: catalogue-first resolution. The resolver itself never throws
    // for catalogue problems (legacy fallback inside), so the only throwing
    // step is the shop fetch above — identical failure surface to the
    // pre-Phase-E gate.
    const effective = await resolveEffectiveEntitlementsForShop(shop);
    return effective.features.includes(feature);
  } catch {
    // FAIL-CLOSED: if we can't verify, deny non-free features
    return false;
  }
}

/**
 * Require a feature — throws EntitlementRequiredError if not entitled.
 * FAIL-CLOSED: throws on error.
 *
 * Phase H: the denial is machine-distinguishable from a generic 403 —
 * error.code ENTITLEMENT_REQUIRED (the same code the register/pair device
 * gates already emit) with 403 semantics preserved, plus a structured
 * upsell payload in error.details: { feature, planKey, effectiveTier,
 * upgradeHint, renewalRoute }. Clients (the dashboard analytics card,
 * PrintEXE) key on the code and render the upgrade route instead of a
 * bare error — the roadmap's "every denial carries the upsell payload
 * (fixes analytics-403 UX)".
 */
export async function requireEntitlement(shopId: string, feature: Feature): Promise<void> {
  let entitled = false;
  // Best-effort resolution context for the denial payload — the DENIAL
  // answer itself never depends on these succeeding.
  let planKey = 'free';
  let effectiveTier = 'free';

  try {
    const shop = await repos.shops.findById(shopId);
    if (shop) {
      const tier = shop.subscriptionTier ?? 'free';
      const state = resolveStateImpl(tier, shop.subscriptionExpiresAt);
      effectiveTier = effectiveTierFor(tier, state);
      const effective = await resolveEffectiveEntitlementsForShop(shop);
      planKey = effective.planKey;
      entitled = effective.features.includes(feature);
    } // no shop → entitled stays false (fail-closed, same as isEntitled)
  } catch {
    entitled = false; // FAIL-CLOSED: if we can't verify, deny non-free features
  }

  if (entitled) return;

  // Audit log the denial
  try {
    const container = getContainer();
    await container.db.insert('auditLog', {
      id: crypto.randomUUID(),
      shopId,
      userId: null,
      action: 'entitlement.denied',
      entityType: 'subscription',
      entityId: shopId,
      metadata: JSON.stringify({ feature, planKey, effectiveTier, timestamp: new Date().toISOString() }),
      ip: null,
      createdAt: new Date(),
    });
  } catch {
    // audit log failure is non-fatal
  }

  const lapsed = effectiveTier !== planKey;
  throw new EntitlementRequiredError(
    `ENTITLEMENT_REQUIRED: ${feature} — ${lapsed ? 'your subscription has lapsed; renew' : 'your current plan does not include this feature; upgrade'} to unlock it.`,
    {
      feature,
      planKey,
      effectiveTier,
      upgradeHint:
        `${lapsed ? 'Renew your subscription' : 'Upgrade your plan'} to unlock ${feature}.`,
      renewalRoute: '/shop/billing',
    },
  );
}

/**
 * Get the shop's current subscription status.
 * The `features` list is resolved through the same catalogue-first pipeline
 * as isEntitled (Phase E) — one resolver, zero drift between the gate and
 * what status consumers see.
 */
export async function getSubscriptionStatus(shopId: string): Promise<{
  tier: string;
  effectiveTier: string;
  state: SubscriptionState;
  isActive: boolean;
  expiresAt: Date | null;
  inGracePeriod: boolean;
  daysUntilExpiry: number | null;
  features: Feature[];
}> {
  try {
    const shop = await repos.shops.findById(shopId);
    if (!shop) {
      return {
        tier: 'free', effectiveTier: 'free', state: 'active',
        isActive: true, expiresAt: null, inGracePeriod: false,
        daysUntilExpiry: null, features: [],
      };
    }

    const tier = shop.subscriptionTier ?? 'free';
    const expiresAt = shop.subscriptionExpiresAt;
    const state = resolveStateImpl(tier, expiresAt);
    const effectiveTier = effectiveTierFor(tier, state);

    const now = new Date();
    let daysUntilExpiry: number | null = null;
    if (expiresAt) {
      daysUntilExpiry = Math.ceil((expiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
    }

    // Catalogue-first features (legacy map when the catalogue can't answer).
    const effective = await resolveEffectiveEntitlementsForShop(shop);

    return {
      tier,
      effectiveTier,
      state,
      isActive: state === 'active' || state === 'grace',
      expiresAt,
      inGracePeriod: state === 'grace',
      daysUntilExpiry,
      features: effective.features as Feature[],
    };
  } catch {
    // FAIL-CLOSED: on error, return free tier (no paid features)
    return {
      tier: 'free', effectiveTier: 'free', state: 'expired',
      isActive: false, expiresAt: null, inGracePeriod: false,
      daysUntilExpiry: null, features: [],
    };
  }
}
