'use client';

import type { ReactNode } from 'react';
import { ConsumerDesktopHeader } from '@/components/clear/consumer-desktop-header';
import { ConsumerTabBar } from '@/components/clear/consumer-tab-bar';

/**
 * AppScreen — the shared canvas for the four consumer app screens redesigned
 * 1-to-1 from the Dec 2026 reference mockups (Orders, Track order, Scan QR,
 * Shops).
 *
 * Canvas language (from the mockups):
 *  - cool light-gray ground (#F2F3F7 via the `.app-screen` token scope in
 *    globals.css — shared components inside inherit the app palette)
 *  - NO site header — the screen owns its whole viewport, like an app
 *  - a centred 640px column with 16px screen padding
 *  - an optional large-title block: big bold left-aligned title (28px),
 *    quiet gray subtitle, and an optional top actions row (e.g. the circular
 *    search / filter buttons, or the "< Orders" back row on order tracking)
 *
 * Responsive faces:
 *  - Mobile + tablet (< 1024px): the mockup canvas EXACTLY as sent — 640px
 *    column, flat ConsumerTabBar pinned to the bottom.
 *  - Desktop (≥ 1024px): the ConsumerDesktopHeader (sticky horizontal top
 *    nav) + a real desktop canvas — the column widens (default 1060px,
 *    per-page via `desktopWidthClass`), paddings breathe, the title steps
 *    up to 32px. Pages add their own `lg:` grids inside for two-column layouts.
 *
 * Pages opt into the pieces they need; anything they don't pass is omitted
 * exactly as in the mockups (e.g. Scan has no top action, Orders has the
 * circular search button, Track has a back row).
 */

export interface AppScreenProps {
  children: ReactNode;
  /** Optional content ABOVE the title row (e.g. the "< Orders" back row). */
  topRow?: ReactNode;
  /** Large bold page title (e.g. "Orders", "Shops", "Scan QR"). */
  title?: string;
  /** Quiet gray subtitle under the title. */
  subtitle?: string;
  /**
   * Trailing action rendered on the title row, top-right (e.g. the circular
   * search button on Orders, the circular filter button on Shops).
   */
  titleTrailing?: ReactNode;
  /** Extra className for the scrollable content column. */
  className?: string;
  /**
   * Max-width of the desktop canvas (lg+). A full Tailwind literal so the
   * source scanner sees the candidate, e.g. "lg:max-w-[900px]".
   * Defaults to "lg:max-w-[1060px]".
   */
  desktopWidthClass?: string;
}

export function AppScreen({
  children,
  topRow,
  title,
  subtitle,
  titleTrailing,
  className = '',
  desktopWidthClass = 'lg:max-w-[1060px]',
}: AppScreenProps) {
  return (
    <div className="app-screen flex min-h-dvh flex-col bg-[var(--ground)] text-[var(--label)]">
      <ConsumerDesktopHeader />
      <main
        className={[
          'mx-auto w-full max-w-[640px] flex-1 px-4 pt-6',
          // Room for the fixed tab bar (64px) + safe area + breathing room.
          // Written as a full literal so Tailwind's source scanner sees the
          // candidate — template interpolation would hide it.
          'pb-[calc(64px+env(safe-area-inset-bottom)+16px)]',
          // Desktop: no bottom bar — breathe instead (header is sticky above).
          'lg:px-8 lg:pt-8 lg:pb-16',
          desktopWidthClass,
          className,
        ].join(' ')}
      >
        {topRow}
        {(title || titleTrailing) && (
          <div className="flex items-start justify-between gap-3">
            {title && (
              <div className="min-w-0">
                <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-[var(--label)] lg:text-[32px]">
                  {title}
                </h1>
                {subtitle && (
                  <p className="mt-1 text-[15px] leading-snug text-[var(--label-2)] lg:text-[16px]">
                    {subtitle}
                  </p>
                )}
              </div>
            )}
            {titleTrailing}
          </div>
        )}
        {children}
      </main>
      <ConsumerTabBar />
    </div>
  );
}

/**
 * CircularIconButton — the white circular action button from the mockups
 * (search on Orders, filter on Shops): 44px white circle, soft shadow,
 * accent-colored icon. Kept ≥44px for touch targets.
 */
export function CircularIconButton({
  label,
  onClick,
  children,
  expanded,
}: {
  /** Accessible label (e.g. "Search orders"). */
  label: string;
  onClick: () => void;
  children: ReactNode;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={expanded}
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--surface)] text-[var(--accent)] shadow-[0_1px_3px_rgb(17_17_20_/_0.10),0_4px_12px_-4px_rgb(17_17_20_/_0.12)] transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
    >
      {children}
    </button>
  );
}

export default AppScreen;
