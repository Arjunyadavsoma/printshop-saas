'use client';

import type { ReactNode } from 'react';

/**
 * ProgressRing — Skylearn-adapted "progress ring check" interaction.
 *
 * A compact SVG ring that draws its progress arc (480ms ease-out, disabled
 * under prefers-reduced-motion via the motion-reduce: variant) with the
 * child content (usually an icon) in the center. Colour is semantic:
 *   complete → Leaf (var(--leaf-deep))     current → Sky Deep (var(--accent))
 *   error   → coral (var(--error))         track → var(--track)
 * Never colour alone: the caller supplies the icon/text inside.
 *
 * Pure presentation — progress and state ALWAYS come from real data.
 */
export type ProgressRingState = 'incomplete' | 'current' | 'complete' | 'error';

const STATE_COLOR: Record<ProgressRingState, string> = {
  incomplete: 'var(--ink-faint)',
  current: 'var(--accent)',
  complete: 'var(--leaf-deep)',
  error: 'var(--error)',
};

export interface ProgressRingProps {
  /** 0 → 1. Values outside are clamped. */
  progress: number;
  /** Ring diameter in px (default 28 — matches timeline step icons). */
  size?: number;
  /** Stroke width in px (default 2.5). */
  stroke?: number;
  state?: ProgressRingProps2State;
  /** Center content — typically a 16px lucide icon, aria-hidden. */
  children?: ReactNode;
  className?: string;
}

type ProgressRingProps2State = ProgressRingState;

export function ProgressRing({
  progress,
  size = 28,
  stroke = 2.5,
  state = 'incomplete',
  children,
  className = '',
}: ProgressRingProps) {
  const clamped = Math.max(0, Math.min(1, progress));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped);
  const color = STATE_COLOR[state];

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${className}`}
      style={{ width: size, height: size, backgroundColor: 'var(--accent-tint)' }}
      aria-hidden={children ? undefined : true}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="absolute inset-0 -rotate-90 motion-reduce:transition-none"
        style={{ transition: 'stroke-dashoffset 480ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        aria-hidden="true"
        focusable="false"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--track)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      {children}
    </span>
  );
}

export default ProgressRing;
