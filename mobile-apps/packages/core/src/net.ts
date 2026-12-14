/**
 * Printelyx offline detection — a tiny reachability state machine with NO
 * new native dependency.
 *
 * Why not NetInfo: the api client already sees every request both apps make,
 * so it is a sufficient sensor. Each transport-level failure (fetch rejected
 * / aborted — no HTTP response at all, see api-client.ts) is an offline
 * tick; any HTTP status back (2xx/4xx/5xx) is an online tick. A rolling
 * counter of consecutive failures decides the state:
 *
 *   - 3 consecutive transport failures → offline (one dropped request on a
 *     flaky mobile link must not flash the banner)
 *   - any successful round-trip → online immediately
 *
 * `lastOnlineAt` is the timestamp of the last successful round-trip — the
 * OfflineBanner renders it as "Last updated HH:MM" so the user knows how
 * stale the data on screen is.
 */

import { useSyncExternalStore } from 'react';
import { onApiReachability } from './api-client';

/** Consecutive transport failures before the banner appears. */
const OFFLINE_THRESHOLD = 3;

let consecutiveFailures = 0;
let offline = false;
let lastOnlineAt = new Date().toISOString();
const offlineListeners = new Set<() => void>();

function tick(fail: boolean): void {
  if (fail) {
    consecutiveFailures += 1;
  } else {
    consecutiveFailures = 0;
    lastOnlineAt = new Date().toISOString();
  }
  const next = consecutiveFailures >= OFFLINE_THRESHOLD;
  if (next !== offline) {
    // Only state TRANSITIONS notify — ticks that don't move the boolean
    // would re-render every banner on every request.
    offline = next;
    for (const listener of offlineListeners) listener();
  }
}

// Wire the api client's reachability feed once at module load. api-client.ts
// owns the registry; this is its only consumer.
onApiReachability(tick);

function subscribe(listener: () => void): () => void {
  offlineListeners.add(listener);
  return () => {
    offlineListeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return offline;
}

export interface OfflineState {
  offline: boolean;
  /** ISO timestamp of the last successful API round-trip. */
  lastOnlineAt: string;
}

/** Offline state (both apps' roots) — subscribes to reachability transitions. */
export function useOffline(): OfflineState {
  const isOffline = useSyncExternalStore(subscribe, getSnapshot, () => false);
  return { offline: isOffline, lastOnlineAt };
}
