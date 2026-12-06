'use client';

import { type ReactNode } from 'react';

/**
 * Clear design system — shopkeeper page header.
 *
 * The ONE page-header pattern for every /shop/* route (canonical spec:
 * DESIGN.md "display" step — Inter 24px/600/-0.025em — and the
 * shopkeeper visual identity's "clear page titles" rule).
 *
 * Replaces the three divergent headers the portal accumulated:
 *   - hand-rolled `text-[28px] font-bold` blocks,
 *   - the legacy Square `PageHeader` (`font-display text-2xl/3xl`),
 *   - ad-hoc title paragraphs.
 *
 * Layout: title (+ optional live badge) left, description under it,
 * actions right. Stacks on small screens; actions keep their own
 * wrapping. `aria-live` regions inside the description (e.g. the
 * dashboard's realtime badge) announce correctly because the header
 * itself is a plain flex row, not a live region.
 */

export interface ShopPageHeaderProps {
  /** Page title, sentence case ("Today", "Orders", "Devices & printers"). */
  title: string;
  /** One-line description under the title. Omit on self-evident pages. */
  description?: ReactNode;
  /** Right-aligned actions (buttons, selects). Wraps under the title on mobile. */
  actions?: ReactNode;
  /** Optional inline status badge rendered next to the title (e.g. live feed). */
  badge?: ReactNode;
}

export function ShopPageHeader({ title, description, actions, badge }: ShopPageHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.025em] text-[var(--label)] truncate">
            {title}
          </h1>
          {badge ? <span className="shrink-0">{badge}</span> : null}
        </div>
        {description ? (
          <p className="mt-0.5 text-sm leading-relaxed text-[var(--label-2)]">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>
      ) : null}
    </div>
  );
}
