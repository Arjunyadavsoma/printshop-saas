'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Shared motion utilities — SKYLEARn motion rules (single source for JS).
 *
 * Mirrors the CSS tokens in globals.css (@theme):
 *   --duration-standard: 240ms   (interactions)
 *   --duration-progress: 480ms   (progress fills)
 *   --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)  (gentle overshoot)
 *   --ease-out-quint: cubic-bezier(0.22, 1, 0.36, 1)
 * Reduced motion: transitions shorten to 120ms in CSS; JS-driven animations
 * (count-up, ring draws) jump to their final state immediately.
 *
 * Keep this file small — simple transitions stay in CSS; only interactions
 * that need JS timing import from here.
 */

export const MOTION = {
  /** Standard interaction duration (ms) — buttons, pills, lifts. */
  durationStandard: 240,
  /** Progress transition duration (ms) — rings, bars, count-ups. */
  durationProgress: 480,
  /** Fast interaction (ms) — icon morphs, small-control color snaps. */
  durationFast: 150,
  /** Emphasis transition (ms) — spotlight fades, one-shot emphasis. */
  durationEmphasis: 320,
  /** Complex entrance (ms) — directional step/view entries. */
  durationEntrance: 400,
  /** Reduced-motion duration (ms). */
  durationReduced: 120,
  /** Gentle spring overshoot (Skylearn standard easing). */
  easeSpring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  /** Long-tail ease-out (progress fills, entrances). */
  easeOutQuint: 'cubic-bezier(0.22, 1, 0.36, 1)',
  /** Faster ease-in for exits. */
  easeExit: 'cubic-bezier(0.4, 0, 1, 1)',
  /** Button press scale (0.97–0.99 per motion spec). */
  scalePress: 0.97,
} as const;

/** True while the user asks for reduced motion (live-updating). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return reduced;
}

/**
 * Eased count-up for NONCRITICAL statistics (dashboard numbers).
 *
 * - Server render + first client render show the FINAL value (no hydration
 *   mismatch, and the value is correct if JS never runs / motion is off).
 * - After mount the value animates 0 → target ONCE, over `duration`, with
 *   an ease-out curve. Subsequent target changes render instantly — live
 *   dashboards (aria-live stats, realtime queues) must not re-run an
 *   animation on every update ("avoid excessive repeated animation").
 * - Under prefers-reduced-motion it never animates.
 * - Consumers must render with tabular numerals (`tabular-nums`) so digits
 *   don't shift width mid-count.
 */
export function useCountUp(target: number, duration: number = MOTION.durationProgress): number {
  const [display, setDisplay] = useState(target);
  const reduced = useReducedMotion();
  const rafRef = useRef<number | null>(null);
  const hasAnimatedRef = useRef(false);

  useEffect(() => {
    // Read the query directly here as well as via the hook state: the state
    // lags one frame behind mount (its own effect runs in the same commit),
    // which would otherwise schedule — and briefly run — the animation even
    // for reduced-motion users.
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (hasAnimatedRef.current || reduced || prefersReduced || !Number.isFinite(target)) {
      setDisplay(target);
      return;
    }
    // Ignore trivial targets (0/1) — a count from 0 to 1 is noise.
    if (target <= 1) {
      hasAnimatedRef.current = true;
      setDisplay(target);
      return;
    }
    hasAnimatedRef.current = true;
    const start = performance.now();
    const tick = (now: number) => {
      // Clamp on both ends: rAF timestamps share the performance.now()
      // clock in real browsers, but a defensive clamp keeps the eased
      // value in [0, 1] no matter what the scheduler reports.
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      // ease-out-quint
      const eased = 1 - Math.pow(1 - t, 5);
      setDisplay(target * eased);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setDisplay(target);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [target, duration, reduced]);

  return display;
}
