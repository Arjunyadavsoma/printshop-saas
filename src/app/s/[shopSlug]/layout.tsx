import type { Metadata } from 'next';
import { getShopBySlug } from './get-shop';

/**
 * /s/[shopSlug] segment layout — the customer flow page is a heavy client
 * component, so its metadata lives here. generateMetadata resolves the SHOP
 * NAME (public data) for a useful tab title + link preview; on lookup
 * failure it falls back to a generic title. No customer/personal data is
 * ever exposed in these previews (audit P1-5).
 *
 * Perf: shares the same React cache()'d `getShopBySlug` as the page server
 * component — the DB query runs ONCE per request, not twice.
 *
 * Sprint 6 (plan §6 SEO finish): LocalBusiness JSON-LD with ONLY the
 * fields the public page already renders (name, address, phone, opening
 * hours, geo) — structured data must mirror the visible page, never
 * advertise more (payment/upi is deliberately omitted; Google flags
 * inconsistent-payment-annotations otherwise).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ shopSlug: string }>;
}): Promise<Metadata> {
  const { shopSlug } = await params;
  let shopName = 'Print shop';
  try {
    const shop = await getShopBySlug(shopSlug);
    if (shop?.name) shopName = shop.name;
  } catch {
    // lookup is best-effort — the generic title is fine
  }
  const description = `Order prints from ${shopName}: upload files, choose print options, pay by UPI directly, and track until pickup. 0% commission.`;
  return {
    title: shopName,
    description,
    alternates: { canonical: `/s/${shopSlug}` },
    openGraph: {
      title: `${shopName} · Printelyx`,
      description,
      images: ['/og.png'],
    },
  };
}

/** openingHours JSON → schema.org OpeningHoursSpecification array.
 *  Accepts BOTH stored shapes: `{ mon: [{open,close}] }` (the hours
 *  editor writes) and `{ mon: ['09:00','21:00'] }` (the seed shape). */
function openingHoursSpecs(
  openingHours: unknown,
  dayMap: Record<string, string>,
): Array<{ '@type': 'OpeningHoursSpecification'; dayOfWeek: string; opens: string; closes: string }> {
  if (!openingHours || typeof openingHours !== 'object') return [];
  try {
    const parsed = openingHours as Record<string, unknown>;
    const out: Array<{ '@type': 'OpeningHoursSpecification'; dayOfWeek: string; opens: string; closes: string }> = [];
    for (const [day, sessions] of Object.entries(parsed)) {
      const dayOfWeek = dayMap[day.toLowerCase()];
      if (!dayOfWeek || !Array.isArray(sessions)) continue;
      // Seed shape: ['09:00', '21:00'] — a two-element open/close pair.
      if (sessions.length === 2 && sessions.every((x) => typeof x === 'string')) {
        out.push({
          '@type': 'OpeningHoursSpecification',
          dayOfWeek,
          opens: sessions[0] as string,
          closes: sessions[1] as string,
        });
        continue;
      }
      for (const s of sessions) {
        if (typeof s === 'string') {
          // Seed shape: '09:00-21:00' or two-element pair per day.
          const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(s);
          if (m) out.push({ '@type': 'OpeningHoursSpecification', dayOfWeek, opens: m[1], closes: m[2] });
          continue;
        }
        if (s && typeof s === 'object') {
          const o = (s as { open?: unknown; close?: unknown }).open;
          const c = (s as { open?: unknown; close?: unknown }).close;
          if (typeof o === 'string' && typeof c === 'string') {
            out.push({ '@type': 'OpeningHoursSpecification', dayOfWeek, opens: o, closes: c });
          }
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

const SITE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://printelyx.cc.cd';
const DAY_MAP: Record<string, string> = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday',
  fri: 'Friday', sat: 'Saturday', sun: 'Sunday',
};

export default async function ShopSlugLayout({ children, params }: { children: React.ReactNode; params: Promise<{ shopSlug: string }> }) {
  const { shopSlug } = await params;
  let jsonLd: string | null = null;
  try {
    const shop = await getShopBySlug(shopSlug);
    if (shop) {
      // Address: the same display composition the page renders (nothing
      // the page doesn't show).
      const addressParts = [shop.fullAddress || shop.address, shop.city, shop.state, shop.pincode].filter(Boolean);
      const data = {
        '@context': 'https://schema.org',
        '@type': 'LocalBusiness',
        '@id': `${SITE_URL}/s/${shopSlug}#business`,
        name: shop.name,
        // Business category — print shop.
        description: shop.description ?? `Print shop on Printelyx — order prints online, pay by UPI, pick up in person.`,
        url: `${SITE_URL}/s/${shopSlug}`,
        telephone: shop.phone || undefined,
        address: addressParts.length > 0
          ? {
              '@type': 'PostalAddress',
              streetAddress: shop.fullAddress || shop.address,
              addressLocality: shop.city || undefined,
              addressRegion: shop.state || undefined,
              postalCode: shop.pincode || undefined,
              addressCountry: 'IN',
            }
          : undefined,
        ...(shop.latitude != null && shop.longitude != null
          ? { geo: { '@type': 'GeoCoordinates', latitude: shop.latitude, longitude: shop.longitude } }
          : {}),
        ...(openingHoursSpecs(shop.openingHours, DAY_MAP).length > 0
          ? { openingHoursSpecification: openingHoursSpecs(shop.openingHours, DAY_MAP) }
          : {}),
      };
      // Undefined keys are dropped by JSON.stringify — the payload mirrors
      // the visible page only.
      jsonLd = JSON.stringify(data);
    }
  } catch (e) {
    // JSON-LD is enrichment — silent on lookup failure.
    console.error('[shop-jsonld] failed:', e instanceof Error ? e.message : String(e));
  }

  return (
    <>
      {jsonLd && (
        <script
          type="application/ld+json"
          // Server-rendered from the DB row the page already renders — no
          // client/user input. suppressHydrationWarning: browsers normalise
          // script text nodes before React hydrates.
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: jsonLd }}
        />
      )}
      {children}
    </>
  );
}
