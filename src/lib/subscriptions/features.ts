/**
 * FeatureDefinition registry (Phase E.1) — the code-side catalogue of every
 * entitlement key a plan may grant.
 *
 * ── Why a code registry and not a table ─────────────────────────────────
 * Deliverable 8 §2 sketched FeatureDefinition as a Prisma model, but the
 * roadmap's Phase E calls it a REGISTRY: feature keys are load-bearing API
 * contract (the 4 enforced chokepoints match on 'analytics'/'multi_device'/…)
 * and enforcement semantics (boolean vs numeric quota) are code behavior, not
 * admin-editable data. A table would let a stray INSERT invent a feature
 * nothing enforces — the registry keeps the set closed and type-checked.
 * Admins grant FROM this registry (plan editor checkboxes + quota inputs);
 * they cannot extend it. Adding a feature = a code change here + the
 * enforcement chokepoint (Phase H pattern).
 *
 * ── The entitlements JSON shape ─────────────────────────────────────────
 * Plan.entitlementsJson / PlanVersion.entitlementsJson both hold:
 *
 *   { "features": ["analytics", "reports"],
 *     "quotas":   { "maxDevices": 10, "maxPrinters": 10, "maxStaffUsers": 10 } }
 *
 * `features` lists BOOLEAN keys (absent = false — fail-closed by omission).
 * `quotas` holds NUMERIC keys; a missing quota means null/unlimited in the
 * legacy mapping but catalogue-published plans always carry all three (the
 * seed does; the editor form defaults them) so the resolver's shape stays
 * total. Parsed defensively everywhere (a corrupt blob grants nothing).
 */

/** Boolean feature keys — the exact gate keys enforced by the 4 live
 * chokepoints today (src/lib/api/entitlements.ts call sites), kept verbatim
 * so the catalogue is a superset of the legacy model, never a rename. */
export type BooleanFeatureKey =
  | 'analytics'
  | 'reports'
  | 'multi_device'
  | 'delivery_tracking'
  | 'advanced_pricing';

/** Numeric quota keys (Phase H enforces them at register/pair, printers/sync
 * and staff invite; Phase E only carries + resolves them). */
export type QuotaKey = 'maxDevices' | 'maxPrinters' | 'maxStaffUsers';

/** How a feature key is granted + enforced. */
export type FeatureKind = 'boolean' | 'numeric';

export interface FeatureDefinition {
  /** Registry key — the exact string stored in entitlementsJson. */
  key: BooleanFeatureKey | QuotaKey;
  /** Human label for the admin plan editor. */
  label: string;
  /** What granting it does, for tooltips. */
  description: string;
  kind: FeatureKind;
}

/** The closed registry. `parseEntitlements` drops any key not listed here —
 * a typo'd or future key in a JSON blob can never surface as granted. */
export const FEATURE_REGISTRY: readonly FeatureDefinition[] = [
  {
    key: 'analytics',
    label: 'Analytics dashboard',
    description: 'Shop analytics dashboard + the snapshot analytics block (gates /shops/me/analytics and companion/shop-snapshot).',
    kind: 'boolean',
  },
  {
    key: 'reports',
    label: 'Daily reports',
    description: 'Daily business reports export (gates /shops/me/reports/daily).',
    kind: 'boolean',
  },
  {
    key: 'multi_device',
    label: 'Multiple devices',
    description: 'More than one connected Windows installation (gates agents/register, companion/pairing/begin, companion/pair).',
    kind: 'boolean',
  },
  {
    key: 'delivery_tracking',
    label: 'Delivery tracking',
    description: 'Per-job cloud delivery tracking (PrintDeliveryAttempt timeline).',
    kind: 'boolean',
  },
  {
    key: 'advanced_pricing',
    label: 'Advanced pricing rules',
    description: 'Advanced/slab pricing rules beyond the base per-size price book.',
    kind: 'boolean',
  },
  {
    key: 'maxDevices',
    label: 'Device limit',
    description: 'Maximum simultaneously-connected print agents (quota, enforced from Phase H).',
    kind: 'numeric',
  },
  {
    key: 'maxPrinters',
    label: 'Printer limit',
    description: 'Maximum enabled printers per shop (quota, enforced from Phase H).',
    kind: 'numeric',
  },
  {
    key: 'maxStaffUsers',
    label: 'Staff accounts limit',
    description: 'Maximum operator/staff accounts per shop (quota, enforced from Phase H).',
    kind: 'numeric',
  },
] as const;

const REGISTRY_KEYS: ReadonlySet<string> = new Set(FEATURE_REGISTRY.map((f) => f.key));
const BOOLEAN_KEYS: ReadonlySet<string> = new Set(
  FEATURE_REGISTRY.filter((f) => f.kind === 'boolean').map((f) => f.key),
);
const QUOTA_KEYS: readonly QuotaKey[] = FEATURE_REGISTRY.filter(
  (f) => f.kind === 'numeric',
).map((f) => f.key as QuotaKey);

/** All valid boolean feature keys (plan-editor checkbox list). */
export const BOOLEAN_FEATURE_KEYS: readonly BooleanFeatureKey[] =
  FEATURE_REGISTRY.filter((f) => f.kind === 'boolean').map((f) => f.key as BooleanFeatureKey);

/** All valid quota keys (plan-editor numeric inputs), in registry order. */
export const QUOTA_FEATURE_KEYS: readonly QuotaKey[] = QUOTA_KEYS;

/** Is `key` a known registry key? */
export function isKnownFeatureKey(key: string): key is BooleanFeatureKey | QuotaKey {
  return REGISTRY_KEYS.has(key);
}

/** The parsed entitlements map (the shape every entitlementsJson holds). */
export interface EntitlementSet {
  /** Granted boolean feature keys (registry-validated). */
  features: string[];
  /** Numeric quotas; null = unlimited / not set. */
  quotas: Partial<Record<QuotaKey, number | null>>;
}

/**
 * Parse + VALIDATE a stored entitlementsJson blob, fail-closed:
 * - non-JSON / non-object → the empty set (nothing granted);
 * - unknown feature keys are DROPPED (a typo or a key removed from the
 *   registry can never grant anything);
 * - non-positive / non-finite quota values are dropped (null = unlimited).
 */
export function parseEntitlements(raw: unknown): EntitlementSet {
  let parsed: unknown;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { features: [], quotas: {} };
    }
  } else {
    parsed = raw;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { features: [], quotas: {} };
  }
  const obj = parsed as { features?: unknown; quotas?: unknown };

  const features = Array.isArray(obj.features)
    ? obj.features.filter(
        (f): f is string => typeof f === 'string' && BOOLEAN_KEYS.has(f),
      )
    : [];

  const quotas: Partial<Record<QuotaKey, number | null>> = {};
  if (obj.quotas && typeof obj.quotas === 'object' && !Array.isArray(obj.quotas)) {
    for (const q of QUOTA_KEYS) {
      const v = (obj.quotas as Record<string, unknown>)[q];
      if (v === null) {
        quotas[q] = null; // explicit unlimited
      } else if (typeof v === 'number' && Number.isInteger(v) && v > 0) {
        quotas[q] = v;
      }
      // anything else (absent, 0, negative, float, garbage) → key omitted
      // (resolvers treat omitted as unlimited for legacy compat).
    }
  }

  return { features, quotas };
}

/**
 * Serialize an entitlement set for storage (Plan.entitlementsJson /
 * PlanVersion.entitlementsJson). Inverse of parseEntitlements for
 * registry-valid input; the route layer validates BEFORE calling so stored
 * blobs are always well-formed.
 */
export function stringifyEntitlements(set: EntitlementSet): string {
  const features = [...new Set(set.features)].filter((f) => BOOLEAN_KEYS.has(f));
  const quotas: Record<string, number | null> = {};
  for (const q of QUOTA_KEYS) {
    const v = set.quotas[q];
    if (v === null || (typeof v === 'number' && Number.isInteger(v) && v > 0)) {
      quotas[q] = v;
    }
  }
  return JSON.stringify({ features, quotas });
}

/**
 * The total quota shape the resolver returns — every key present, null =
 * unlimited. Keeps the Phase-E wire contract total (clients never see a
 * missing key) while tolerating blobs that omit quotas.
 */
export type TotalQuotas = Record<QuotaKey, number | null>;

/** Fill a partial quota map to the total shape (missing → null/unlimited). */
export function totalQuotas(quotas: Partial<Record<QuotaKey, number | null>>): TotalQuotas {
  return {
    maxDevices: quotas.maxDevices ?? null,
    maxPrinters: quotas.maxPrinters ?? null,
    maxStaffUsers: quotas.maxStaffUsers ?? null,
  };
}
