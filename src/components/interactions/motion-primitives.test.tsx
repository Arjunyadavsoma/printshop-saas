// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';
import * as React from 'react';
import { useUndoableRemove } from '@/components/interactions/animated-undo';

/**
 * Motion primitives (website-wide motion system) — behaviour contracts.
 * Visuals (transforms, gradients) are verified in the browser; these lock
 * the SEMANTICS: guards, state, cleanup and honest-undo lifecycle.
 *
 *  - MorphIcon: both icons stacked, state cross-fade values, aria-hidden.
 *  - DirectionalSlide: renders children (direction is visual-only).
 *  - MouseSpotlight: no overlay for touch/reduced-motion; overlay behind
 *    content for fine pointers.
 *  - Magnetic: no transform for reduced motion; spring transform for fine
 *    pointers after pointermove.
 *  - useUndoableRemove: the honest undo lifecycle (hide → undo | expiry).
 */

// ── matchMedia mock with controllable flags ──────────────────────────────
const listeners = new Set<(e: { matches: boolean }) => void>();
const flags = { fine: true, hover: true, reduce: false };
beforeEach(() => {
  flags.fine = true;
  flags.hover = true;
  flags.reduce = false;
  window.matchMedia = ((query: string) => ({
    get matches() {
      if (query.includes('prefers-reduced-motion')) return flags.reduce;
      if (query.includes('pointer')) return flags.fine;
      if (query.includes('hover')) return flags.hover;
      return false;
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
  vi.useRealTimers();
});

// ── MorphIcon ────────────────────────────────────────────────────────────
describe('MorphIcon', () => {
  it('stacks both icons, hides the inactive one, and is aria-hidden', async () => {
    const { MorphIcon } = await import('@/components/interactions/morph-icon');
    render(
      <MorphIcon
        state="a"
        iconA={<svg data-testid="icon-a" />}
        iconB={<svg data-testid="icon-b" />}
      />,
    );
    const wrapper = screen.getByTestId('icon-a').parentElement?.parentElement;
    expect(wrapper).toBeTruthy();
    expect(wrapper?.getAttribute('aria-hidden')).toBe('true');
    const a = screen.getByTestId('icon-a').parentElement as HTMLElement;
    const b = screen.getByTestId('icon-b').parentElement as HTMLElement;
    expect(a.style.opacity).toBe('1');
    expect(b.style.opacity).toBe('0');
    expect(a.style.transform).toBe('scale(1)');
    expect(b.style.transform).toBe('scale(0.72) rotate(12deg)');
  });

  it('swaps opacity/transform when the state flips to b', async () => {
    const { MorphIcon } = await import('@/components/interactions/morph-icon');
    const { rerender } = render(
      <MorphIcon state="a" iconA={<svg data-testid="icon-a" />} iconB={<svg data-testid="icon-b" />} />,
    );
    rerender(
      <MorphIcon state="b" iconA={<svg data-testid="icon-a" />} iconB={<svg data-testid="icon-b" />} />,
    );
    const a = screen.getByTestId('icon-a').parentElement as HTMLElement;
    const b = screen.getByTestId('icon-b').parentElement as HTMLElement;
    expect(a.style.opacity).toBe('0');
    expect(b.style.opacity).toBe('1');
    expect(b.style.transform).toBe('scale(1)');
  });
});

// ── DirectionalSlide ─────────────────────────────────────────────────────
describe('DirectionalSlide', () => {
  it('renders its children (the direction is visual only)', async () => {
    const { DirectionalSlide } = await import('@/components/interactions/directional-slide');
    render(
      <DirectionalSlide direction={1}>
        <p data-testid="content">Step body</p>
      </DirectionalSlide>,
    );
    expect(screen.getByTestId('content')).toBeTruthy();
  });
});

// ── MouseSpotlight ───────────────────────────────────────────────────────
describe('MouseSpotlight', () => {
  it('mounts the overlay for fine pointers and places it behind content', async () => {
    const { MouseSpotlight } = await import('@/components/interactions/spotlight');
    render(
      <MouseSpotlight>
        <div data-testid="content" className="relative z-10">
          Hero content
        </div>
      </MouseSpotlight>,
    );
    await waitFor(() => {
      // Overlay span exists, is aria-hidden and pointer-events-none.
      const container = document.querySelector('.relative');
      const overlays = container?.querySelectorAll('span[aria-hidden="true"]');
      expect(overlays?.length).toBeGreaterThan(0);
      const overlay = overlays![0] as HTMLElement;
      expect(overlay.className).toContain('pointer-events-none');
      // Content is still present and untouched.
      expect(screen.getByTestId('content')).toBeTruthy();
    });
  });

  it('never mounts the overlay under prefers-reduced-motion', async () => {
    flags.reduce = true;
    const { MouseSpotlight } = await import('@/components/interactions/spotlight');
    render(
      <MouseSpotlight>
        <div data-testid="content">Hero content</div>
      </MouseSpotlight>,
    );
    await act(async () => {});
    const container = document.querySelector('.relative');
    expect(container?.querySelectorAll('span[aria-hidden="true"]').length ?? 0).toBe(0);
  });

  it('never mounts the overlay for touch-primary devices', async () => {
    flags.fine = false;
    flags.hover = false;
    const { MouseSpotlight } = await import('@/components/interactions/spotlight');
    render(
      <MouseSpotlight>
        <div data-testid="content">Hero content</div>
      </MouseSpotlight>,
    );
    await act(async () => {});
    const container = document.querySelector('.relative');
    expect(container?.querySelectorAll('span[aria-hidden="true"]').length ?? 0).toBe(0);
  });
});

// ── Magnetic ─────────────────────────────────────────────────────────────
describe('Magnetic', () => {
  it('applies a clamped transform after pointermove and resets on leave', async () => {
    const { Magnetic } = await import('@/components/interactions/magnetic');
    render(
      <Magnetic>
        <a data-testid="cta" href="/find-a-shop">
          Find a print shop
        </a>
      </Magnetic>,
    );
    const wrapper = screen.getByTestId('cta').parentElement?.parentElement as HTMLElement;
    const inner = screen.getByTestId('cta').parentElement as HTMLElement;
    expect(wrapper).toBeTruthy();
    fireEvent.pointerMove(wrapper, { clientX: 40, clientY: 30 });
    await waitFor(() => {
      // jsdom rects are 0×0; raw offset = client/1 clamped to ±6px.
      expect(inner.style.transform).toMatch(/translate\((-?\d+(\.\d+)?)px, (-?\d+(\.\d+)?)px\)/);
    });
    fireEvent.pointerLeave(wrapper);
    await waitFor(() => {
      // jsdom's CSSOM may normalize translate(0px, 0px) → translate(0px).
      expect(inner.style.transform).toMatch(/^translate\(0px(, 0px)?\)$/);
    });
  });

  it('does not transform under prefers-reduced-motion', async () => {
    flags.reduce = true;
    const { Magnetic } = await import('@/components/interactions/magnetic');
    render(
      <Magnetic>
        <a data-testid="cta" href="/x">
          CTA
        </a>
      </Magnetic>,
    );
    await act(async () => {});
    const wrapper = screen.getByTestId('cta').parentElement?.parentElement as HTMLElement;
    const inner = screen.getByTestId('cta').parentElement as HTMLElement;
    fireEvent.pointerMove(wrapper, { clientX: 500, clientY: 500 });
    await act(async () => {});
    expect(inner.style.transform).toBe('');
  });
});

// ── useUndoableRemove + UndoNotice ───────────────────────────────────────
describe('useUndoableRemove', () => {
  interface Item { id: string; name: string }

  function setup(items: Item[]) {
    const calls = {
      hide: [] as string[],
      restore: [] as { item: Item; index: number }[],
      commit: [] as Item[],
    };
    const hook = renderHook(
      (props: { items: Item[] }) =>
        useUndoableRemove<Item>({
          windowMs: 5000,
          resolve: (id) => {
            const index = props.items.findIndex((i) => i.id === id);
            if (index < 0) return undefined;
            return { item: props.items[index], index };
          },
          onHide: (id) => calls.hide.push(id),
          onRestore: (item, index) => calls.restore.push({ item, index }),
          onCommit: (item) => calls.commit.push(item),
        }),
      { initialProps: { items } },
    );
    return { hook, calls };
  }

  it('hides immediately, exposes pending with countdown, and restores on undo', async () => {
    vi.useFakeTimers();
    const items: Item[] = [
      { id: 'a', name: 'thesis.pdf' },
      { id: 'b', name: 'notes.docx' },
    ];
    const { hook, calls } = setup(items);
    act(() => {
      hook.result.current.request('a');
    });
    expect(calls.hide).toEqual(['a']);
    expect(hook.result.current.pending?.item.name).toBe('thesis.pdf');
    expect(hook.result.current.pending?.secondsLeft).toBe(5);
    act(() => {
      vi.advanceTimersByTime(2200);
    });
    expect(hook.result.current.pending?.secondsLeft).toBe(3);
    act(() => {
      hook.result.current.undo();
    });
    expect(calls.restore).toEqual([{ item: { id: 'a', name: 'thesis.pdf' }, index: 0 }]);
    expect(calls.commit).toEqual([]); // nothing irreversible ran
    expect(hook.result.current.pending).toBeNull();
    // Duplicate undo is a no-op.
    act(() => {
      hook.result.current.undo();
    });
    expect(calls.restore.length).toBe(1);
    hook.unmount();
  });

  it('commits the irreversible part only after the window expires', async () => {
    vi.useFakeTimers();
    const items: Item[] = [{ id: 'x', name: 'photo.png' }];
    const { hook, calls } = setup(items);
    act(() => {
      hook.result.current.request('x');
    });
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(calls.commit).toEqual([{ id: 'x', name: 'photo.png' }]);
    expect(hook.result.current.pending).toBeNull();
    // A second expiry does nothing (no duplicate commit).
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(calls.commit.length).toBe(1);
    hook.unmount();
  });

  it('finalizes the previous pending window when a new removal starts', async () => {
    vi.useFakeTimers();
    const items: Item[] = [
      { id: 'a', name: 'one.pdf' },
      { id: 'b', name: 'two.pdf' },
    ];
    const { hook, calls } = setup(items);
    act(() => {
      hook.result.current.request('a');
    });
    act(() => {
      hook.result.current.request('b');
    });
    expect(calls.commit).toEqual([{ id: 'a', name: 'one.pdf' }]);
    expect(hook.result.current.pending?.item.name).toBe('two.pdf');
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(calls.commit.length).toBe(2);
    hook.unmount();
  });

  it('commits on unmount when a window is still open (no leaked timers)', async () => {
    vi.useFakeTimers();
    const items: Item[] = [{ id: 'a', name: 'one.pdf' }];
    const { hook, calls } = setup(items);
    act(() => {
      hook.result.current.request('a');
    });
    hook.unmount();
    expect(calls.commit).toEqual([{ id: 'a', name: 'one.pdf' }]);
  });

  it('dismiss commits immediately (user closed the notice)', async () => {
    vi.useFakeTimers();
    const items: Item[] = [{ id: 'a', name: 'one.pdf' }];
    const { hook, calls } = setup(items);
    act(() => {
      hook.result.current.request('a');
    });
    act(() => {
      hook.result.current.dismiss();
    });
    expect(calls.commit).toEqual([{ id: 'a', name: 'one.pdf' }]);
    expect(hook.result.current.pending).toBeNull();
    hook.unmount();
  });
});

describe('UndoNotice', () => {
  it('renders a polite live region with the file name and undo action', async () => {
    const { UndoNotice } = await import('@/components/interactions/animated-undo');
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    render(
      <UndoNotice name="thesis.pdf" secondsLeft={5} onUndo={onUndo} onDismiss={onDismiss} />,
    );
    const region = screen.getByRole('status');
    expect(region.textContent).toContain('thesis.pdf');
    expect(region.textContent).toContain('5s');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
