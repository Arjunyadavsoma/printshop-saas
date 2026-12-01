// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, cleanup } from '@testing-library/react';
import { useEffect } from 'react';
import * as React from 'react';

/**
 * Shared interaction components — Phase 6 of the MicroKit integration.
 * jsdom-safe logic tests: the visuals (canvas, transforms) are verified in
 * Playwright; these lock the BEHAVIOUR contracts:
 *  - SlidingPillTabs: group semantics, aria-pressed, onChange, active pill
 *  - CountUp: no-JS/reduced-motion correctness, animated path, formatting
 *  - ProgressRing: clamping, state colours, aria rules
 *  - ArrowCTA: navigation href, decorative arrow
 */

// ── matchMedia mock (jsdom lacks it; motion hooks depend on it) ──────────
const listeners = new Set<(e: { matches: boolean }) => void>();
let reduceMotion = false;
beforeEach(() => {
  reduceMotion = false;
  window.matchMedia = ((query: string) => ({
    // Live getter — the hook's `update` reads mq.matches when the change
    // event fires, so it must reflect the CURRENT flag, not a snapshot.
    get matches() {
      return query.includes('reduce') ? reduceMotion : false;
    },
    media: query,
    addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => {
      listeners.add(cb);
    },
    removeEventListener: (_: string, cb: (e: { matches: boolean }) => void) => {
      listeners.delete(cb);
    },
    addListener: (cb: (e: { matches: boolean }) => void) => listeners.add(cb),
    removeListener: (cb: (e: { matches: boolean }) => void) => listeners.delete(cb),
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  listeners.clear();
  vi.restoreAllMocks();
});

// ── SlidingPillTabs ──────────────────────────────────────────────────────
describe('SlidingPillTabs', () => {
  it('renders as a labelled group with aria-pressed on the active tab', async () => {
    const { SlidingPillTabs } = await import('@/components/interactions/sliding-pill-tabs');
    const onChange = vi.fn();
    render(
      <SlidingPillTabs
        ariaLabel="View"
        tabs={[
          { value: 'list', label: 'List' },
          { value: 'map', label: 'Map' },
        ]}
        value="map"
        onChange={onChange}
      />,
    );
    const group = screen.getByRole('group', { name: 'View' });
    expect(group).toBeTruthy();
    const mapBtn = screen.getByRole('button', { name: 'Map' });
    const listBtn = screen.getByRole('button', { name: 'List' });
    expect(mapBtn.getAttribute('aria-pressed')).toBe('true');
    expect(listBtn.getAttribute('aria-pressed')).toBe('false');
    // 44px touch target
    expect(mapBtn.className).toContain('min-h-[44px]');
  });

  it('fires onChange exactly once per click', async () => {
    const { SlidingPillTabs } = await import('@/components/interactions/sliding-pill-tabs');
    const onChange = vi.fn();
    render(
      <SlidingPillTabs
        ariaLabel="View"
        tabs={[
          { value: 'list', label: 'List' },
          { value: 'map', label: 'Map' },
        ]}
        value="list"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('map');
  });
});

// ── CountUp ──────────────────────────────────────────────────────────────
describe('CountUp', () => {
  it('renders the final value first (SSR/no-JS correct, no hydration mismatch)', async () => {
    const { CountUp } = await import('@/components/interactions/count-up');
    render(<CountUp value={42} />);
    // First paint shows the final value; the count starts after mount.
    expect(screen.getByText('42')).toBeTruthy();
  });

  it('animates from 0 to the target with rAF (eased, ends exact)', async () => {
    const { CountUp } = await import('@/components/interactions/count-up');
    // Deterministic rAF driven by the test, on the same clock as
    // performance.now() (real rAF timestamps are monotonic from it).
    let rafCbs: FrameRequestCallback[] = [];
    let now = performance.now();
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCbs.push(cb);
      return rafCbs.length;
    }) as unknown as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = (() => {}) as unknown as typeof window.cancelAnimationFrame;

    render(<CountUp value={100} />);
    // Drive the animation: 480ms at 60fps = ~29 frames; step 60ms per tick.
    let lastText = '';
    for (let i = 0; i < 12; i++) {
      now += 40;
      const cbs = rafCbs;
      rafCbs = [];
      act(() => {
        cbs.forEach((cb) => cb(now));
      });
      lastText = screen.getByText(/^\d+$/).textContent ?? '';
    }
    // Mid-flight the value is between 0 and 100.
    const mid = parseInt(lastText, 10);
    expect(mid).toBeGreaterThanOrEqual(0);
    expect(mid).toBeLessThanOrEqual(100);

    // Flush to completion.
    while (rafCbs.length > 0) {
      now += 400;
      const cbs = rafCbs;
      rafCbs = [];
      act(() => {
        cbs.forEach((cb) => cb(now));
      });
    }
    expect(screen.getByText('100')).toBeTruthy();
  });

  it('jumps straight to the target under prefers-reduced-motion', async () => {
    reduceMotion = true;
    const { CountUp } = await import('@/components/interactions/count-up');
    const rafCbs: FrameRequestCallback[] = [];
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCbs.push(cb);
      return 1;
    }) as unknown as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = (() => {}) as unknown as typeof window.cancelAnimationFrame;
    render(<CountUp value={77} />);
    // Final value immediately; no rAF callback ever EXECUTES (any scheduled
    // frame is cancelled before running), so the number never leaves 77.
    await waitFor(() => expect(screen.getByText('77')).toBeTruthy());
    act(() => {
      rafCbs.splice(0).forEach((cb) => cb(performance.now() + 1000));
    });
    expect(screen.getByText('77')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('renders later value changes instantly (no repeated animation on live stats)', async () => {
    const { CountUp } = await import('@/components/interactions/count-up');
    const rafCbs: FrameRequestCallback[] = [];
    let now = performance.now();
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafCbs.push(cb);
      return 1;
    }) as unknown as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = (() => {}) as unknown as typeof window.cancelAnimationFrame;

    const { rerender } = render(<CountUp value={50} />);
    // finish the initial count
    while (rafCbs.length > 0) {
      now += 400;
      const cbs = rafCbs.splice(0);
      act(() => { cbs.forEach((cb) => cb(now)); });
    }
    expect(screen.getByText('50')).toBeTruthy();

    // Live update: value changes -> instant, no new frames scheduled.
    rerender(<CountUp value={75} />);
    expect(screen.getByText('75')).toBeTruthy();
    expect(rafCbs.length).toBe(0);
  });

  it('supports custom formatting and tabular numerals', async () => {
    const { CountUp } = await import('@/components/interactions/count-up');
    render(<CountUp value={3} format={(n) => `₹${Math.round(n)}`} />);
    const el = screen.getByText('₹3');
    expect(el.className).toContain('tabular-nums');
  });
});

// ── ProgressRing ─────────────────────────────────────────────────────────
describe('ProgressRing', () => {
  it('clamps progress outside 0–1', async () => {
    const { ProgressRing } = await import('@/components/interactions/progress-ring');
    const { container, rerender } = render(<ProgressRing progress={1.7} state="complete" />);
    const circles = container.querySelectorAll('circle');
    const full = circles[1];
    // progress 1 → dashoffset 0 (fully drawn)
    expect(full.getAttribute('stroke-dashoffset')).toBe('0');
    rerender(<ProgressRing progress={-0.5} state="complete" />);
    const circles2 = container.querySelectorAll('circle');
    // progress 0 → offset == circumference (nothing drawn)
    const r = 12.75;
    expect(parseFloat(circles2[1].getAttribute('stroke-dashoffset') ?? '0')).toBeCloseTo(
      2 * Math.PI * r,
      1,
    );
  });

  it('uses the semantic colour per state', async () => {
    const { ProgressRing } = await import('@/components/interactions/progress-ring');
    const { container, rerender } = render(<ProgressRing progress={1} state="complete" />);
    const ring = () => container.querySelectorAll('circle')[1];
    expect(ring().getAttribute('stroke')).toBe('var(--leaf-deep)');
    rerender(<ProgressRing progress={0.5} state="current" />);
    expect(ring().getAttribute('stroke')).toBe('var(--accent)');
    rerender(<ProgressRing progress={0.3} state="error" />);
    expect(ring().getAttribute('stroke')).toBe('var(--error)');
  });

  it('marks the SVG decorative (state is conveyed by surrounding text)', async () => {
    const { ProgressRing } = await import('@/components/interactions/progress-ring');
    const { container } = render(<ProgressRing progress={0.5} state="current" />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });
});

// ── ArrowCTA ─────────────────────────────────────────────────────────────
describe('ArrowCTA', () => {
  it('renders a real link to the href with a decorative arrow', async () => {
    const { ArrowCTA } = await import('@/components/interactions/arrow-cta');
    render(
      <ArrowCTA href="/s/some-shop" variant="link">
        View shop
      </ArrowCTA>,
    );
    const link = screen.getByRole('link', { name: 'View shop' });
    expect(link.getAttribute('href')).toBe('/s/some-shop');
    const arrow = link.querySelector('svg');
    expect(arrow?.getAttribute('aria-hidden')).toBe('true');
    // Reduced-motion escape hatch present on the arrow (SVG className is an
    // SVGAnimatedString — read the attribute).
    expect(arrow?.getAttribute('class')).toContain('motion-reduce:transition-none');
  });
});

// ── motion lib tokens ────────────────────────────────────────────────────
describe('lib/motion tokens', () => {
  it('exposes the Skylearn durations and easings', async () => {
    const { MOTION } = await import('@/lib/motion');
    expect(MOTION.durationStandard).toBe(240);
    expect(MOTION.durationProgress).toBe(480);
    expect(MOTION.easeSpring).toBe('cubic-bezier(0.34, 1.56, 0.64, 1)');
    expect(MOTION.easeOutQuint).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
  });

  it('useReducedMotion reflects the media query', async () => {
    const { useReducedMotion } = await import('@/lib/motion');
    // Collect observed values via an effect (render must stay pure).
    const seen: boolean[] = [];
    function Probe() {
      const value = useReducedMotion();
      useEffect(() => {
        seen.push(value);
      }, [value]);
      return null;
    }
    render(<Probe />);
    // effects run → the mock reports reduceMotion=false
    await waitFor(() => expect(seen[seen.length - 1]).toBe(false));
    reduceMotion = true;
    act(() => {
      listeners.forEach((cb) => cb({ matches: true }));
    });
    await waitFor(() => expect(seen[seen.length - 1]).toBe(true));
  });
});
