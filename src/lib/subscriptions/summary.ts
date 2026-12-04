/**
 * Subscription summary for devices and dashboards (Phase B.2).
 *
 * One server-side function that produces the subscription block served to
 * PrintEXE (via companion/shop-snapshot), the web dashboard, and (later)
 * Android — the numbers are ALWAYS server-computed and identical on every
 * platform.
 *
 * SOURCE OF TRUTH (Phase E): the legacy columns (Shop.subscriptionTier +
 * Shop.subscriptionExpiresAt) remain the shop's commercial state, but they
 * now resolve through the catalogue pipeline
 * (src/lib/subscriptions/entitlements-v2.ts): tier → published plan version
 * → entitlementsJson. planId/planName populate from the catalogue when it
 * can answer; when it cannot (pre-migration DB, SUBSCRIPTIONS_ENABLED=false,
 * tier without a published plan) they stay null and the features fall back
 * to the legacy map — the wire shape clients were promised in Phase B.
 *
 * NEVER extend this with client-computed prices — price resolution
 * (Phase F) stays server-side behind resolvePrice.
 */

import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { resolveState, planFeaturesFor, effectiveTierFor } from '@/lib/subscriptions/legacy-tiers';
import { resolveEffectiveEntitlementsForShop } from '@/lib/subscriptions/entitlements-v2';
import { currentEntitlementsRev } from '@/lib/sync/outbox';

export interface SubscriptionSummary {
  /** Current tier key (legacy column). Free shops: 'free'. */
  tier: string;
  /** Human-readable plan name; null until the Phase-E catalogue maps it. */
  planName: string | null;
  /** Phase-E catalogue plan id; null until the catalogue ships. */
  planId: string | null;
  /** active | grace | expired | suspended | canceled (see entitlements lib). */
  status: string;
  /** Effective tier after state resolution (expired → 'free'). */
  effectiveTier: string;
  /** Subscription expiry (legacy column), ISO string or null. */
  expiresAt: string | null;
  /** Renewal timestamp once Phase-G billing owns the lifecycle; null now. */
  renewsAt: string | null;
  /** Feature keys the shop is currently entitled to (server-resolved). */
  entitlements: string[];
  /** Monotonic rev of the last subscription.updated sync event (0 = none
   *  emitted yet). Devices compare this to decide whether their cached
   *  subscription block is stale. */
  entitlementsRev: number;
}

/** Resolve the shop's current subscription summary (server-authoritative). */
export async function getSubscriptionSummary(shopId: string): Promise<SubscriptionSummary | null> {
  const shop = await repos.shops.findById(shopId);
  if (!shop) return null;

  const tier = shop.subscriptionTier ?? 'free';
  const state = resolveState(tier, shop.subscriptionExpiresAt);
  const effectiveTier = effectiveTierFor(tier, state);

  // Phase E: one catalogue-first resolution feeds features AND the
  // planId/planName fields — no second lookup, no drift between the
  // entitlements list and the plan identity in the same block.
  const effective = await resolveEffectiveEntitlementsForShop(shop);
  const entitlements =
    effective.source === 'catalogue' ? effective.features : planFeaturesFor(effectiveTier);

  let entitlementsRev = 0;
  try {
    entitlementsRev = await currentEntitlementsRev(shopId);
  } catch {
    entitlementsRev = 0; // outbox not yet migrated — no events emitted yet
  }

  // Phase G: the billing lifecycle owns the renewal timestamp. The shop's
  // OCCUPYING ShopSubscription supplies it: currentPeriodEnd for
  // auto-renewing providers (razorpay mandate), null once a cancel is
  // scheduled or the term is prepaid (renewal = a NEW checkout, never an
  // automatic charge). No occupying row (legacy/manual tiers, pre-G data)
  // → null — the wire shape clients were promised in Phase B.
  let renewsAt: string | null = null;
  try {
    const { repos } = await import('@/lib/repositories');
    const sub = await repos.subscriptions.findOccupying(shopId);
    if (sub && !sub.cancelAtPeriodEnd && sub.provider !== 'prepaid' && sub.provider !== 'manual') {
      renewsAt = (sub.currentPeriodEnd as Date).toISOString();
    }
  } catch {
    renewsAt = null; // billing tables absent (pre-migration DB) — keep null
  }

  return {
    tier,
    planName: effective.planName, // populated when the catalogue resolved
    planId: effective.planId, // populated when the catalogue resolved
    status: state,
    effectiveTier,
    expiresAt: shop.subscriptionExpiresAt ? shop.subscriptionExpiresAt.toISOString() : null,
    renewsAt,
    entitlements,
    entitlementsRev,
  };
}

/**
 * Append the `subscription.updated` outbox event so every connected
 * device re-renders immediately — call sites mutate subscription state
 * and then call this.
 */
export async function publishSubscriptionUpdated(shopId: string): Promise<void> {
  const { appendSyncEvent } = await import('@/lib/sync/outbox');
  const summary = await getSubscriptionSummary(shopId);
  await appendSyncEvent({
    shopId,
    kind: 'subscription.updated',
    entityId: shopId,
    payload: summary
      ? {
          tier: summary.tier,
          status: summary.status,
          effectiveTier: summary.effectiveTier,
          expiresAt: summary.expiresAt,
          entitlements: summary.entitlements,
        }
      : null,
  });
  // Realtime wake-up for dashboards (best-effort).
  try {
    const { shopChannel } = await import('@platform/core/interfaces');
    void getContainer().realtime
      .publish(shopChannel(shopId), 'subscription.updated', { shopId })
      .catch(() => {});
  } catch {
    // realtime unavailable — devices get the change via the next delta pull
  }
}
