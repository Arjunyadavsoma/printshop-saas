'use client';

/**
 * useOfflineQueue — the page-side half of the offline action queue wiring
 * (blueprint Phase 24 [SPEC], now completed).
 *
 * The module half (src/lib/customer/offline-queue.ts) stores safe,
 * idempotent customer actions (UTR submit / order cancel) in localStorage
 * when the device is offline. This hook is the missing consumer:
 *
 *   - replays the queue when connectivity returns (`online` event);
 *   - replays when the service worker forwards a Background Sync wake-up
 *     (`message` of type 'replay-offline-queue' — sent by the sw.js sync
 *     handler when the browser fires the registered sync tag);
 *   - exposes the pending-action count so pages can show an honest
 *     "N action(s) will send when you're back online" pill instead of
 *     pretending the action already happened.
 *
 * Idempotency: every replayed request carries X-Idempotency-Key; a double
 * replay (hook + SW both firing) coalesces into one pass (replayQueue's
 * in-flight promise) and the server treats the second as a no-op.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  getQueueLength,
  replayQueue,
  registerBackgroundSync,
  subscribe,
} from './offline-queue';

export interface OfflineQueueState {
  /** Number of safe actions still queued (0 = nothing pending). */
  pending: number;
  /** True while a replay pass is running. */
  replaying: boolean;
  /** Manually trigger a replay pass (also wired to `online` + SW wake-up). */
  replayNow: () => void;
  /** The device is currently offline (navigator.onLine mirror). */
  offline: boolean;
}

export function useOfflineQueue(): OfflineQueueState {
  const [pending, setPending] = useState(0);
  const [replaying, setReplaying] = useState(false);
  const [offline, setOffline] = useState(false);

  // Run one replay pass and refresh the pending count around it.
  const replayNow = useCallback(() => {
    setReplaying(true);
    void replayQueue()
      .catch(() => { /* replay failures keep the actions queued */ })
      .finally(() => {
        setPending(getQueueLength());
        setReplaying(false);
      });
  }, []);

  useEffect(() => {
    // Initial state read (SSR-safe: getQueueLength returns 0 server-side).
    setPending(getQueueLength());
    setOffline(typeof navigator !== 'undefined' && !navigator.onLine);

    // Queue changed (another tab enqueued/replayed via the storage event,
    // or an enqueue in this tab via the custom event).
    const unsubscribe = subscribe(() => setPending(getQueueLength()));

    // Replay triggers.
    const onOnline = () => {
      setOffline(false);
      replayNow();
    };
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    // The service worker's Background Sync wake-up (sw.js `sync` handler).
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string } | null;
      if (data?.type === 'replay-offline-queue') replayNow();
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    // If there is anything queued and we're already online (e.g. the user
    // re-opened the page after the network returned but before the SW
    // fired), replay on mount too.
    if (getQueueLength() > 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
      replayNow();
    } else if (getQueueLength() > 0) {
      // Offline with queued actions — make sure the Background Sync tag
      // is registered so the SW wakes us when connectivity returns.
      void registerBackgroundSync();
    }

    return () => {
      unsubscribe();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    };
  }, [replayNow]);

  return { pending, replaying, replayNow, offline };
}
