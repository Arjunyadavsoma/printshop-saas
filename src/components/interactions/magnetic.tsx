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
 * Magnetic — motion pattern 05: a restrained magnetic nudge for one
 * high-priority desktop action. The child (usually a link/button) drifts
 * up to `maxShift` px toward the pointer while the pointer is inside and
 * springs back when it leaves.
 *
 * Guards (same media queries as MouseSpotlight):
 *  - fine pointer + hover-capable device, and no reduced motion. Touch
 *    users get the plain control; keyboard users are unaffected (focus
 *    never transforms it — equivalent functionality, no pointer effects).
 *  - The clickable element's dimensions never change; only a ≤6px visual
 *    translation. Never use on payment confirmations, destructive or
 *    dense dashboard controls.
 */
export interface MagneticProps {
  children: ReactNode;
  className?: string;
  /** Max drift in px (default 6). */
  maxShift?: number;
}

export function Magnetic({ children, className, maxShift = 6 }: MagneticProps) {
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const targetRef = useRef<{ x: number; y: number } | null>(null);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const fine = window.matchMedia('(pointer: fine)');
    const hover = window.matchMedia('(hover: hover)');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      const ok = fine.matches && hover.matches && !reduce.matches;
      setEnabled((prev) => (prev === ok ? prev : ok));
      if (!ok && innerRef.current) innerRef.current.style.transform = '';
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
    const inner = innerRef.current;
    const target = targetRef.current;
    if (!inner) return;
    if (!target) {
      inner.style.transform = 'translate(0px, 0px)';
      return;
    }
    inner.style.transform = `translate(${target.x}px, ${target.y}px)`;
  }, []);

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!enabled) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      // Raw offset from centre, clamped to maxShift so the drift stays
      // subtle; large containers still only nudge a few px.
      const rawX = (e.clientX - cx) / Math.max(rect.width / 2, 1);
      const rawY = (e.clientY - cy) / Math.max(rect.height / 2, 1);
      targetRef.current = {
        x: Math.max(-maxShift, Math.min(maxShift, rawX * maxShift)),
        y: Math.max(-maxShift, Math.min(maxShift, rawY * maxShift)),
      };
      if (rafRef.current == null) {
        rafRef.current = requestAnimationFrame(paint);
      }
    },
    [enabled, maxShift, paint],
  );

  const onPointerLeave = useCallback(() => {
    if (!enabled) return;
    targetRef.current = null;
    if (rafRef.current == null) {
      rafRef.current = requestAnimationFrame(paint);
    }
  }, [enabled, paint]);

  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  return (
    <div className={cn('inline-flex', className)} onPointerMove={onPointerMove} onPointerLeave={onPointerLeave}>
      <span
        ref={innerRef}
        className="inline-flex w-full will-change-transform"
        style={{ transition: `transform ${MOTION.durationStandard}ms ${MOTION.easeSpring}` }}
      >
        {children}
      </span>
    </div>
  );
}

export default Magnetic;
