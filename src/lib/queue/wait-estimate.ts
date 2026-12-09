/**
 * Queue wait estimate — "Ready in ~N min" (research item #8, P2 quick win).
 *
 * Pure arithmetic, no dependencies: the customer's own job (pages × the
 * shop's configured minutes-per-page) → whole minutes. The shopkeeper sets
 * the two rates on /shop/shop-profile (`Shop.minutesPerPageBw` /
 * `Shop.minutesPerPageColor`, schema defaults 1 / 2); the studio threads
 * them through `ShopCapabilities` and renders the estimate next to the
 * quote total. Setting BOTH to 0 is the shopkeeper's opt-out — the studio
 * hides the line entirely.
 *
 * Design lineage: docs/DATA-MODEL.md "Shop — additive columns" specifies
 * `queueMinutesPerPageBw/color Int (wait estimator)`; the shipped columns
 * are named `minutesPerPageBw` / `minutesPerPageColor` (same design, final
 * naming). The shop-landing/directory "about X min wait" lines compute a
 * QUEUE-based estimate (queued sheets × average rate ÷ online printers —
 * see /s/[shopSlug]/page.tsx and /api/shops/nearby); THIS module estimates
 * the customer's own job only, from the print spec they just configured.
 *
 * Rounding: exact whole minutes (ceil — never under-promise). The caller
 * formats ("~N min", "~1 hr 20 min"); no 5-minute bucketing here.
 */

/** Colour mode of a job (or a slice of one). 'colour' is the UI spelling. */
export type WaitColorMode = 'bw' | 'color' | 'colour' | 'mixed';

export interface EstimateWaitInput {
  /** Pages in the job (copies already folded in by the caller). */
  pages: number;
  /** Which per-page rate applies. 'mixed' uses the average of the two
   *  rates — for a known colour/B&W split, call twice ('color' + 'bw')
   *  and add the results instead (the studio does exactly that). */
  colorMode: WaitColorMode;
  /** Shop.minutesPerPageBw — minutes per black & white page. */
  minutesPerPageBw: number;
  /** Shop.minutesPerPageColor — minutes per colour page. */
  minutesPerPageColor: number;
  /** Physical sheets to print, when known (e.g. duplex: 2 pages = 1
   *  sheet). Optional — defaults to `pages`, matching the field name
   *  ("minutes per PAGE"). */
  sheets?: number;
}

/**
 * Estimate the print time of one job (or slice) in whole minutes.
 *
 * Returns `null` when no honest estimate exists — no pages, both rates
 * 0/missing (feature off), or the applicable rate is 0 (e.g. a colour job
 * at a shop with a 0 colour rate). Callers render nothing on `null`;
 * never "Ready in ~0 min".
 *
 * Dependency-free by design (imported by both the studio's client bundle
 * and, later, server-side job planning).
 */
export function estimateWaitMinutes({
  pages,
  colorMode,
  minutesPerPageBw,
  minutesPerPageColor,
  sheets,
}: EstimateWaitInput): number | null {
  // Negative / fractional rates are configuration garbage — clamp to 0 so
  // a bad row can never produce a negative wait.
  const bwRate = minutesPerPageBw > 0 ? minutesPerPageBw : 0;
  const colorRate = minutesPerPageColor > 0 ? minutesPerPageColor : 0;
  // Both rates 0/absent = the shopkeeper turned the estimate off.
  if (bwRate <= 0 && colorRate <= 0) return null;
  if (!Number.isFinite(pages) || pages <= 0) return null;

  // Physical sheets drive printer time when the caller knows them;
  // otherwise pages (the field is documented as minutes PER PAGE).
  const units = Number.isFinite(sheets ?? NaN) && (sheets as number) > 0
    ? (sheets as number)
    : pages;

  const rate =
    colorMode === 'bw'
      ? bwRate
      : colorMode === 'color' || colorMode === 'colour'
        ? colorRate
        : (bwRate + colorRate) / 2; // 'mixed' — average, same convention
        // as the queue-based landing estimate (see /api/v1/shops).

  // The applicable rate being 0 means this mode isn't estimated here —
  // the caller's other slice (or nothing at all) covers it.
  if (rate <= 0) return null;

  // Ceil to whole minutes: an estimate that rounds DOWN over-promises.
  return Math.max(1, Math.ceil(units * rate));
}
