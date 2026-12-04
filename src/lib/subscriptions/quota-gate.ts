/**
 * Numeric quota gate (Phase H.1) — plan-driven ceilings on NEW resource
 * creation.
 *
 * ── What this module is ─────────────────────────────────────────────────
 * The boolean entitlement gate (`requireEntitlement`, src/lib/api/
 * entitlements.ts) answers "does the plan include this feature?". This
 * module answers "may the shop create ONE MORE of a counted resource?" —
 * the quota surface the catalogue has carried since Phase E
 * (maxDevices / maxPrinters / maxStaffUsers in entitlementsJson).
 *
 *   requireQuota(shopId, 'maxDevices', currentEnabledAgents)
 *     → void, or throws QuotaExceededError (402) with the upsell payload
 *
 * ── Never-brick contract (roadmap Phase H security note) ───────────────
 * Enforcement ONLY applies to NEW resource creation. Existing devices,
 * printers, queues and orders are never disabled, hidden or deleted by a
 * quota denial — an expired Pro shop with 3 devices sees all 3 stay
 * visible and functional; only the 4th REGISTRATION is blocked (with the
 * renewal route in the payload). Core order flow is never gated.
 *
 * ── Fail-closed, with legacy floors (never a brick) ────────────────────
 * Resolution goes through the Phase-E resolver
 * (resolveEffectiveEntitlementsForShop): catalogue-first, legacy map
 * fallback. The resolver itself never throws for catalogue problems, so
 * the fail-closed path below only triggers when the resolver or the shop
 * fetch genuinely fails — and then evaluates the LEGACY quotas
 * (legacyQuotasFor('free')) instead of throwing:
 *
 *   - maxDevices → 1 (the pre-Phase-H single-device floor: a shop whose
 *     entitlements cannot be read may still link its FIRST device, never
 *     a second — fail-closed on the one quota the legacy model enforced);
 *   - maxPrinters / maxStaffUsers → null (unlimited — the legacy model
 *     never capped these, and bricking printer sync / staff on an
 *     infrastructure error would violate the never-brick principle).
 *
 * The legacy fallback ALWAYS provides numbers, so requireQuota never
 * throws anything but QuotaExceededError — an infrastructure failure can
 * deny an Nth device, but can never 500 the resource-creation path.
 *
 * ── Payload channel ────────────────────────────────────────────────────
 * QuotaExceededError extends AppError; `fail()` in src/lib/api/envelope.ts
 * serializes AppError.context verbatim as `error.details`, so the
 * structured payload reaches every client unchanged:
 *
 *   402 { success: false, error: { code: 'QUOTA_EXCEEDED', message, details: {
 *     quota, limit, current, planKey, effectiveTier, upgradeHint,
 *     renewalRoute } } }
 *
 * (The payload channel already existed — DEVICE_ALREADY_LINKED rides the
 * same `details` field — so no envelope shape change was required.)
 *
 * ── Staff quota note (Phase H.2 finding) ───────────────────────────────
 * 'maxStaffUsers' is enforced here and ready to gate a staff-invite route,
 * but NO such route exists in production today: /shop/staff is an
 * informational page ("no backend staff API yet"), user creation happens
 * only at self-serve shop registration (role 'owner', own new shop) and
 * Clerk linking (role 'owner', shopId null) — neither creates staff FOR
 * AN EXISTING SHOP. When the staff API ships, its invite/creation handler
 * calls requireQuota(shopId, 'maxStaffUsers', currentStaffCount) before
 * inserting the user row.
 */

import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { QuotaExceededError } from '@platform/core/errors';
import type { Shop } from '@platform/core/domain';
import {
  resolveState,
  effectiveTierFor,
  legacyQuotasFor,
} from './legacy-tiers';
import { resolveEffectiveEntitlementsForShop } from './entitlements-v2';

/** The quota keys enforced at resource-creation chokepoints (mirrors the
 * registry's numeric keys — src/lib/subscriptions/features.ts). */
export type EnforcedQuota = 'maxDevices' | 'maxPrinters' | 'maxStaffUsers';

/** Where a shop stands on one quota — the non-throwing resolution every
 * enforcement point (including batch ones like printers/sync) shares. */
export interface QuotaResolution {
  quota: EnforcedQuota;
  /** null = unlimited (no ceiling to enforce). */
  limit: number | null;
  /** The plan key that resolved ('free' on the legacy fallback floor). */
  planKey: string;
  /** The legacy tier key after state resolution (expired → 'free'). */
  effectiveTier: string;
  /** Whether the catalogue or the legacy map answered. */
  source: 'catalogue' | 'legacy';
}

/** The structured upsell payload every quota denial carries (rides the
 * API envelope as error.details — see the module header). */
export interface QuotaExceededPayload {
  /** Which quota was hit ('maxDevices' | 'maxPrinters' | 'maxStaffUsers'). */
  quota: EnforcedQuota;
  /** The ceiling that was reached (never null here — unlimited never denies). */
  limit: number;
  /** The shop's current count of the gated resource (denial context). */
  current: number;
  /** The plan key that resolved (catalogue plan key, or legacy tier). */
  planKey: string;
  /** Effective tier after state resolution ('free' once expired). */
  effectiveTier: string;
  /** Human sentence naming the resource + the renewal/upgrade route. */
  upgradeHint: string;
  /** Where the shopkeeper renews/upgrades (Phase I rebuilds this page). */
  renewalRoute: '/shop/billing';
}

/** The one renewal/upgrade destination every denial points at (roadmap:
 * "4th register blocked with renewal route"). */
export const QUOTA_RENEWAL_ROUTE = '/shop/billing' as const;

/** Human nouns per quota — used in error messages + upgrade hints. */
const QUOTA_NOUN: Record<EnforcedQuota, string> = {
  maxDevices: 'connected device',
  maxPrinters: 'printer',
  maxStaffUsers: 'staff account',
};

/** The legacy-fallback floor a failed resolution degrades to (documented
 * in the module header — numbers, never a throw, never a brick). */
function legacyFloor(quota: EnforcedQuota): QuotaResolution {
  return {
    quota,
    limit: legacyQuotasFor('free')[quota],
    planKey: 'free',
    effectiveTier: 'free',
    source: 'legacy',
  };
}

/**
 * Resolve a shop's standing on one quota. NEVER throws: an unreadable
 * shop or a resolver failure degrades to the legacy free floors (see the
 * module header) so callers on hot paths can rely on getting numbers.
 */
export async function resolveQuotaLimit(
  shopId: string,
  quota: EnforcedQuota,
): Promise<QuotaResolution> {
  try {
    const shop: Pick<Shop, 'subscriptionTier' | 'subscriptionExpiresAt'> | null =
      await repos.shops.findById(shopId);
    if (!shop) return legacyFloor(quota); // unknown shop → fail-closed floors

    const tier = shop.subscriptionTier ?? 'free';
    const state = resolveState(tier, shop.subscriptionExpiresAt);
    const effectiveTier = effectiveTierFor(tier, state);

    // Catalogue-first, legacy fallback inside (never throws for catalogue
    // problems — entitlements-v2's contract).
    const entitlements = await resolveEffectiveEntitlementsForShop(shop);
    return {
      quota,
      limit: entitlements.quotas[quota] ?? null,
      planKey: entitlements.planKey,
      effectiveTier,
      source: entitlements.source,
    };
  } catch {
    // Resolver/shop failure → LEGACY quotas (the documented fail-closed
    // floor). We do NOT throw: quotas must deny, never brick.
    return legacyFloor(quota);
  }
}

/** Build the structured upsell payload (shared by the throwing gate and
 * the non-4xx batch surfaces like printers/sync). Only valid for a
 * LIMITED resolution — unlimited quotas never deny, so never build one. */
export function quotaExceededPayload(
  resolution: QuotaResolution,
  current: number,
): QuotaExceededPayload {
  if (resolution.limit === null) {
    // Programming error: an unlimited quota cannot be exceeded. Fail loud
    // server-side rather than emitting a payload with a bogus limit.
    throw new Error(
      `quotaExceededPayload: quota '${resolution.quota}' is unlimited — nothing to deny`,
    );
  }
  const limit = resolution.limit;
  const plural = limit === 1 ? QUOTA_NOUN[resolution.quota] : `${QUOTA_NOUN[resolution.quota]}s`;
  const expired = resolution.effectiveTier === 'free' && resolution.planKey === 'free';
  return {
    quota: resolution.quota,
    limit,
    current,
    planKey: resolution.planKey,
    effectiveTier: resolution.effectiveTier,
    upgradeHint:
      `Your current plan allows up to ${limit} ${plural}. ` +
      (expired
        ? `Renew or upgrade your subscription to add more.`
        : `Upgrade your subscription to add more.`),
    renewalRoute: QUOTA_RENEWAL_ROUTE,
  };
}

/**
 * Require room for ONE MORE of the gated resource — the Phase-H creation
 * gate. Throws QuotaExceededError (402 + upsell payload) when
 * `currentCount >= limit`; allows when the quota is unlimited (null) or
 * there is headroom.
 *
 * HOT-PATH SAFE: one shop read + one entitlement resolution (the same
 * cost as the boolean gate it replaces); the denial audit is best-effort
 * and can never fail the request path.
 */
export async function requireQuota(
  shopId: string,
  quota: EnforcedQuota,
  currentCount: number,
): Promise<void> {
  const resolution = await resolveQuotaLimit(shopId, quota);
  const { limit } = resolution;

  // Unlimited, or room for one more — allow.
  if (limit === null || currentCount < limit) return;

  // Best-effort denial audit (mirrors requireEntitlement's audit; a
  // logging failure must never change the enforcement answer).
  try {
    const container = getContainer();
    await container.db.insert('auditLog', {
      id: crypto.randomUUID(),
      shopId,
      userId: null,
      action: 'quota.denied',
      entityType: 'subscription',
      entityId: shopId,
      metadata: JSON.stringify({
        quota,
        limit,
        current: currentCount,
        planKey: resolution.planKey,
        effectiveTier: resolution.effectiveTier,
        timestamp: new Date().toISOString(),
      }),
      ip: null,
      createdAt: new Date(),
    });
  } catch {
    // audit log failure is non-fatal
  }

  const plural = limit === 1 ? QUOTA_NOUN[quota] : `${QUOTA_NOUN[quota]}s`;
  throw new QuotaExceededError(
    `QUOTA_EXCEEDED: ${quota} — your current plan allows up to ${limit} ${plural} ` +
      `(you have ${currentCount}). Renew or upgrade your subscription to add more.`,
    // Spread into a plain literal: object-literal types satisfy AppError's
    // Record<string, unknown> context (interfaces carry no index signature).
    { ...quotaExceededPayload(resolution, currentCount) },
  );
}
