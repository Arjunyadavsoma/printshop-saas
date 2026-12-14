import { cache } from 'react';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';

/**
 * Seed slug for `generateStaticParams` when the shop list cannot be read
 * at build time (no DATABASE_URL in the build environment, or the DB is
 * briefly unreachable). Returning at least one param is what registers
 * this dynamic route in the prerender manifest (`dynamicRoutes`); without
 * that entry Next.js treats every request as non-SSG and hard-codes
 * `Cache-Control: private, no-cache` (revalidate 0) — see page.tsx.
 * The seed is only a build-time registration device: at runtime, unknown
 * slugs still render on demand (`dynamicParams` defaults to true) and are
 * then cached for `revalidate` seconds like any other shop.
 */
export const SHOP_STATIC_PARAMS_SEED_SLUG = 'arjun-print-hub';

/**
 * Shared, per-request cached shop lookup.
 *
 * React's `cache()` memoizes the result within a single server render
 * pass. Both `layout.tsx` (generateMetadata) and `page.tsx` (the server
 * component) call this for the same slug — WITHOUT this shared cache,
 * they'd issue two identical `SELECT * FROM shop WHERE slug = ?` queries
 * on every shop page load. With it, the second call is a cache hit
 * (zero DB round-trips). This is a standard Next.js App Router pattern
 * for deduplicating data fetches across metadata + page.
 *
 * Returns null on miss OR on DB error (so the caller can `notFound()`
 * rather than surfacing a 500 — the customer sees the themed "Shop not
 * found" page, which is accurate when the DB is unreachable too).
 */

export type ShopRow = {
  id: string; name: string; slug: string; address: string; phone: string;
  isOpen: boolean; acceptingOrders: boolean; openingHours: unknown;
  upiId: string; upiPayeeName: string | null; paymentMode: string;
  paymentMethods: string; minutesPerPageBw: number; minutesPerPageColor: number;
  retentionHours: number; pricingConfig: string | Record<string, number> | null;
  timezone: string | null; logoUrl: string | null; servicesJson: string | null;
  fullAddress: string | null; city: string | null; state: string | null;
  pincode: string | null; description: string | null;
  // Sprint 6: geo for LocalBusiness JSON-LD — optional (pre-location rows).
  latitude?: number | null;
  longitude?: number | null;
  // P0-1: present after the test-flag column lands; older rows lack it.
  isTest?: boolean | null;
};

export const getShopBySlug = cache(async (shopSlug: string): Promise<ShopRow | null> => {
  try {
    const db = getContainer().db;
    // P0-1: test tenants never get a public landing page — the filter
    // (`isTest: { not: true }`) matches false AND null/missing on both
    // the Prisma and the in-memory adapter.
    return await db.findOne<ShopRow>('shop', { slug: shopSlug, isTest: { not: true } });
  } catch (cause) {
    // DB unreachable / table missing / connection blip — log + treat as
    // "not found" so the customer gets the themed not-found page, not a
    // generic 500 error boundary.
    console.error('[shop-landing] shop lookup failed:', shopSlug, cause instanceof Error ? cause.message : String(cause));
    return null;
  }
});

/**
 * Shop slugs for `generateStaticParams` (page.tsx).
 *
 * Reads every shop slug from the DB (up to 100 — new shops beyond that
 * still render on demand via `dynamicParams`, so the cap only bounds the
 * build-time prerender list, not what customers can open).
 *
 * On ANY failure — no DATABASE_URL at build time, connection blip, empty
 * table — returns the seed slug instead of throwing. Throwing here would
 * fail `next build` outright; an empty list would leave the route out of
 * the prerender manifest and silently re-break ISR (see page.tsx).
 */
export async function listShopSlugsForStaticParams(): Promise<string[]> {
  try {
    // P0-1: only PUBLIC shops get ISR prerender entries — test tenants
    // are skipped (a flagged shop's cached page expires via revalidate).
    const shops = await repos.shops.listAll(100);
    const slugs = shops
      .filter((s) => s.isTest !== true && s.isActive)
      .map((s) => s.slug)
      .filter((slug): slug is string => typeof slug === 'string' && slug.length > 0);
    if (slugs.length > 0) return slugs;
  } catch (cause) {
    console.error('[shop-landing] generateStaticParams: shop list failed:', cause instanceof Error ? cause.message : String(cause));
  }
  return [SHOP_STATIC_PARAMS_SEED_SLUG];
}
