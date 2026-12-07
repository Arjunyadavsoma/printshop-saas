/**
 * PRINTELYX subscription catalogue seed (Phase E.2).
 *
 * Seeds the four plans that map the installed base onto the catalogue with
 * ZERO behavior change (roadmap Phase E: "free plan maps installed base
 * with zero behavior change"; Deliverable 5 §2: "the four existing tier
 * names (free/starter/pro/enterprise) become the initial four plans — free
 * publishes with price 0 so the installed base maps without term changes"):
 *
 *   - Feature sets mirror the legacy PLAN_FEATURES map EXACTLY (imported
 *     from src/lib/subscriptions/legacy-tiers.ts, not restated — the seed
 *     and the fallback cannot drift).
 *   - Numeric quotas are additive (registry keys; enforcement is Phase H —
 *     carrying them now is the point of the catalogue).
 *   - Each plan is published as PlanVersion 1 with its price book: free =
 *     monthly 0; the paid plans = monthly + yearly, integer paise
 *     (3-tier India-market ladder: Growth ₹199/mo ₹1,999/yr, Pro ₹499/mo
 *     ₹4,999/yr).
 *   - SUBSCRIPTIONS_ENABLED=true is seeded so the catalogue surface starts
 *     in the documented default state (absent also means true; seeding it
 *     makes the flag VISIBLE in Admin → Settings from day one).
 *
 * Idempotent: a plan that already exists (by key) is left untouched —
 * re-running never bumps versions, never overwrites an admin's edits and
 * never re-publishes. The seed only creates what is missing.
 *
 * SAFETY: same guards as seed.ts / console-seed.ts — refuses to run against
 * production or a remote database unless DEMO_SEED_ALLOW_REMOTE=1. Unlike
 * the demo seeds this one performs NO deletions (the catalogue is purely
 * additive), but the guard is kept uniform across every prisma/*.ts script
 * so "a seed that deletes" can never be added to this file by accident
 * without a conscious decision.
 *
 * Run standalone (local dev only): bun prisma/subscription-seed.ts
 * Invoked from: prisma/seed.ts (after the demo shops — shops are what the
 * catalogue maps onto via Shop.subscriptionTier).
 *
 * NOTE: requires the Phase-E migration to have been applied
 * (20261204000000_phase_e_subscription_catalogue) — Plan/PlanVersion/
 * PlanPrice/PlatformSetting must exist.
 */
import { PrismaClient } from '@prisma/client';
// Relative imports (not @/ aliases): this file runs under plain `bun`
// outside the Next/vitest alias pipelines. Both imported modules are
// dependency-free (no container/db imports) so the seed stays standalone.
import { PLAN_FEATURES } from '../src/lib/subscriptions/legacy-tiers';
import { stringifyEntitlements } from '../src/lib/subscriptions/features';

const db = new PrismaClient();

/** Refuse to run anywhere that could hold real data (uniform seed guard). */
function assertSafeEnvironment(): void {
  if (process.env.NODE_ENV === 'production') {
    console.error(
      '[subscription-seed] REFUSING TO RUN: NODE_ENV=production. ' +
        'Catalogue seeding is a migration-time operation — run it via the deployment runbook, never against production from this script.',
    );
    process.exit(1);
  }
  const url = process.env.DATABASE_URL ?? '';
  const isLocal =
    url.startsWith('file:') ||
    /@(localhost|127\.0\.0\.1|\[::1\])(:|\/?|$)/.test(url) ||
    url === '';
  if (!isLocal && process.env.DEMO_SEED_ALLOW_REMOTE !== '1') {
    console.error(
      '[subscription-seed] REFUSING TO RUN: DATABASE_URL points at a remote database. ' +
        'If this is a deliberate disposable/staging run, set DEMO_SEED_ALLOW_REMOTE=1.',
    );
    process.exit(1);
  }
}

/** Integer paise — NEVER floats (the quality bar; ₹299 → 29900). */
interface SeedPrice {
  billingPeriod: 'monthly' | 'yearly';
  amountPaise: number;
}

/** One catalogue plan to seed. `features` MUST come from PLAN_FEATURES so
 * the catalogue mirrors the legacy gate exactly (checked below). */
interface SeedPlan {
  key: string;
  name: string;
  description: string;
  features: string[];
  quotas: { maxDevices: number; maxPrinters: number; maxStaffUsers: number };
  prices: SeedPrice[];
}

/**
 * The four plans. Feature sets are pulled from the legacy map at module
 *   scope (PLAN_FEATURES[key]) — restating them here would invite drift.
 *   Quotas per the Phase-E brief: devices/printers 1/2/10/100, staff
 *   1/3/10/50.
 *
 * DISPLAY METADATA (3-tier redesign): the internal keys stay frozen
 *   (free/starter/pro/enterprise — the installed base, entitlement gates
 *   and webhooks speak them); only the public BRANDING and list prices
 *   moved to the India-market 3-tier ladder:
 *
 *   free        → "Starter"   ₹0 forever
 *   starter     → "Growth"    ₹199/mo · ₹1,999/yr (≈ 2 months free)
 *   pro         → "Pro"       ₹499/mo · ₹4,999/yr (≈ 2 months free)
 *   enterprise  → hidden from the public pricing UI (custom contracts;
 *     keeps resolving and billing exactly as before — the UI hides it via
 *     tier-display.ts, the catalogue row stays published)
 *
 *   The UI ALSO maps keys→display names client-side (tier-display.ts), so
 *   databases seeded before the redesign render the new branding without
 *   any data migration — these seed values simply make fresh databases
 *   consistent with the same 3-tier presentation.
 */
export const SUBSCRIPTION_PLAN_SEED: readonly SeedPlan[] = [
  {
    key: 'free',
    name: 'Starter',
    description: 'Free forever — online shop page, unlimited orders, UPI payments with manual verification, one device.',
    features: PLAN_FEATURES.free,
    quotas: { maxDevices: 1, maxPrinters: 1, maxStaffUsers: 1 },
    prices: [{ billingPeriod: 'monthly', amountPaise: 0 }],
  },
  {
    key: 'starter',
    name: 'Growth',
    description: 'Analytics dashboard and daily reports for growing shops — up to 2 devices.',
    features: PLAN_FEATURES.starter,
    quotas: { maxDevices: 2, maxPrinters: 2, maxStaffUsers: 3 },
    prices: [
      { billingPeriod: 'monthly', amountPaise: 19900 },
      { billingPeriod: 'yearly', amountPaise: 199900 },
    ],
  },
  {
    key: 'pro',
    name: 'Pro',
    description: 'Up to 10 devices, delivery tracking, analytics and daily reports.',
    features: PLAN_FEATURES.pro,
    quotas: { maxDevices: 10, maxPrinters: 10, maxStaffUsers: 10 },
    prices: [
      { billingPeriod: 'monthly', amountPaise: 49900 },
      { billingPeriod: 'yearly', amountPaise: 499900 },
    ],
  },
  {
    key: 'enterprise',
    name: 'Enterprise',
    description: 'Custom contracts — everything in Pro plus advanced pricing rules. Hidden from the public pricing page; existing contracts keep working.',
    features: PLAN_FEATURES.enterprise,
    quotas: { maxDevices: 100, maxPrinters: 100, maxStaffUsers: 50 },
    prices: [
      { billingPeriod: 'monthly', amountPaise: 199900 },
      { billingPeriod: 'yearly', amountPaise: 1999900 },
    ],
  },
];

/**
 * Seed the catalogue (idempotent, additive-only). Exported so
 * prisma/seed.ts invokes it in the same process/connection; the standalone
 * main() below wraps it with the safety guard.
 */
export async function seedSubscriptionCatalogue(db: PrismaClient): Promise<{
  created: string[];
  skipped: string[];
  settingSeeded: boolean;
}> {
  const created: string[] = [];
  const skipped: string[] = [];

  for (const spec of SUBSCRIPTION_PLAN_SEED) {
    const existing = await db.plan.findUnique({ where: { key: spec.key } });
    if (existing) {
      // Never touch an existing plan: the admin may have edited the working
      // copy or published further versions since — a re-run of a seed must
      // not rewrite commercial history.
      skipped.push(spec.key);
      continue;
    }

    const now = new Date();
    const plan = await db.plan.create({
      data: {
        id: crypto.randomUUID(),
        key: spec.key,
        name: spec.name,
        description: spec.description,
        // Seeded as published: the installed base maps through the catalogue
        // immediately (free@0 → zero behavior change; paid tiers mirror
        // their legacy feature sets).
        status: 'published',
        entitlementsJson: stringifyEntitlements({
          features: spec.features,
          quotas: spec.quotas,
        }),
        sortOrder: SUBSCRIPTION_PLAN_SEED.findIndex((p) => p.key === spec.key),
        createdAt: now,
        updatedAt: now,
      },
    });

    // Publish as immutable version 1 with the price book attached.
    // publishedByUserId is null: the seed bootstraps the catalogue before
    // any admin exists — the AuditLog-style provenance for seeded rows is
    // "the migration/seed", not a person.
    const version = await db.planVersion.create({
      data: {
        id: crypto.randomUUID(),
        planId: plan.id,
        version: 1,
        name: spec.name,
        description: spec.description,
        entitlementsJson: stringifyEntitlements({
          features: spec.features,
          quotas: spec.quotas,
        }),
        publishedAt: now,
        publishedByUserId: null,
        createdAt: now,
      },
    });

    for (const price of spec.prices) {
      await db.planPrice.create({
        data: {
          id: crypto.randomUUID(),
          planVersionId: version.id,
          currency: 'INR',
          billingPeriod: price.billingPeriod,
          amountPaise: price.amountPaise,
          saleAmountPaise: null,
          regionCode: null, // default/all regions
          active: true,
          createdAt: now,
        },
      });
    }
    created.push(spec.key);
  }

  // SUBSCRIPTIONS_ENABLED=true (Phase E.6): absent already means true, but
  // seeding the row makes the flag visible + flippable in Admin → Settings
  // from day one. Upsert so an admin's explicit 'false' survives a re-run —
  // wait, no: an explicit 'false' means the operator disabled the catalogue
  // on purpose; a demo seed re-run must NOT silently re-enable it. Only
  // create when absent.
  let settingSeeded = false;
  const setting = await db.platformSetting.findUnique({
    where: { key: 'SUBSCRIPTIONS_ENABLED' },
  });
  if (!setting) {
    await db.platformSetting.create({
      data: { key: 'SUBSCRIPTIONS_ENABLED', value: 'true', updatedAt: new Date() },
    });
    settingSeeded = true;
  }

  return { created, skipped, settingSeeded };
}

// ── Standalone entry point ────────────────────────────────────────────────

async function main() {
  assertSafeEnvironment();
  console.log('seeding subscription catalogue…');
  const result = await seedSubscriptionCatalogue(db);
  const counts = {
    plansTotal: await db.plan.count(),
    versionsTotal: await db.planVersion.count(),
    pricesTotal: await db.planPrice.count(),
    created: result.created,
    skipped: result.skipped,
    subscriptionsEnabledSettingSeeded: result.settingSeeded,
  };
  console.log(JSON.stringify(counts, null, 1));
}

// Run main() only when executed directly (not when imported by seed.ts).
// Bun sets import.meta.main for the entry script.
if (import.meta.main) {
  main()
    .catch((e) => {
      console.error(e);
      process.exit(1);
    })
    .finally(() => db.$disconnect());
}
