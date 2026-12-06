'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Check, ChevronRight } from 'lucide-react';

/**
 * app-ui — the shared primitives of the Dec 2026 consumer app-screen
 * redesign (Orders / Track order / Scan QR / Shops mockups), used inside
 * AppScreen so they inherit the `.app-screen` token scope.
 *
 * Everything here is presentation-only; pages pass real data and real
 * handlers. Sizes follow the reference mockups:
 *  - cards: white, radius 16, generous padding
 *  - icon tiles: 44px rounded-[12px] squares (blue or gray)
 *  - chevron rows: icon tile + two-line text + gray chevron, full-row tap
 *  - chips: white hairline pills; selected = solid accent + check mark
 *  - pickup code: large digit tiles on the app fill gray
 *  - progress: 4-segment status bar (placed → paid → printing → ready)
 */

/* ── Card ─────────────────────────────────────────────────────────────── */

export function AppCard({
  children,
  className = '',
  as: As = 'section',
  role,
  ariaLabel,
}: {
  children: ReactNode;
  className?: string;
  as?: 'section' | 'div' | 'article';
  /** Optional ARIA role (e.g. "status" / "alert"). */
  role?: string;
  /** Accessible name when role is set. */
  ariaLabel?: string;
}) {
  return (
    <As
      role={role}
      aria-label={ariaLabel}
      className={[
        'rounded-[16px] bg-[var(--surface)]',
        'shadow-[0_1px_2px_rgb(17_17_20_/_0.04),0_4px_16px_-8px_rgb(17_17_20_/_0.08)]',
        className,
      ].join(' ')}
    >
      {children}
    </As>
  );
}

/* ── Icon tile ────────────────────────────────────────────────────────── */

export function IconTile({
  children,
  tone = 'accent',
  className = '',
}: {
  children: ReactNode;
  tone?: 'accent' | 'gray';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={[
        'flex size-11 shrink-0 items-center justify-center rounded-[12px]',
        tone === 'accent' ? 'bg-[var(--accent)] text-white' : 'bg-[#8E959E] text-white',
        className,
      ].join(' ')}
    >
      {children}
    </span>
  );
}

/* ── Chevron row (tappable card row) ──────────────────────────────────── */

export function ChevronRow({
  href,
  onClick,
  tile,
  title,
  subtitle,
  trailing,
  className = '',
  ariaLabel,
  expanded,
}: {
  /** Link destination — makes the whole row a Link. */
  href?: string;
  /** Click handler — makes the whole row a button (mutually exclusive with href). */
  onClick?: () => void;
  /** Leading icon tile (rendered by the caller with IconTile). */
  tile: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Trailing right-aligned content (defaults to the gray chevron). */
  trailing?: ReactNode;
  className?: string;
  ariaLabel?: string;
  /** Expanded state for rows that toggle inline content (aria-expanded). */
  expanded?: boolean;
}) {
  const inner = (
    <>
      {tile}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[15px] font-bold leading-tight text-[var(--label)]">{title}</span>
        {subtitle != null && (
          <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">{subtitle}</span>
        )}
      </span>
      {trailing !== undefined ? trailing : (
        <ChevronRight className="size-5 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
      )}
    </>
  );
  const rowClass = [
    'flex w-full items-center gap-3.5 px-4 py-3.5 text-left',
    'transition-colors duration-150',
    'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]',
    className,
  ].join(' ');
  if (href) {
    return (
      <Link href={href} className={rowClass} aria-label={ariaLabel}>
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={rowClass} aria-label={ariaLabel} aria-expanded={expanded}>
      {inner}
    </button>
  );
}

/* ── Chip ─────────────────────────────────────────────────────────────── */

export function AppChip({
  label,
  selected,
  onClick,
  className = '',
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={[
        'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3.5',
        'text-[13px] font-semibold transition-colors duration-150',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]',
        selected
          ? 'bg-[var(--accent)] text-white'
          : 'border border-[var(--hairline)] bg-[var(--surface)] text-[var(--label)]',
        className,
      ].join(' ')}
    >
      {selected && <Check className="size-3.5" aria-hidden="true" />}
      {label}
    </button>
  );
}

/* ── Pickup code tiles ────────────────────────────────────────────────── */

/**
 * PickupCodeTiles — the centered pickup-code block from the Track-order
 * mockup: an uppercase "PICKUP CODE" eyebrow, one tile per character
 * (44px squares on the app fill gray, radius 12, bold 22px digits), and a
 * helper line underneath. Non-digit characters (e.g. "A-7") get their own
 * tiles too, so every code renders faithfully.
 */
export function PickupCodeTiles({ code, helper }: { code: string; helper: string }) {
  const chars = code.split('');
  return (
    <div className="flex flex-col items-center px-4 py-5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--label-2)]">
        Pickup code
      </p>
      <div
        className="mt-3 flex justify-center gap-2"
        role="img"
        aria-label={`Pickup code ${code}`}
      >
        {chars.map((c, i) => (
          <span
            key={`${c}-${i}`}
            className={[
              'flex size-11 items-center justify-center rounded-[12px] bg-[var(--fill)]',
              'text-[22px] font-bold text-[var(--label)]',
              'tabular-nums',
            ].join(' ')}
          >
            {c}
          </span>
        ))}
      </div>
      <p className="mt-3 text-[13px] text-[var(--label-2)]">{helper}</p>
    </div>
  );
}

/* ── Status progress segments (order list cards) ───────────────────────── */

/**
 * OrderProgress — the 4-segment progress bar from the Orders mockup
 * (placed → paid → printing → ready). Each segment is a rounded bar; filled
 * segments use the accent, unfilled the track gray. `filled` comes from the
 * order's lifecycle position (1–4).
 */
export function OrderProgress({ filled, total = 4 }: { filled: number; total?: number }) {
  return (
    <div
      className="flex gap-2"
      role="progressbar"
      aria-valuenow={filled}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-label={`Step ${Math.min(filled, total)} of ${total}`}
    >
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={[
            'h-[10px] flex-1 rounded-full',
            i < filled ? 'bg-[var(--accent)]' : 'bg-[var(--track)]',
          ].join(' ')}
        />
      ))}
    </div>
  );
}

/* ── Timeline step icon (Track-order mockup stepper) ───────────────────── */

/**
 * TimelineStepIcon — the stepper node from the Track-order mockup:
 *  - done: filled accent circle with a white check
 *  - current: white circle with a thick accent ring + accent center dot
 *    and a soft accent halo
 *  - future: empty gray-stroke circle
 */
export function TimelineStepIcon({ status }: { status: 'done' | 'current' | 'future' }) {
  if (status === 'done') {
    return (
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]"
      >
        <Check className="size-4 text-white" strokeWidth={3} />
      </span>
    );
  }
  if (status === 'current') {
    return (
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--accent)] bg-[var(--surface)] ring-4 ring-[var(--accent-tint)]"
      >
        <span className="size-2.5 rounded-full bg-[var(--accent)]" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-[#D1D5DB] bg-[var(--surface)]"
    />
  );
}
