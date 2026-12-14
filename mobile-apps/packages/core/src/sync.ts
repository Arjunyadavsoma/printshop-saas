/**
 * Shopkeeper snapshot sync (Phase 5) — keeps the owner's dashboard/queue
 * screens fresh without blind full-polling.
 *
 * The canonical change feed is the backend's transactional outbox:
 * GET /api/v1/companion/shop-snapshot?cursor=R — a strictly monotonic
 * integer rev per shop (see src/lib/sync/outbox.ts in the main repo). Its
 * response is either a DELTA ({ delta:true, changes:[…], cursor, hasMore })
 * or a FULL snapshot ({ full:true, orders, cursor }) when the cursor is
 * missing, stale beyond the retention window, or invalid.
 *
 * IMPORTANT — auth reality: that endpoint is DEVICE-token authed
 * (withDeviceAuth — it exists for paired Windows companions). The mobile
 * shopkeeper app holds an OWNER user JWT, which the endpoint rejects with
 * 401 DEVICE_TOKEN_INVALID. Two consequences:
 *
 *   1. pullShopSnapshot sends noAuth: true — an Authorization header the
 *      endpoint will reject anyway, and a 401 that must NEVER enter the
 *      api client's refresh-replay path (a device-auth 401 surviving a
 *      refresh would CLEAR the owner's session and log them out).
 *   2. When the outbox route is unavailable to this app, useShopSync falls
 *      back for the rest of the session to an owner-authed change probe:
 *      GET /shops/me/orders/counts (two cheap COUNT queries — the same
 *      endpoint the web portal uses for live badges). Its
 *      awaitingPayment/pendingAction pair is a change fingerprint; when it
 *      moves, screens refetch. The next app session retries the outbox
 *      route first (so the app self-upgrades to real cursor sync the day
 *      the backend admits owner JWTs or the app gains device credentials).
 *
 * Transport failures (offline — see net.ts) never change mode: the next
 * interval retries.
 */

import { useEffect, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, ApiError } from './api-client';

const KEY_CURSOR = 'printelyx.shopsync.cursor';
const KEY_FINGERPRINT = 'printelyx.shopsync.fingerprint';

/** One outbox event as served by the delta response (JSON-safe: at is ISO). */
export interface ShopSyncEvent {
  rev: number;
  kind: string;
  entityId: string;
  payload: Record<string, unknown> | null;
  at: string;
}

/** Result of pulling the shop snapshot. */
export interface ShopSnapshotPull {
  /** Delta events since the cursor, oldest first (empty in full mode). */
  events: ShopSyncEvent[];
  /** The cursor to persist and send next time (the shop's current rev). */
  cursor: number;
  /** Delta batch limit hit — pull again immediately. */
  hasMore: boolean;
  /** Full snapshot — the caller's cached state is stale, refetch wholesale. */
  full: boolean;
}

/** The /companion/shop-snapshot wire shape (fields the client consumes). */
interface SnapshotWire {
  delta?: boolean;
  full?: boolean;
  cursor?: number;
  hasMore?: boolean;
  changes?: ShopSyncEvent[];
}

/**
 * Pull the shop snapshot since a cursor. `cursor: null` → full snapshot
 * (the client boots with no stored cursor and adopts the returned one).
 * Throws ApiError on failure — see the file header for the auth semantics.
 */
export async function pullShopSnapshot(cursor: number | null): Promise<ShopSnapshotPull> {
  const wire = await api.get<SnapshotWire>('/companion/shop-snapshot', {
    query: cursor !== null ? { cursor } : undefined,
    // noAuth is load-bearing — see the file header (owner JWT would 401 and
    // the api client's 401 path would clear the session).
    noAuth: true,
  });
  if (wire.delta) {
    return {
      events: wire.changes ?? [],
      cursor: wire.cursor ?? 0,
      hasMore: wire.hasMore ?? false,
      full: false,
    };
  }
  // No cursor / delta-unsafe / future cursor → the server answered with the
  // full snapshot: everything cached locally is stale.
  return { events: [], cursor: wire.cursor ?? 0, hasMore: false, full: true };
}

/** The /shops/me/orders/counts wire shape (probe fallback). */
interface OrderCountsWire {
  awaitingPayment: number;
  pendingAction: number;
}

/**
 * Poll for shop changes and call `onChange` whenever something moved, so
 * the calling screen refetches (e.g. the dashboard refresh()).
 *
 * intervalMs: default 15s — faster than the dashboard's own 30s polling,
 * but the tick is a cursor probe / two COUNT queries, not a data transfer.
 *
 * `onChange` is absorbed through a latest-ref on purpose: callers pass
 * inline closures (the effect must NOT restart on every caller re-render,
 * or each screen update would reset the sync loop).
 */
export function useShopSync(onChange: () => void, intervalMs = 15_000): void {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Deps are [intervalMs] only — the ref above carries the latest onChange.
  useEffect(() => {
    let cancelled = false;
    // Session-local mode: start on the outbox route, drop to the probe for
    // the rest of the session if the outbox route rejects this credential.
    let outboxAvailable = true;
    let cursor: number | null = null;
    let fingerprint: string | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const readState = async (): Promise<void> => {
      try {
        const raw = await AsyncStorage.getItem(KEY_CURSOR);
        if (raw !== null && Number.isFinite(Number(raw))) cursor = Number(raw);
        fingerprint = await AsyncStorage.getItem(KEY_FINGERPRINT);
      } catch {
        // Storage read failure — defaults above (full baseline pull).
      }
    };

    const persist = (key: string, value: string): void => {
      // Fire-and-forget: a failed write only costs a full snapshot later.
      void AsyncStorage.setItem(key, value).catch(() => undefined);
    };

    const tickOutbox = async (): Promise<boolean> => {
      // Returns true to STAY on the outbox route (or true after handling a
      // delta), false when the route rejected the app's credential.
      const firstPull = cursor === null;
      try {
        const snap = await pullShopSnapshot(cursor);
        if (cancelled) return true;
        cursor = snap.cursor;
        persist(KEY_CURSOR, String(snap.cursor));
        if (snap.full || snap.events.length > 0) {
          // First-ever pull is the BASELINE (the screen just mounted with
          // fresh data) — otherwise a full snapshot or non-empty delta means
          // local state is stale and the screen must refetch.
          if (!firstPull) onChangeRef.current();
        }
        if (snap.hasMore) {
          // Batch limit hit — drain immediately so the loop never lags more
          // than one interval behind the outbox.
          return await tickOutbox();
        }
        return true;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          return false; // device-token gate — see the file header
        }
        return true; // offline / 5xx — retry on the next interval
      }
    };

    const tickProbe = async (): Promise<void> => {
      try {
        const counts = await api.get<OrderCountsWire>('/shops/me/orders/counts');
        if (cancelled) return;
        const next = `${counts.awaitingPayment}:${counts.pendingAction}`;
        if (fingerprint === null) {
          fingerprint = next; // baseline — nothing to compare against yet
        } else if (next !== fingerprint) {
          fingerprint = next;
          onChangeRef.current();
        }
        persist(KEY_FINGERPRINT, fingerprint);
      } catch {
        // Offline / transient — the fingerprint simply stays; next tick.
      }
    };

    const tick = async (): Promise<void> => {
      if (outboxAvailable) {
        outboxAvailable = await tickOutbox();
        if (cancelled) return;
      }
      if (!outboxAvailable) await tickProbe();
    };

    const start = async (): Promise<void> => {
      await readState();
      if (cancelled) return;
      await tick();
      if (cancelled) return;
      timer = setInterval(() => {
        void tick();
      }, intervalMs);
    };
    void start();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intervalMs]);
}
