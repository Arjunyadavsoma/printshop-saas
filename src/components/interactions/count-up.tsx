'use client';

import { useCountUp } from '@/lib/motion';

/**
 * CountUp — MicroKit "count up number" adapted to Skylearn.
 *
 * NONCRITICAL statistics only (dashboard totals, queue counts). The value is
 * NEVER animated to imply something happened (payment/print states stay in
 * their existing verified components) — this is numeric emphasis on load.
 *
 * - Renders the final value on the server and first client paint (correct
 *   without JS; no hydration mismatch), then counts 0 → value after mount.
 * - prefers-reduced-motion: no count, final value immediately.
 * - `tabular-nums` is applied here so digits keep a stable width.
 * - `format` controls the rendered string (default: locale integer).
 */
export interface CountUpProps {
  value: number;
  /** Milliseconds for the count (default 480 — the Skylearn progress duration). */
  duration?: number;
  /** Formatter for the current display value (e.g. ₹, percentages). */
  format?: (n: number) => string;
  className?: string;
}

const defaultFormat = (n: number) => Math.round(n).toLocaleString('en-IN');

export function CountUp({ value, duration, format = defaultFormat, className = '' }: CountUpProps) {
  const display = useCountUp(value, duration);
  return (
    <span className={`tabular-nums ${className}`}>{format(display)}</span>
  );
}

export default CountUp;
