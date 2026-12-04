/**
 * Subscription summary for devices and dashboards (Phase B.2).
 *
 * One server-side function that produces the subscription block served to
 * PrintEXE (via companion/shop-snapshot), the web dashboard, and (later)
 * Android — the numbers are ALWAYS server-computed and identical on every
 * platform.
 *
 * TODAY (pre-Phase-E): the source of truth is the two legacy columns
 * (Shop.subscriptionTier + Shop.subscriptionExpiresAt) resolved through
 * the entitlements lib. The wire shape below is the FINAL Phase-E shape
 * (planId/planName/status/renewsAt/entitlements/entitlementsRev): the
 * fields the catalogue doesn't populate yet are null, so clients written
 * against the final contract degrade gracefully now and light up when
 * Phase E ships.
 *
 * NEVER extend this with client-computed prices — price resolution
 * (Phase F) stays server-side behind resolvePrice.
 */

import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { resolveState, planFeaturesFor } from '@/lib/api/entitlements';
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
  const effectiveTier =
    state === 'expired' || state === 'canceled' || state === 'suspended' ? 'free' : tier;
  const entitlements = planFeaturesFor(effectiveTier);

  let entitlementsRev = 0;
  try {
    entitlementsRev = await currentEntitlementsRev(shopId);
  } catch {
    entitlementsRev = 0; // outbox not yet migrated — no events emitted yet
  }

  return {
    tier,
    planName: null, // Phase E: resolved from the published catalogue
    planId: null, // Phase E
    status: state,
    effectiveTier,
    expiresAt: shop.subscriptionExpiresAt ? shop.subscriptionExpiresAt.toISOString() : null,
    renewsAt: null, // Phase G: billing lifecycle owns this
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
