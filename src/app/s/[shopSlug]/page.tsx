import { notFound } from 'next/navigation';
import { repos } from '@/lib/repositories';
import {
  shopOpenStatus,
  parseOpeningHours,
  DAY_KEYS,
  type DayKey,
} from '@/lib/location/opening-hours';
import { ShopOrderPage, type PricingBoardGroup } from './ShopOrderPage';
import { getShopBySlug, listShopSlugsForStaticParams } from './get-shop';

/**
 * /s/[shopSlug] — the QR landing. Server Component.
 *
 * Loads the shop from the DB and renders the shop profile landing
 * (ShopOrderPage): identity header (logo, open-status chip, description),
 * services, a structured pricing board built from the shop's real price
 * rules, and business info. Pricing display strings still come from the
 * shop's real config: active A4 single-side price rules first, then the
 * shop pricingConfig. Only when neither exists do the display strings
 * fall back to the spec rates (B&W ₹2 / Colour ₹10 per page) — and the
 * page says so.
 *
 * DEFENSIVE SSR (fix for production "We couldn't load this shop" errors):
 * Every downstream DB query (printers, queue, price rules) is wrapped in
 * its own try/catch with a safe fallback. Previously, a single failing
 * query (e.g. a Prisma connection blip, a malformed price rule) crashed
 * the ENTIRE server component → the error boundary fired → the customer
 * saw "We couldn't load this shop" even though the shop itself loaded
 * fine. Now the shop identity + pricing always render; only the specific
 * card that failed shows a graceful fallback.
 *
 * React cache(): the shop lookup is memoized per-request so
 * generateMetadata (in layout.tsx) and this page don't issue two
 * identical queries — a real perf win on cold serverless starts.
 *
 * ISR (fix for production 504 Gateway Timeout AND for the shop page
 * never being cached at all):
 * Vercel serverless functions have a 10s execution limit. A Neon
 * free-tier cold start (~500ms–2s per connection) + 4 Prisma queries
 * (shop + printers + queue + priceRules) could exceed that limit on a
 * cold function → Vercel returned 504 → the customer saw the error
 * boundary. With `revalidate = 60`, Next.js caches the rendered HTML
 * for 60 seconds and serves it from the CDN WITHOUT invoking the
 * function or hitting the DB at all. The DB is only queried once per
 * minute (background revalidation), eliminating the 504 entirely.
 * Trade-off: the wait estimate / open-status label can be up to 60s
 * stale — acceptable for a landing page ("about X min wait").
 *
 * CRITICAL: `revalidate = 60` alone does NOT enable that cache. Next.js
 * only honours it for routes registered in the prerender manifest, and a
 * dynamic route is only registered when `generateStaticParams` exists.
 * Without it, the app-page route module treats the route as non-SSG and
 * hard-codes `Cache-Control: private, no-cache` (revalidate 0) on every
 * response — verified Dec 2026: the live page returned
 * `private, no-cache` + MISS on every hit despite `revalidate = 60`,
 * and the sandbox repro showed the same header with ClerkProvider
 * removed entirely (Clerk was exonerated — it reads no cookies/headers
 * in the default server component). `generateStaticParams` below is
 * what makes the 60s cache real; unknown slugs (shops created after
 * the build) still render on demand (`dynamicParams` defaults to true)
 * and are then cached for 60s like any other shop.
 */
export const revalidate = 60;

/**
 * Registers `/s/[shopSlug]` in the prerender manifest so `revalidate`
 * is honoured (see above). Slugs come from the DB at build time; when
 * the DB is unreachable at build time the seed fallback in
 * `listShopSlugsForStaticParams` still registers the route.
 */
export async function generateStaticParams(): Promise<{ shopSlug: string }[]> {
  const slugs = await listShopSlugsForStaticParams();
  return slugs.map((shopSlug) => ({ shopSlug }));
}

export default async function ShopLanding({ params }: { params: Promise<{ shopSlug: string }> }) {
  const { shopSlug } = await params;
  const shop = await getShopBySlug(shopSlug);
  if (!shop) notFound();

  // Live status: printers online + queue depth → honest wait estimate.
  // Each query is wrapped in its own try/catch so a single failure doesn't
  // crash the page. The shop identity + pricing board still render; only
  // the wait estimate degrades (falls back to "a few minutes").
  // Addons load here too — the studio's add-on picker (print-settings step)
  // needs the shop's ACTIVE catalog (binding / staple / lamination…).
  const [printers, queued, rateRows, addonRows] = await Promise.all([
    safeQuery('printers', () => repos.printers.listForShop(shop.id), []),
    safeQuery('queue', () => repos.printJobs.findQueuedByShop(shop.id, 50), []),
    safeQuery('priceRules', () => repos.priceRules.activeForShop(shop.id), []),
    safeQuery('addons', () => repos.addons.activeForShop(shop.id), []),
  ]);
  // The active add-on catalog for the studio's picker — the AddonRow shape
  // minus shopId/timestamps (id/kind/label/pricePaise/pricingUnit match
  // ShopCapabilities['addons'] exactly). An empty array renders NO add-on
  // section in the studio.
  const studioAddons = addonRows.map((a) => ({
    id: a.id,
    kind: a.kind,
    label: a.label,
    pricePaise: a.pricePaise,
    pricingUnit: a.pricingUnit,
  }));
  const onlinePrinters = printers.filter(p => p.enabled && p.status === 'ONLINE');
  const queuedSheets = queued.reduce((sum, t) => sum + (t.sheetCount ?? 1) * (t.copies ?? 1), 0);
  // Default minutes-per-page to 1/2 when fields missing (in-memory adapter
  // doesn't apply Prisma @default). Avoids NaN in wait calculation.
  const minBw = shop.minutesPerPageBw ?? 1;
  const minColor = shop.minutesPerPageColor ?? 2;
  const minPerPp = Math.max(1, Math.round((minBw + minColor) / 2));
  const waitMinutes = Math.ceil((queuedSheets * minPerPp) / Math.max(1, onlinePrinters.length));

  // Rate board — pulls the cheapest single-side A4 slab per colour mode
  // from the active price rules (fetched above, in parallel).
  const bwRule = rateRows.find(r => r.colorMode === 'BW' && r.paperSize === 'A4' && r.sides === 'SINGLE');
  const colorRule = rateRows.find(r => r.colorMode === 'COLOR' && r.paperSize === 'A4' && r.sides === 'SINGLE');
  const doubleBwRule = rateRows.find(r => r.colorMode === 'BW' && r.paperSize === 'A4' && r.sides === 'DOUBLE');
  const pricingCfg = typeof shop.pricingConfig === 'string'
    ? (() => { try { return JSON.parse(shop.pricingConfig); } catch { return null; } })()
    : shop.pricingConfig;
  const bwPerPagePaise = bwRule?.slabs[0]?.perPagePaise ?? pricingCfg?.bw_a4_per_page ?? null;
  const colorPerPagePaise = colorRule?.slabs[0]?.perPagePaise ?? pricingCfg?.color_a4_per_page ?? null;
  const doubleBwPerPagePaise = doubleBwRule?.slabs[0]?.perPagePaise ?? pricingCfg?.bw_a4_double_per_page ?? null;
  const pricesFromConfig = bwPerPagePaise != null && colorPerPagePaise != null;

  // Format the per-page rates as display strings (e.g. "₹2"). The spec
  // rates are the fallback only when the shop has no pricing configured.
  const bwPriceText = bwPerPagePaise != null ? `₹${Math.round(bwPerPagePaise / 100)}` : '₹2';
  const colorPriceText = colorPerPagePaise != null ? `₹${Math.round(colorPerPagePaise / 100)}` : '₹10';
  const doubleBwPriceText = doubleBwPerPagePaise != null ? `₹${Math.round(doubleBwPerPagePaise / 100)}` : null;

  // Default to open/accepting when fields are missing (in-memory adapter doesn't
  // always apply Prisma @default(true) — be defensive so demo shops work).
  const shopIsOpen = shop.isOpen ?? true;
  const shopAccepting = shop.acceptingOrders ?? true;

  // Open-status from the weekly-hours engine: combines the schedule with
  // the manual flags (isOpen / acceptingOrders) into one customer-facing
  // label ("Open now", "Closes at 9:00 PM", "Opens tomorrow at 9:00 AM"…).
  // Wrapped in try/catch: malformed openingHours JSON would crash the
  // engine → crash the page. Fallback: just use the manual isOpen flag.
  const openStatus = safeOpenStatus(
    {
      openingHours: shop.openingHours,
      timezone: shop.timezone ?? 'Asia/Kolkata',
      isOpen: shopIsOpen,
      acceptingOrders: shopAccepting,
    },
    new Date(),
  );

  // UI-021 fix: closed is the FULL conjunction — manual flags AND the
  // weekly-hours schedule. Previously a shop closed by its schedule (but
  // with isOpen/acceptingOrders true) rendered the Start Printing CTA
  // while the header chip said Closed — orderable while closed.
  const closed = !shopIsOpen || !shopAccepting || !openStatus.open;

  // servicesJson → validated string[] (real keys from the register flow;
  // anything unknown still renders, via the client's key → label fallback).
  const services = parseServices(shop.servicesJson);

  // Structured pricing board from the active price rules: group by paper
  // size, one row per (colour × sides) combo that actually exists, each
  // with the LOWEST slab's per-page rate + the page threshold of that slab.
  const pricingBoard = buildPricingBoard(rateRows);

  // Weekly hours rows for the business-info card (Mon–Sun). Null when the
  // shop has no parseable hours — the list is skipped entirely then.
  const weeklyHours = buildWeeklyHours(shop.openingHours);

  // Display address: the verified fullAddress wins over the legacy string.
  const fullAddress = (shop.fullAddress ?? '').trim() || shop.address;
  const description = (shop.description ?? '').trim() || null;

  const hoursText = formatOpeningHours(shop.openingHours);
  // UI-022 fix: NO fabricated fallback hours. Previously a long/missing
  // hours string was replaced with the invented "9 am – 9 pm". Now:
  // missing/unparseable hours → null (the Hours row is simply omitted —
  // an unknown is honest, an invented value is a lie); long-but-real hours
  // pass through verbatim (the row can wrap).
  const shortHours = hoursText
    ? hoursText.replace('Mon–Sat ', '').replace(', Sun closed', ' · Sun closed')
    : null;

  return (
    <ShopOrderPage
      shopSlug={shop.slug}
      shopName={shop.name}
      upiId={shop.upiId}
      upiPayeeName={shop.upiPayeeName ?? shop.name}
      paymentMode={shop.paymentMode}
      retentionHours={shop.retentionHours ?? 24}
      bwPrice={bwPriceText}
      colorPrice={colorPriceText}
      doubleBwPrice={doubleBwPriceText}
      bwPerPagePaise={bwPerPagePaise}
      colorPerPagePaise={colorPerPagePaise}
      pricesFromConfig={pricesFromConfig}
      hours={shortHours}
      waitMinutes={onlinePrinters.length > 0 ? waitMinutes : null}
      printerCount={onlinePrinters.length}
      shopPhone={shop.phone}
      shopAddress={shop.address}
      closed={closed}
      logoUrl={shop.logoUrl}
      services={services}
      openNow={openStatus.open}
      openLabel={openStatus.label}
      pricingBoard={pricingBoard}
      weeklyHours={weeklyHours}
      fullAddress={fullAddress}
      description={description}
      paymentMethods={shop.paymentMethods === 'upi' || shop.paymentMethods === 'cash' || shop.paymentMethods === 'both' || shop.paymentMethods === 'split' ? shop.paymentMethods : undefined}
      pricingConfig={pricingCfg}
      addons={studioAddons}
      city={shop.city ?? null}
      state={shop.state ?? null}
      pincode={shop.pincode ?? null}
      minutesPerPageBw={minBw}
      minutesPerPageColor={minColor}
    />
  );
}

/* ── Helpers ─────────────────────────────────────────────────────────── */

/**
 * Defensive query wrapper — runs a DB query and returns its result, or
 * the fallback on ANY error. Logs the failure with a label so the
 * operator can find the root cause in logs without the customer seeing
 * a broken page. This is the single most important SSR resilience fix:
 * previously, one failing query crashed the whole server component.
 */
async function safeQuery<T>(label: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    console.error(`[shop-landing] query "${label}" failed:`, cause instanceof Error ? cause.message : String(cause));
    return fallback;
  }
}

/**
 * Defensive open-status wrapper — the weekly-hours engine can throw on
 * malformed openingHours JSON. Fallback: open per the manual isOpen flag,
 * with a generic label.
 */
function safeOpenStatus(
  input: Parameters<typeof shopOpenStatus>[0],
  now: Date,
): { open: boolean; label: string } {
  try {
    return shopOpenStatus(input, now);
  } catch (cause) {
    console.error('[shop-landing] shopOpenStatus failed:', cause instanceof Error ? cause.message : String(cause));
    return input.isOpen
      ? { open: true, label: 'Open now' }
      : { open: false, label: 'Closed' };
  }
}

/** Parse servicesJson ("[\"bw_print\", …]") into a validated string[]. */
function parseServices(raw: string | null): string[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  } catch {
    return [];
  }
}

/**
 * Group the active price rules into a pricing board: paperSize → rows for
 * each (colour × sides) combination, using the cheapest slab of each rule
 * (with that slab's minPages as the "from N pages" threshold). Duplicate
 * rules for the same combo collapse to the lowest rate. Null when the shop
 * has no active rules — the landing falls back to the pricingConfig card.
 */
function buildPricingBoard(
  rules: Array<{
    paperSize: string;
    colorMode: 'BW' | 'COLOR';
    sides: 'SINGLE' | 'DOUBLE';
    slabs: Array<{ minPages: number; perPagePaise: number }>;
  }>,
): PricingBoardGroup[] | null {
  const bySize = new Map<string, Map<string, PricingBoardGroup['rows'][number]>>();
  for (const rule of rules) {
    const cheapest = [...(rule.slabs ?? [])].sort((a, b) => a.perPagePaise - b.perPagePaise)[0];
    if (!cheapest) continue;
    const rows = bySize.get(rule.paperSize) ?? new Map();
    const comboKey = `${rule.colorMode}|${rule.sides}`;
    const existing = rows.get(comboKey);
    if (!existing || cheapest.perPagePaise < existing.perPagePaise) {
      rows.set(comboKey, {
        colorMode: rule.colorMode,
        sides: rule.sides,
        fromPages: Math.max(1, cheapest.minPages ?? 1),
        perPagePaise: cheapest.perPagePaise,
      });
    }
    bySize.set(rule.paperSize, rows);
  }
  const groups: PricingBoardGroup[] = [...bySize.entries()].map(([paperSize, rows]) => ({
    paperSize,
    rows: [...rows.values()],
  }));
  return groups.length > 0 ? groups : null;
}

/** Weekly hours → Mon–Sun display rows; null when nothing is parseable. */
function buildWeeklyHours(openingHours: unknown): { day: string; label: string }[] | null {
  const hours = parseOpeningHours(openingHours);
  if (Object.keys(hours).length === 0) return null;
  const dayLabels: Record<DayKey, string> = {
    mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun',
  };
  let anyOpenDay = false;
  const rows = DAY_KEYS.map((key) => {
    const sessions = hours[key] ?? [];
    if (sessions.length === 0) return { day: dayLabels[key], label: 'Closed' };
    anyOpenDay = true;
    return {
      day: dayLabels[key],
      label: sessions.map((s) => `${formatHhMm12h(s.open)} – ${formatHhMm12h(s.close)}`).join(', '),
    };
  });
  return anyOpenDay ? rows : null;
}

/** "09:00" → "9:00 AM" (12-hour clock, matches the opening-hours labels). */
function formatHhMm12h(value: string): string {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!m) return value;
  const h24 = Number(m[1]);
  const period = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${m[2]} ${period}`;
}

/** Render the opening hours JSON as a one-line summary.
 * UI-022: unknown/unparseable hours return null (the Hours row is omitted
 * rather than showing an invented value). */
function formatOpeningHours(hours: unknown): string | null {
  if (typeof hours === 'string' && hours.trim().length > 0) return hours;
  if (hours && typeof hours === 'object') {
    // Common shape: { mon: "9:00-21:00", ... } or { ranges: [...] }.
    const obj = hours as Record<string, unknown>;
    if (typeof obj.summary === 'string' && obj.summary.trim()) return obj.summary;
    if (typeof obj.text === 'string' && obj.text.trim()) return obj.text;
    if (Array.isArray(obj.ranges) && obj.ranges.length > 0) {
      return obj.ranges.map((r) =>
        typeof r === 'string' ? r : `${(r as { day?: string }).day ?? ''} ${(r as { hours?: string }).hours ?? ''}`.trim(),
      ).join(', ');
    }
    const entries = Object.entries(obj).filter(([, v]) => typeof v === 'string');
    if (entries.length > 0) return entries.map(([k, v]) => `${k} ${v}`).join(', ');
  }
  return null;
}
