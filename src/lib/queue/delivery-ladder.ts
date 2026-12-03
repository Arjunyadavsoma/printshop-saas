/**
 * Delivery-attempt backoff ladder — Unified-device-control ADR-11.1.
 *
 * NATS semantics mapped onto the PostgreSQL lease queue: every claim is a
 * "delivery"; a released (un-acked) delivery paces the next claim with a
 * capped backoff ladder instead of an immediate re-offer (the flat retry
 * this replaces). When the ladder is exhausted the job parks as TERMINAL
 * 'failed' with a machine-readable reason — CUPS discipline (cap →
 * terminal-with-reason), never an infinite retry loop.
 *
 * INVARIANT (program brief §11 / ADR-11.3, inviolable): the ladder only
 * paces the claim → release → re-claim cycle of CLEAN deliveries. It never
 * touches 'uncertain' / 'needs_review' outcomes — those always require
 * operator resolution and are never auto-retried or auto-parked.
 */

/**
 * Backoff per completed delivery attempt, indexed by the attempt number
 * (1-based) that just finished. NATS-shaped: short first redelivery,
 * doubling-ish growth, hard cap.
 *   attempt 1 → 30s, 2 → 2m, 3 → 5m, 4 → 15m, 5 → exhausted.
 */
export const DELIVERY_BACKOFF_LADDER_MS: readonly number[] = [
  30_000,    // after delivery #1
  120_000,   // after delivery #2  (2m)
  300_000,   // after delivery #3  (5m)
  900_000,   // after delivery #4  (15m)
] as const;

/** Maximum delivery attempts before the job parks as terminal 'failed'. */
export const MAX_DELIVERY_ATTEMPTS =
  DELIVERY_BACKOFF_LADDER_MS.length + 1; // 5 deliveries, then terminal

/**
 * Per-device in-flight cap — ADR-11.2 (MaxAckPending analog). A device may
 * hold at most this many active claims (status dispatched|printing) before
 * the server stops offering/allowing more. The dispatcher gate approximated
 * this with its shop-wide limit; this makes the per-device bound explicit
 * and enforced on every claim path (mobile claim + PC status-claim + the
 * pending-offer slice).
 */
export const MAX_IN_FLIGHT_PER_DEVICE = 5;

/** Backoff delay before the next claim of a job with `attempts` completed deliveries. */
export function backoffForAttempt(attempts: number): number {
  if (attempts <= 0) return 0;
  const idx = Math.min(attempts, DELIVERY_BACKOFF_LADDER_MS.length) - 1;
  return DELIVERY_BACKOFF_LADDER_MS[idx];
}

/** True when a job that has just completed delivery #`attempts` must park as terminal. */
export function ladderExhausted(attempts: number): boolean {
  return attempts >= MAX_DELIVERY_ATTEMPTS;
}

/** Timestamp before which a job with `attempts` deliveries must not be re-claimed. */
export function nextClaimAtFor(attempts: number, now = Date.now()): Date | null {
  const delay = backoffForAttempt(attempts);
  if (delay <= 0) return null;
  return new Date(now + delay);
}

/** Stable, machine-readable reason recorded when the ladder parks a job. */
export function ladderExhaustionReason(attempts: number): string {
  return `Delivery retry ladder exhausted (${attempts} deliveries) — operator resolution required`;
}
