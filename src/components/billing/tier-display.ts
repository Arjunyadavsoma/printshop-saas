/**
 * Tier display mapping (subscription 3-tier redesign).
 *
 * ── The contract this module owns ────────────────────────────────────────
 * The platform's INTERNAL plan keys are frozen contract — Shop.subscriptionTier
 * values, catalogue Plan.key rows, the entitlement gates, webhooks and
 * invoices all speak `free | starter | pro | enterprise` and MUST NOT change
 * (existing paying shops depend on them). This module maps those stable keys
 * onto the public 3-tier PRESENTATION only:
 *
 *   free        → displayed as "Starter"   (₹0 forever)
 *   starter     → displayed as "Growth"    (₹199/mo · ₹1,999/yr)
 *   pro         → displayed as "Pro"       (₹499/mo · ₹4,999/yr)
 *   enterprise  → HIDDEN from pricing UI   (legacy/custom contracts keep
 *                 resolving and billing exactly as before)
 *
 * Every surface that shows a tier name to a human resolves through
 * tierDisplayName() — /pricing, /shop/billing and the SubscriptionStrip —
 * so a database seeded before the redesign (catalogue rows still named
 * "Free"/"Starter") renders the new branding with zero data migration.
 * Unknown/custom keys pass through untouched (a shop on a bespoke plan key
 * keeps seeing whatever the platform named it).
 *
 * Marketing notes (Stripe/Slack/Notion pattern applied):
 *   - 3 public tiers, middle tier ("Growth") elevated as Most popular;
 *   - tiers differentiated along VALUE axes the entitlement system actually
 *     gates (analytics, reports, multi_device, delivery_tracking,
 *     advanced_pricing) — never by crippling the core order flow;
 *   - "Contact us" escape hatch only at the top-tier edge (Enterprise).
 */

import type { Feature } from '@/lib/subscriptions/legacy-tiers';

/** Presentation metadata per internal tier key. */
export interface TierDisplayInfo {
  /** The internal plan key — frozen contract, never renamed here. */
  key: string;
  /** Public display name (the 3-tier branding). */
  name: string;
  /** One-line positioning copy for cards. */
  tagline: string;
  /** Position on the value ladder — drives card order + Upgrade/Downgrade math. */
  rank: number;
  /** Shown in the pricing UI? (enterprise = legacy/custom, hidden but alive.) */
  isPublic: boolean;
}

/** The tier→presentation map. Keys are the ONLY stable identifiers here. */
export const TIER_DISPLAY: Record<string, TierDisplayInfo> = {
  free: {
    key: 'free',
    name: 'Starter',
    tagline: 'Take print orders online — free forever.',
    rank: 0,
    isPublic: true,
  },
  starter: {
    key: 'starter',
    name: 'Growth',
    tagline: 'Know your numbers — analytics and daily reports.',
    rank: 1,
    isPublic: true,
  },
  pro: {
    key: 'pro',
    name: 'Pro',
    tagline: 'Multi-device print operations with delivery tracking.',
    rank: 2,
    isPublic: true,
  },
  enterprise: {
    key: 'enterprise',
    name: 'Enterprise',
    tagline: 'Custom contracts — advanced pricing rules and higher limits.',
    rank: 3,
    isPublic: false,
  },
};

/** The public tier ladder in display order: Starter → Growth → Pro. */
export const PUBLIC_TIER_KEYS: readonly string[] = ['free', 'starter', 'pro'];

/** The tier the pricing UI elevates with the "Most popular" treatment. */
export const HIGHLIGHTED_TIER_KEY = 'starter';

/**
 * Resolve the display name for a plan/tier key. Unknown keys fall back to
 * `fallback` (e.g. the catalogue's stored plan name) and finally to the raw
 * key — never an invented label.
 */
export function tierDisplayName(
  key: string | null | undefined,
  fallback?: string | null,
): string {
  if (key && TIER_DISPLAY[key]) return TIER_DISPLAY[key].name;
  const f = fallback?.trim();
  if (f) return f;
  return key ? key : 'Starter';
}

/** Value-ladder rank of a tier key (unknown → -1: below every known tier). */
export function tierRank(key: string | null | undefined): number {
  if (key && TIER_DISPLAY[key]) return TIER_DISPLAY[key].rank;
  return -1;
}

/** Does this tier key appear in the public 3-tier pricing UI? */
export function isPublicTier(key: string | null | undefined): boolean {
  return PUBLIC_TIER_KEYS.includes(key ?? '');
}

/**
 * CTA label for a purchasable tier card on /shop/billing, relative to the
 * plan the shop is on today. Existing actions/routes are reused — this is
 * copy only.
 */
export function tierCtaLabel(targetKey: string, currentKey: string | null | undefined): string {
  if (!currentKey) return 'Choose plan';
  if (targetKey === currentKey) return 'Renew / change period';
  const targetName = tierDisplayName(targetKey);
  return tierRank(targetKey) > tierRank(currentKey)
    ? `Upgrade to ${targetName}`
    : `Downgrade to ${targetName}`;
}

/** Human price suffix per catalogue billing period ("/ month", "/ year"). */
export function periodPriceSuffix(period: string): string {
  switch (period) {
    case 'monthly':
      return '/ month';
    case 'quarterly':
      return '/ quarter';
    case 'half_yearly':
      return '/ half-year';
    case 'yearly':
      return '/ year';
    default:
      return `/ ${period}`;
  }
}

/**
 * The feature comparison rows the tier cards render, in canonical order —
 * labels mirror the closed registry (src/lib/subscriptions/features.ts);
 * inclusion is decided by the CALLER from real entitlement data (the
 * server's plan payload on /shop/billing, the seeded catalogue on /pricing).
 * Only features the entitlement system actually gates appear here.
 */
export const TIER_FEATURE_COMPARISON: readonly { key: Feature; label: string }[] = [
  { key: 'analytics', label: 'Analytics dashboard' },
  { key: 'reports', label: 'Daily business reports' },
  { key: 'multi_device', label: 'Multiple connected devices' },
  { key: 'delivery_tracking', label: 'Per-job delivery tracking' },
  { key: 'advanced_pricing', label: 'Advanced pricing rules' },
];

/** The always-on base row printed at the top of every tier's feature list. */
export const BASE_PLATFORM_FEATURE_LABEL = 'Online shop page + unlimited orders';
