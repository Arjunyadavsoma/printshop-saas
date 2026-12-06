/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useTrackPoll, type FetchResult, type UseTrackPollResult } from './use-track-poll';

/**
 * useTrackPoll — tests for the polling-based live-update design on
 * /o/[token].
 *
 * Polling IS the live-update mechanism (the dead Socket.IO attempt was
 * removed 2026-12-06: no relay exists in production and no server code
 * publishes order events). These tests pin the behaviour the tracking
 * page depends on:
 *
 *  - Every token shape the app issues flows through polling without
 *    throwing — the PR #27 regression (constructor threw for 6-char short
 *    tokens like KJDNYN and killed the whole page) now lives here, at the
 *    layer that actually runs on the page. 61 of 117 live orders have
 *    6-char tokens, so a short token must fetch exactly like a long one.
 *  - Visibility-aware pause (no requests while the tab is hidden, instant
 *    tick on return), exponential backoff after 5 min of no status change,
 *    stop on terminal status / 404, and `lastUpdatedAt` freshness.
 */

type Payload = { order?: { status?: string } };

const okResult = (status: string): FetchResult<Payload> => ({
  ok: true,
  status: 200,
  data: { order: { status } },
});

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    value: state,
    configurable: true,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  // Undo any visibility override from the hidden-tab test.
  delete (document as unknown as Record<string, unknown>).visibilityState;
  vi.restoreAllMocks();
});

describe('useTrackPoll — immediate fetch + freshness', () => {
  it('fetches immediately on mount and reports lastUpdatedAt', async () => {
    const fetcher = vi.fn(async (): Promise<FetchResult<Payload>> => okResult('queued'));
    const { result } = renderHook(() => useTrackPoll(fetcher, []));

    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {});
    expect(result.current.phase).toBe('ready');
    expect(result.current.data?.order?.status).toBe('queued');
    expect(typeof result.current.lastUpdatedAt).toBe('number');
    expect(result.current.lastUpdatedAt).toBeGreaterThan(0);
  });

  it('advances lastUpdatedAt on each successful tick', async () => {
    const fetcher = vi.fn(async (): Promise<FetchResult<Payload>> => okResult('queued'));
    const { result } = renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {});
    const first = result.current.lastUpdatedAt;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.lastUpdatedAt).toBe((first ?? 0) + 5_000);
  });
});

describe('useTrackPoll — short-token orders (PR #27 regression)', () => {
  // Every shape the app actually issues must flow through the tracking
  // fetch without throwing — the old realtime client threw for the short
  // shapes and killed the /o/[token] page into the error boundary.
  const tokens = [
    'KJDNYN', // 6-char short token
    'ASDKQF', // 6-char short token (paid order)
    '0123AB', // 6-char UUID-fallback token
    'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4', // 32-char legacy hex
    'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2', // 64-char walk-in hex
  ];

  it.each(tokens)('polls /api/v1/o/%s without throwing', async (token) => {
    const fetchedUrls: string[] = [];
    const fetcher = async (): Promise<FetchResult<Payload>> => {
      // Mirror the tracking page's fetcher: the token goes into the URL verbatim.
      fetchedUrls.push(`/api/v1/o/${token}`);
      return okResult('queued');
    };
    let resultRef: { current: UseTrackPollResult<Payload> } | null = null;
    expect(() => {
      const rendered = renderHook(() => useTrackPoll(fetcher, [token]));
      resultRef = rendered.result;
    }).not.toThrow();
    await act(async () => {});
    expect(resultRef!.current.phase).toBe('ready');
    expect(resultRef!.current.data?.order?.status).toBe('queued');
    expect(fetchedUrls).toEqual([`/api/v1/o/${token}`]);
  });
});

describe('useTrackPoll — visibility-aware pause', () => {
  it('does not fire while the tab is hidden, and ticks immediately on return', async () => {
    const fetcher = vi.fn(async (): Promise<FetchResult<Payload>> => okResult('queued'));
    renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {});
    expect(fetcher).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    setVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('useTrackPoll — backoff + stop', () => {
  it('steps the cadence from 5s to 10s after 5 min of no status change', async () => {
    const times: number[] = [];
    const fetcher = async (): Promise<FetchResult<Payload>> => {
      times.push(Date.now());
      return okResult('queued');
    };
    renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(310_000);
    });

    // Fresh window: 5s gaps up to the 5-min mark; after it, 10s gaps.
    const afterStable = times.filter((t) => t - times[0] >= 300_000);
    expect(afterStable.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < afterStable.length; i++) {
      expect(afterStable[i] - afterStable[i - 1]).toBe(10_000);
    }
  });

  it('stops polling entirely for a terminal status', async () => {
    const fetcher = vi.fn(async (): Promise<FetchResult<Payload>> => okResult('collected'));
    renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {});
    expect(fetcher).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops polling on 404 and surfaces notFound', async () => {
    const fetcher = vi.fn(
      async (): Promise<FetchResult<Payload>> => ({
        ok: false,
        status: 404,
        message: 'Order not found',
      }),
    );
    const { result } = renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {});
    expect(result.current.phase).toBe('error');
    expect(result.current.notFound).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps last-good data when a later tick fails', async () => {
    let calls = 0;
    const fetcher = async (): Promise<FetchResult<Payload>> => {
      calls += 1;
      if (calls === 1) return okResult('printing');
      throw new Error('Network error');
    };
    const { result } = renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {});
    expect(result.current.phase).toBe('ready');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current.phase).toBe('ready');
    expect(result.current.data?.order?.status).toBe('printing');
  });

  it('refresh() refetches immediately and resets the cadence', async () => {
    const fetcher = vi.fn(async (): Promise<FetchResult<Payload>> => okResult('queued'));
    const { result } = renderHook(() => useTrackPoll(fetcher, []));
    await act(async () => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(310_000);
    });
    const callsBefore = fetcher.mock.calls.length;

    await act(async () => {
      result.current.refresh();
    });
    expect(fetcher.mock.calls.length).toBe(callsBefore + 1);

    // Cadence is fresh again: the next tick comes after 5s, not 10s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(fetcher.mock.calls.length).toBe(callsBefore + 2);
  });
});
