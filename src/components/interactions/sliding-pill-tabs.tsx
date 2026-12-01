'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

/**
 * SlidingPillTabs — MicroKit "glide pill tabs" adapted to Skylearn.
 *
 * A 2–3 way switcher where the active pill glides between positions
 * (240ms gentle-spring transform; instant under prefers-reduced-motion via
 * motion-reduce:transition-none). Visual language identical to the previous
 * static toggle: --fill track, --surface pill, soft shadow — so it reads as
 * a polish of the same control, not a new one.
 *
 * Accessibility contract (matches the toggle it replaces):
 *  - role="group" + aria-label describing what is switched
 *  - buttons keep aria-pressed
 *  - every button stays in the tab order (2–3 items — roving tabindex would
 *    hide options from Tab users for no space saving)
 *  - 44px minimum touch targets
 */
export interface SlidingPillTab<T extends string = string> {
  value: T;
  label: string;
  /** Optional leading icon (16px lucide, rendered aria-hidden). */
  icon?: React.ReactNode;
}

export interface SlidingPillTabsProps<T extends string = string> {
  tabs: readonly SlidingPillTab<T>[];
  value: T;
  onChange: (value: T) => void;
  /** ARIA label describing what the group switches (e.g. "View"). */
  ariaLabel: string;
  className?: string;
}

export function SlidingPillTabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  className = '',
}: SlidingPillTabsProps<T>) {
  const groupId = useId();
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.value === value),
  );

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn('relative inline-flex rounded-full bg-[var(--fill)] p-1', className)}
    >
      {/* Sliding pill — width divides evenly across tabs; translate moves by
          its own width per index. Transform-only: no layout shift. */}
      <span
        aria-hidden="true"
        className="absolute bottom-1 left-1 top-1 rounded-full bg-[var(--surface)] shadow-sm transition-transform duration-[240ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none"
        style={{
          width: `calc((100% - 8px) / ${tabs.length})`,
          transform: `translateX(${activeIndex * 100}%)`,
        }}
      />
      {tabs.map((tab) => {
        const active = tab.value === value;
        return (
          <button
            key={`${groupId}-${tab.value}`}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(tab.value)}
            className={cn(
              'relative z-10 inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium transition-colors duration-[240ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2',
              active ? 'text-[var(--label)]' : 'text-[var(--label-2)] hover:text-[var(--label)]',
            )}
          >
            {tab.icon}
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export default SlidingPillTabs;
