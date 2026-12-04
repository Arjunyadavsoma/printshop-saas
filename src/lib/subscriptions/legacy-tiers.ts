/**
 * Legacy tier model (Phase E extraction of the pre-catalogue entitlement
 * source of truth).
 *
 * ── Why this module exists ──────────────────────────────────────────────
 * Before Phase E, the tier→features map, the grace-period state machine and
 * `planFeaturesFor` lived inside `src/lib/api/entitlements.ts` next to the
 * gate functions. Phase E's resolver (`entitlements-v2.ts`) needs THE SAME
 * logic as its legacy fallback, and `entitlements.ts` needs the resolver —
 * importing both ways would be a module cycle. The tier model moves here
 * (unchanged semantics, byte-for-byte the same map) and `entitlements.ts`
 * re-exports the Phase-B surface (`resolveState`, `planFeaturesFor`,
 * `Feature`, `SubscriptionState`) so every existing import keeps working.
 *
 * ── What "legacy" means now ─────────────────────────────────────────────
 * The legacy map remains the FALLBACK when the catalogue is unusable:
 * tables not yet migrated, SUBSCRIPTIONS_ENABLED=false, a tier key with no
 * published plan, or a corrupt catalogue row. It must keep mirroring what
 * production enforces today — `prisma/subscription-seed.ts` imports
 * PLAN_FEATURES to seed the catalogue from THIS map so the two can never
 * drift while the installed base maps over.
 */

/** Boolean feature keys enforced at the 4 live chokepoints (kept verbatim
 * from the pre-Phase-E gate; the catalogue's boolean registry is a superset
 * with the SAME keys — src/lib/subscriptions/features.ts). */
export type Feature =
  | 'analytics'
  | 'reports'
  | 'multi_device'
  | 'delivery_tracking'
  | 'advanced_pricing';

/** Lifecycle states derived from tier + expiry (see resolveState). */
export type SubscriptionState = 'active' | 'grace' | 'expired' | 'suspended' | 'canceled';

/** The hard-coded pre-catalogue tier→features map. EXACTLY today's model —
 * do not "improve" it here; catalogue changes happen by publishing plan
 * versions. */
export const PLAN_FEATURES: Record<string, Feature[]> = {
  free: [],
  starter: ['analytics', 'reports'],
  pro: ['analytics', 'reports', 'multi_device', 'delivery_tracking'],
  enterprise: ['analytics', 'reports', 'multi_device', 'delivery_tracking', 'advanced_pricing'],
};

/** Grace window after expiry before the downgrade to free (matches the
 * subscription architecture's default grace — Deliverable 5 §6.2). */
export const GRACE_PERIOD_DAYS = 7;

/**
 * Determine the subscription state from the shop's tier + expiry.
 * (Phase B.2 export — one state resolver shared by the entitlement gate and
 * the device summary; moved here in Phase E, re-exported from
 * entitlements.ts for import-path stability.)
 */
export function resolveState(tier: string, expiresAt: Date | null): SubscriptionState {
  // Free tier is always active
  if (tier === 'free') return 'active';

  // No expiry = active (manually set or lifetime)
  if (!expiresAt) return 'active';

  const now = new Date();
  if (expiresAt > now) return 'active';

  // Expired — check grace period
  const graceEnd = new Date(expiresAt.getTime() + GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
  if (now <= graceEnd) return 'grace';

  return 'expired';
}

/** Feature list per tier — legacy map lookup (unknown tier → free = none). */
export function planFeaturesFor(tier: string): Feature[] {
  return PLAN_FEATURES[tier] ?? [];
}

/**
 * The effective tier after state resolution: expired/canceled/suspended
 * shops are downgraded to 'free' terms (the pre-Phase-E downgrade rule the
 * catalogue resolver must reproduce when mapping tiers to plan keys).
 */
export function effectiveTierFor(tier: string, state: SubscriptionState): string {
  return state === 'expired' || state === 'canceled' || state === 'suspended' ? 'free' : tier;
}

/**
 * Legacy quota semantics, made explicit for the v2 resolver's fallback:
 * TODAY's enforcement caps a shop at ONE connected device unless it holds
 * the `multi_device` feature (agents/register + companion pairing gates);
 * printers and staff accounts have NO cap. null = unlimited — the same
 * convention as Deliverable 8's nullable limit columns. Phase H starts
 * enforcing catalogue quotas; until then these values only describe the
 * installed base's current reality.
 */
export function legacyQuotasFor(effectiveTier: string): {
  maxDevices: number | null;
  maxPrinters: number | null;
  maxStaffUsers: number | null;
} {
  const features = planFeaturesFor(effectiveTier);
  return {
    maxDevices: features.includes('multi_device') ? null : 1,
    maxPrinters: null,
    maxStaffUsers: null,
  };
}
