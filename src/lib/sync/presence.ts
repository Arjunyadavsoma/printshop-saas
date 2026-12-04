/**
 * Canonical device-presence model (Phase B.1).
 *
 * Previously the freshness thresholds existed in THREE places with drift:
 *   - src/app/api/v1/agents/me/route.ts        fresh < 45s, stale < 5min, 'offline'
 *   - src/lib/services/delivery-coordinator.ts fresh ≤ 90s, stale ≤ 300s, 'dead'
 *   - the cleanup cron's stale sweep            90s cutoff
 *
 * The delivery-coordinator values are the canonical ones (documented as
 * 3× the 30s heartbeat cadence, Syncthing's margin — see
 * DEVICE_SYNC_ARCHITECTURE.md). This module is now the single source of
 * truth; every consumer imports from here so the labels a device sees on
 * agents/me, the dashboard's dispatch gate, and the console presence list
 * can never disagree.
 *
 * Thresholds are SERVER-clock based (never the device clock — a device
 * with a skewed clock must never be able to claim freshness it doesn't
 * have; the age is computed from lastSeenAt, which the server wrote).
 */

/** A heartbeat within this window makes a device dispatch-eligible. */
export const FRESH_THRESHOLD_SECONDS = 90; // 3× the 30s heartbeat cadence

/** Beyond fresh but within this window the device is VISIBLE but not
 *  dispatch-eligible (it may be reconnecting — room before declaring
 *  it dead, Syncthing's graded-staleness model). */
export const STALE_THRESHOLD_SECONDS = 300; // 5 min — stale but visible

/** The sweep cutoff used by the cleanup cron to flip `isOnline` off. */
export const OFFLINE_SWEEP_SECONDS = STALE_THRESHOLD_SECONDS;

/** Canonical tier names. Wire consumers that predate this module used
 *  'offline' where the dispatcher says 'dead' — map at the edge, never
 *  rename on the wire. */
export type PresenceTier = 'fresh' | 'stale' | 'dead';

export function presenceTier(lastSeenAt: Date | null, now: number = Date.now()): PresenceTier {
  if (!lastSeenAt) return 'dead';
  const ageSeconds = (now - lastSeenAt.getTime()) / 1000;
  if (ageSeconds <= FRESH_THRESHOLD_SECONDS) return 'fresh';
  if (ageSeconds <= STALE_THRESHOLD_SECONDS) return 'stale';
  return 'dead';
}

/** Legacy wire label ('offline' instead of 'dead') for agents/me. */
export function presenceTierWire(lastSeenAt: Date | null, now: number = Date.now()): 'fresh' | 'stale' | 'offline' {
  const tier = presenceTier(lastSeenAt, now);
  return tier === 'dead' ? 'offline' : tier;
}

/**
 * Additive heartbeat connection states (Phase B.1). Devices report the
 * state of their CLOUD connection and their local UPDATE pipeline so the
 * dashboard can distinguish "device reachable, sync stuck" from "device
 * offline". Both are best-effort strings from a fixed vocabulary; unknown
 * values must be displayed verbatim (forward compatibility — the client
 * vocabulary can grow without a server change).
 */
export const CONNECTION_STATES = ['connected', 'degraded', 'disconnected', 'reconnecting'] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

export const UPDATE_STATES = ['idle', 'syncing', 'error', 'paused'] as const;
export type UpdateState = (typeof UPDATE_STATES)[number];

export function isConnectionState(v: string): v is ConnectionState {
  return (CONNECTION_STATES as readonly string[]).includes(v);
}

export function isUpdateState(v: string): v is UpdateState {
  return (UPDATE_STATES as readonly string[]).includes(v);
}
