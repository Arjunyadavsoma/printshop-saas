'use client';

import { useRef, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * DirectionalSlide — motion pattern 09: directional view/step transitions.
 *
 * Enter-only: the incoming view fades + slides ~14px from the direction of
 * travel; the outgoing view unmounts immediately (navigation is never
 * blocked by a decorative exit — pattern 12). Because the parent keys this
 * component (key={view}), every switch is a fresh mount; rapid switching
 * simply starts a new animation from the correct initial state, so
 * interrupted animations always settle into the right end state.
 *
 * Transform + opacity only (compositor-friendly). Under reduced motion the
 * slide distance is 0 and the duration 0 — the content just appears.
 *
 * Direction semantics: 1 = forward (downstream navigation), -1 = back.
 *
 * FIXED-DESCENDANT SAFETY: while ANY transform is live (even the resting
 * `translateX(0)` some framer-motion builds retain), this wrapper becomes
 * the containing block for `position: fixed` descendants — the print
 * studio's fixed bottom Proceed bar would pin to THIS element's bottom
 * (mid-document) instead of the viewport. onAnimationComplete strips the
 * transform so the trap never outlives the 0.22s entrance.
 */
export interface DirectionalSlideProps {
  /** 1 = enter from the right (forward), -1 = from the left (back). */
  direction: 1 | -1;
  /** Travel distance in px (default 14). */
  distance?: number;
  /** Duration in seconds (default 0.22). */
  duration?: number;
  children: ReactNode;
  className?: string;
}

export function DirectionalSlide({
  direction,
  distance = 14,
  duration = 0.22,
  children,
  className,
}: DirectionalSlideProps) {
  const reduced = useReducedMotion();
  const x = reduced ? 0 : direction * distance;
  const ms = reduced ? 0 : duration;
  const ref = useRef<HTMLDivElement>(null);

  return (
    <motion.div
      ref={ref}
      className={cn('min-w-0', className)}
      initial={{ opacity: 0, x }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: ms, ease: [0.22, 1, 0.36, 1] }}
      onAnimationComplete={() => {
        // Strip the resting transform — see the fixed-descendant note above.
        // A no-op when framer-motion already cleaned it (transform: none).
        if (ref.current && ref.current.style.transform !== '') {
          ref.current.style.removeProperty('transform');
        }
      }}
    >
      {children}
    </motion.div>
  );
}

export default DirectionalSlide;
