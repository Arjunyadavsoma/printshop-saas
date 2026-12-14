'use client';

/**
 * Feature 8: Realtime shopkeeper dashboard listener.
 *
 * Connects to the realtime mini-service (socket.io on :3003 via Caddy
 * `/?XTransformPort=3003`), authenticates with the shop-owner JWT, and
 * listens for shop-channel events published by order-flow.ts:
 *   - `order:new`   -> a new order was placed (refresh the order list)
 *   - `order:ready` -> an order was marked ready (refresh the order list)
 *   - `order.paid`  -> an order was paid (refresh)
 *   - `order.cancelled` -> an order was cancelled (refresh)
 *
 * The realtime mini-service verifies the JWT, extracts `shopId` from the
 * claims, and joins the socket to room `shop:<shopId>`. The client never
 * supplies a shop ID -- the server derives it from the token (tenant
 * isolation by design).
 *
 * Connection lifecycle:
 *   - On connect -> emit `auth` with the JWT.
 *   - On `auth-ok` -> authed=true.
 *   - On `auth-error` -> disconnect (expired/invalid token).
 *   - On disconnect -> authed=false, connected=false.
 *   - socket.io auto-reconnects (up to 10 attempts, 1.5s backoff).
 *   - On reconnect -> re-emit `auth` (the mini-service re-joins the room).
 *
 * Duplicate-event safety: socket.io may redeliver an event after a reconnect.
 * The caller's `onEvent` should trigger an idempotent server refetch (e.g.
 * `load()`) -- the server is the source of truth, so duplicates produce the
 * same state, not duplicate records.
 *
 * Fallback: if the relay is down, `connected` stays false and the caller
 * falls back to its normal polling/refresh behaviour. Realtime failure
 * never blocks order creation or status transitions (publish is best-effort).
 */

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

export interface ShopRealtimeState {
  /** True when the socket is open. */
  connected: boolean;
  /** True when the socket is open AND the JWT was accepted. */
  authed: boolean;
  /** The last event received (for debugging/status display). */
  lastEvent: { event: string; ts: number } | null;
}

/** Events published by order-flow.ts + lifecycle transitions. */
const SHOP_EVENTS = [
  'order:new',
  'order:ready',
  'order.paid',
  'order.cancelled',
] as const;

/**
 * Queue / device events published by queue-events.ts, the agent status
 * endpoint, and the companion command channel. Together with SHOP_EVENTS
 * these cover every mutation an operator can observe live on the print
 * queue board, the orders board, and the devices page.
 */
const QUEUE_AND_DEVICE_EVENTS = [
  'queue.updated',
  'task.claimed',
  'task.released',
  'task.priority.changed',
  'task.held',
  'task.status',
  'printer.status',
  'agent.status',
  'agent.heartbeat',
  'device.revoked',
  'device.kicked',
  'job.dispatch',
  'job.printing',
  'job.completed',
  'job.failed',
  'job.needs_review',
  // v1.4 — the queue-v2 spelling of needs_review; emitted alongside it by
  // the agent status endpoint so consumers can distinguish the vocabularies.
  'job.uncertain',
  'delivery.received',
] as const;

export type ShopRealtimeEvent = (typeof SHOP_EVENTS)[number] | (typeof QUEUE_AND_DEVICE_EVENTS)[number];

/**
 * @param token  The shop-owner JWT access token (null when logged out).
 * @param onEvent Called when a shop event arrives. Use it to trigger a
 *                server refetch (idempotent). Stored in a ref -- changing
 *                the callback does NOT re-create the socket.
 * @param events Optional subset of events to subscribe to. Defaults to
 *                the order lifecycle events + every queue/job/device
 *                event (the live print-queue board needs them all).
 *                Passing an explicit list filters delivery so a page that
 *                only cares about `order:*` is not re-rendered by printer
 *                heartbeats.
 */
export function useShopRealtime(
  token: string | null,
  onEvent: (event: ShopRealtimeEvent) => void,
  events?: readonly ShopRealtimeEvent[],
): ShopRealtimeState {
  const [state, setState] = useState<ShopRealtimeState>({
    connected: false,
    authed: false,
    lastEvent: null,
  });

  // Keep the callback in a ref so the socket effect doesn't re-run when
  // the parent re-renders with a new inline closure.
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  // Freeze the event subscription list into a stable key so a caller
  // passing a fresh array literal every render does not re-create the
  // socket (the effect depends on the JOINED key, not the array identity).
  const eventsKey = (events ?? [...SHOP_EVENTS, ...QUEUE_AND_DEVICE_EVENTS]).join(',');

  useEffect(() => {
    if (!token) {
      setState({ connected: false, authed: false, lastEvent: null });
      return;
    }

    const subscribed: readonly string[] = eventsKey ? eventsKey.split(',') : [...SHOP_EVENTS, ...QUEUE_AND_DEVICE_EVENTS];

    const socket: Socket = io('/?XTransformPort=3003', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 8000,
      timeout: 8000,
    });

    const handleConnect = () => {
      setState((s) => ({ ...s, connected: true }));
      // (Re)authenticate on every connect -- covers initial + reconnect.
      socket.emit('auth', { token });
    };
    const handleDisconnect = () => {
      setState((s) => ({ ...s, connected: false, authed: false }));
    };
    const handleAuthOk = () => {
      setState((s) => ({ ...s, authed: true }));
    };
    const handleAuthError = () => {
      // Expired/invalid token -- stop reconnecting.
      setState((s) => ({ ...s, authed: false }));
      socket.disconnect();
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('auth-ok', handleAuthOk);
    socket.on('auth-error', handleAuthError);

    for (const ev of subscribed) {
      socket.on(ev, () => {
        setState((s) => ({ ...s, lastEvent: { event: ev, ts: Date.now() } }));
        onEventRef.current(ev as ShopRealtimeEvent);
      });
    }

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [token, eventsKey]);

  return state;
}
