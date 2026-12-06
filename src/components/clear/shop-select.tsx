'use client';

import { useId, type SelectHTMLAttributes } from 'react';

/**
 * Clear design system — shopkeeper select.
 *
 * ONE native <select> vocabulary for every /shop/* page (the portal
 * previously shipped three: 36px bordered on Orders, 48px borderless
 * fill on Order detail / Walk-in, and shadcn Select on the legacy
 * Square pages). Native selects keep platform-standard affordances
 * (Operate mode: familiar beats fancy), styled to the Clear input
 * language: hairline border, surface fill, --radius-input corners,
 * accent focus ring.
 *
 * Touch-safe 44px height everywhere (filters included — a shopkeeper
 * flips these one-handed at the counter). Optional visible label
 * rendered above, wired via <label htmlFor>.
 */

export interface ShopSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ShopSelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'children'> {
  /** Visible label above the control. */
  label?: string;
  /** Options — plain value/label pairs. */
  options: ShopSelectOption[];
  /** Controlled value. */
  value: string;
  /** Change handler receiving the raw string value. */
  onChange: (value: string) => void;
  /** Accessible name when no visible label is rendered. */
  ariaLabel?: string;
  /** Width: full (default, mobile-friendly) or auto (inline toolbar). */
  width?: 'full' | 'auto';
}

export function ShopSelect({
  label,
  options,
  value,
  onChange,
  ariaLabel,
  width = 'full',
  className = '',
  id: idProp,
  ...rest
}: ShopSelectProps) {
  const autoId = useId();
  const id = idProp ?? `shop-select-${autoId}`;
  return (
    <div className={`flex flex-col gap-1.5 ${width === 'auto' ? 'sm:w-auto' : 'w-full'} ${className}`.trim()}>
      {label ? (
        <label htmlFor={id} className="text-[12px] font-semibold text-[var(--label-2)]">
          {label}
        </label>
      ) : null}
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label ? undefined : ariaLabel}
        className={[
          'min-h-[44px] w-full rounded-[var(--radius-input)] border border-[var(--hairline)]',
          'bg-[var(--surface)] px-3 text-[15px] text-[var(--label)]',
          'transition-[border-color,box-shadow]',
          'focus:outline-none focus:border-[var(--accent)] focus:ring-[4px] focus:ring-[var(--accent-tint)]',
          width === 'auto' ? 'sm:w-auto sm:text-[14px]' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export { ShopSelect as ClearShopSelect };
export default ShopSelect;
