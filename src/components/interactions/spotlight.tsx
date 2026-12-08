'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';
import { MOTION } from '@/lib/motion';

/**
 * MouseSpotlight — motion pattern 06: a soft radial gradient that follows
 * the pointer across one container. Restrained by design:
 *
 *  - Overlay sits BEHIND content (z-0; content should carry `relative
 *    z-10`) so it never covers text or reduces contrast — it only tints
 *    the whitespace around content.
 *  - Pointer tracking is scoped to this container (no global listeners).
 *  - Disabled entirely for touch-primary devices and reduced-motion users;
 *    the overlay then never mounts its behaviour (listeners are removed).
 *  - pointermove is rAF-throttled — one style write per frame max.
 *  - Fade in/out uses opacity only (320ms emphasis band).
 *
 * The gradient colour derives from the site accent token via color-mix,
 * so it follows the product's brand automatically.
 */
export interface MouseSpotlightProps {
  children: ReactNode;
  className?: string;
  /** Spotlight radius in px (default 260). */
  radius?: number;
  /** Accent mix percentage 0–100 (default 8 — low intensity). */
  intensity?: number;
}

export function MouseSpotlight({
  children,
  className,
  radius = 260,
  intensity = 8,
}: MouseSpotlightProps) {
  const overlayRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [enabled, setEnabled] = useState(false);

  /* Enable only for fine pointers + hover + motion allowed. Re-checked
     when any of those media queries change (e.g. user toggles reduced
     motion, or a touch laptop attaches a mouse). */
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const fine = window.matchMedia('(pointer: fine)');
    const hover = window.matchMedia('(hover: hover)');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      const ok = fine.matches && hover.matches && !reduce.matches;
      setEnabled((prev) => (prev === ok ? prev : ok));
    };
    sync();
    fine.addEventListener('change', sync);
    hover.addEventListener('change', sync);
    reduce.addEventListener('change', sync);
    return () => {
      fine.removeEventListener('change', sync);
      hover.removeEventListener('change', sync);
      reduce.removeEventListener('change', sync);
    };
  }, []);

  const paint = useCallback(() => {
    rafRef.current = null;
    const overlay = overlayRef.current;
    const point = lastPointRef.current;
    if (!overlay || !point) return;
    overlay.style.setProperty('--spot-x', `${point.x}px`);
    overlay.style.setProperty('--spot-y', `${point.y}px`);
    overlay.style.opacity = '1';
  }, []);

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!enabled) return;
      const rect = e.currentTarget.getBoundingClientRect();
      lastPointRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      if (rafRef.current == null) {
        rafRef.current = requestAnimationFrame(paint);
      }
    },
    [enabled, paint],
  );

  const onPointerLeave = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    lastPointRef.current = null;
    if (overlayRef.current) overlayRef.current.style.opacity = '0';
  }, []);

  /* Cancel any in-flight frame on unmount (pattern 12: no leaked timers). */
  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  return (
    <div
      className={cn('relative', className)}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      {children}
      {enabled && (
        <span
          ref={overlayRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 opacity-0"
          style={{
            transition: `opacity ${MOTION.durationEmphasis}ms ${MOTION.easeOutQuint}`,
            background: `radial-gradient(${radius}px circle at var(--spot-x, 50%) var(--spot-y, 50%), color-mix(in srgb, var(--accent) ${intensity}%, transparent), transparent 65%)`,
          }}
        />
      )}
    </div>
  );
}

export default MouseSpotlight;
