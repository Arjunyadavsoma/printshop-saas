'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { MOTION } from '@/lib/motion';

/**
 * MorphIcon — two-state icon morph (motion pattern 07: icon morphing).
 *
 * Both icons are stacked in the same grid cell; the inactive one is
 * transparent, slightly scaled down and rotated, so a state change
 * cross-fades + rotates between them. The wrapper keeps the icon box
 * dimensions (no layout shift) and the parent keeps supplying the
 * accessible label — both icons render aria-hidden.
 *
 * - 200ms ease-out (fast interaction band; globals' reduced-motion rule
 *   collapses it to ~0 for prefers-reduced-motion users).
 * - Instant for screen readers: the semantic state is the parent's
 *   aria-pressed/aria-label, which swaps synchronously — the morph is
 *   purely decorative continuity, never information.
 */
export interface MorphIconProps {
  /** Which icon is currently shown. */
  state: 'a' | 'b';
  /** Icon for state 'a' (e.g. Eye). */
  iconA: ReactNode;
  /** Icon for state 'b' (e.g. EyeOff). */
  iconB: ReactNode;
  /** Duration override (ms). Default 200. */
  duration?: number;
  className?: string;
}

export function MorphIcon({
  state,
  iconA,
  iconB,
  duration = 200,
  className = '',
}: MorphIconProps) {
  const showA = state === 'a';
  const transition = `opacity ${duration}ms ${MOTION.easeOutQuint}, transform ${duration}ms ${MOTION.easeOutQuint}`;
  return (
    <span className={cn('relative inline-grid place-items-center', className)} aria-hidden="true">
      <span
        style={{
          gridArea: '1 / 1',
          transition,
          opacity: showA ? 1 : 0,
          transform: showA ? 'scale(1)' : 'scale(0.72) rotate(-12deg)',
        }}
      >
        {iconA}
      </span>
      <span
        style={{
          gridArea: '1 / 1',
          transition,
          opacity: showA ? 0 : 1,
          transform: showA ? 'scale(0.72) rotate(12deg)' : 'scale(1)',
        }}
      >
        {iconB}
      </span>
    </span>
  );
}

export default MorphIcon;
