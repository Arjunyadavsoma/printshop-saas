import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import {
  DELIVERY_BACKOFF_LADDER_MS,
  MAX_DELIVERY_ATTEMPTS,
  MAX_IN_FLIGHT_PER_DEVICE,
  backoffForAttempt,
  ladderExhausted,
  nextClaimAtFor,
  ladderExhaustionReason,
} from '@/lib/queue/delivery-ladder';

/**
 * Unified-device-control ADR-11 — delivery-attempt backoff ladder +
 * per-device in-flight cap. Unit tests for the ladder math (the claim-path
 * integration behavior is covered by delivery-ladder-integration below via
 * the claim service).
 */
describe('ADR-11.1 — delivery backoff ladder math', () => {
  it('exposes a capped, monotonically non-decreasing ladder', () => {
    expect(DELIVERY_BACKOFF_LADDER_MS.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < DELIVERY_BACKOFF_LADDER_MS.length; i++) {
      expect(DELIVERY_BACKOFF_LADDER_MS[i]).toBeGreaterThanOrEqual(DELIVERY_BACKOFF_LADDER_MS[i - 1]);
    }
  });

  it('backoffForAttempt: 0/undefined attempts → no delay', () => {
    expect(backoffForAttempt(0)).toBe(0);
  });

  it('backoffForAttempt: first delivery → 30s (NATS AckWait analog)', () => {
    expect(backoffForAttempt(1)).toBe(30_000);
  });

  it('backoffForAttempt: 2m then 5m then 15m', () => {
    expect(backoffForAttempt(2)).toBe(120_000);
    expect(backoffForAttempt(3)).toBe(300_000);
    expect(backoffForAttempt(4)).toBe(900_000);
  });

  it('backoffForAttempt: caps at the ladder top beyond the last rung', () => {
    const top = DELIVERY_BACKOFF_LADDER_MS[DELIVERY_BACKOFF_LADDER_MS.length - 1];
    expect(backoffForAttempt(99)).toBe(top);
  });

  it('ladderExhausted: false until MAX_DELIVERY_ATTEMPTS, true from it on', () => {
    for (let a = 0; a < MAX_DELIVERY_ATTEMPTS; a++) {
      expect(ladderExhausted(a)).toBe(false);
    }
    expect(ladderExhausted(MAX_DELIVERY_ATTEMPTS)).toBe(true);
    expect(ladderExhausted(MAX_DELIVERY_ATTEMPTS + 3)).toBe(true);
  });

  it('nextClaimAtFor: null when no delay, future Date otherwise', () => {
    expect(nextClaimAtFor(0)).toBeNull();
    const before = Date.now();
    const at = nextClaimAtFor(1, before)!;
    expect(at.getTime()).toBe(before + 30_000);
  });

  it('ladderExhaustionReason: machine-readable, mentions operator resolution', () => {
    const r = ladderExhaustionReason(5);
    expect(r).toContain('exhausted');
    expect(r).toContain('5');
    expect(r).toContain('operator');
  });
});

describe('ADR-11.2 — per-device in-flight cap constant', () => {
  it('is a small positive bound (MaxAckPending analog)', () => {
    expect(MAX_IN_FLIGHT_PER_DEVICE).toBeGreaterThanOrEqual(1);
    expect(MAX_IN_FLIGHT_PER_DEVICE).toBeLessThanOrEqual(20);
  });
});
