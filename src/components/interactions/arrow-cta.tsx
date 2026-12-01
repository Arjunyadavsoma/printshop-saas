'use client';

import type { ReactNode } from 'react';

/**
 * ArrowCTA — MicroKit "sliding arrow label / next reveal" adapted to Skylearn.
 *
 * A link or button CTA whose trailing arrow nudges forward 2px on hover and
 * focus (240ms ease-out; static under prefers-reduced-motion). Nothing else
 * changes — no colour swap, no fill, no glow. The nudge is decorative
 * (aria-hidden arrow); the action itself is immediate and identical with or
 * without the animation.
 *
 * Use for forward-navigation CTAs only (View shop, Find a print shop,
 * Continue) — never for destructive or ambiguous actions.
 */
export interface ArrowCTAProps {
  children: ReactNode;
  /** Forward-navigation URL. */
  href: string;
  className?: string;
  /** Render as an inline-flex row (default) or standalone. */
  variant?: 'link' | 'button';
}

export function ArrowCTA({ children, href, className = '', variant = 'link' }: ArrowCTAProps) {
  const base =
    'group inline-flex items-center gap-1 font-semibold text-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 rounded-[4px]';
  const variantClass =
    variant === 'button'
      ? 'min-h-[44px] justify-center rounded-[16px] bg-[var(--accent)] px-5 text-sm text-[var(--on-accent)] transition-colors duration-[240ms] hover:bg-[var(--accent-press)]'
      : 'text-[13px] underline underline-offset-2';

  return (
    <a href={href} className={`${base} ${variantClass} ${className}`}>
      {children}
      <svg
        className="size-3.5 transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5 motion-reduce:transition-none"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 8h10M9 4l4 4-4 4" />
      </svg>
    </a>
  );
}

export default ArrowCTA;
