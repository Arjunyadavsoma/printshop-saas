import Link from 'next/link';

/**
 * BrandMark — THE one Printelyx logo lockup (P0-6 / Sprint 1 "One system").
 *
 * Blue P disc + "Printelyx" wordmark in the display face. Every surface —
 * marketing header, consumer desktop header, site header, site footer,
 * auth shells, download page — renders THIS lockup and nothing else. The
 * old green-dot lockup (site header/footer) and any bare-P variants are
 * retired; surface identity now comes from layout, not from a different
 * logo.
 *
 * The visible text ("P Printelyx") IS the accessible name — no aria-label
 * (a differing label trips axe's label-content-name-mismatch rule).
 *
 * `disc` controls the disc size (default 32px, the header spec); the
 * wordmark scales with it. `linked` (default) wraps the lockup in a Link
 * to "/" — set false when embedding inside an existing link.
 */

export interface BrandMarkProps {
  /** Disc size in px (default 32). Wordmark + gap scale from it. */
  disc?: number;
  /** Render the "Printelyx" wordmark next to the disc (default true). */
  wordmark?: boolean;
  /** Wrap in a Link to "/" (default true). */
  linked?: boolean;
  /** Accessible name for the link (defaults to the visible text). */
  'aria-label'?: string;
  className?: string;
}

export function BrandMark({ disc = 32, wordmark = true, linked = true, className, 'aria-label': ariaLabel }: BrandMarkProps) {
  const discText = Math.round(disc * 0.53);
  const wordSize = Math.round(disc * 0.59);
  const lockup = (
    <span className={`flex shrink-0 items-center gap-2 ${className ?? ''}`}>
      <span
        className="flex items-center justify-center rounded-[26%] bg-[var(--accent)] font-display font-bold text-[var(--on-accent)]"
        style={{ width: disc, height: disc, fontSize: discText }}
        aria-hidden="true"
      >
        P
      </span>
      {/* A REAL DOM space (not the flex gap) between disc and wordmark.
          Without it textContent is "PPrintelyx" (no space) — axe's visible
          text is then impossible for any aria-label to contain, tripping
          label-content-name-mismatch (serious) on every page that renders
          this lockup with an aria-label. The space keeps the visible text
          "P Printelyx" and the natural accessible name in sync. */}
      {wordmark && ' '}
      {wordmark && (
        <span
          className="font-display font-bold tracking-tight text-[var(--label)]"
          style={{ fontSize: wordSize }}
        >
          Printelyx
        </span>
      )}
    </span>
  );
  if (!linked) return lockup;
  return (
    <Link href="/" aria-label={ariaLabel} className="flex shrink-0 items-center rounded-md py-2">
      {lockup}
    </Link>
  );
}

export default BrandMark;
