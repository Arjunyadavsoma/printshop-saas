/**
 * BE-003 fix — per-account brute-force lockout with progressive delay.
 *
 * Previously only the IP rate limit stood between a credential stuffer
 * and the password check — and stuffing across IPs (the exact scenario
 * the audit flags) was completely unimpeded: admin rows have
 * failedLoginCount/lockedUntil, but the shop + customer login paths had
 * nothing. This module adds the per-ACCOUNT counter both paths share:
 *
 *   - every failed login for an account increments a sliding-window
 *     counter (container cache — Upstash in production, so the counter is
 *     shared across serverless instances, defeating per-instance resets);
 *   - after `MAX_FAILURES` (10) inside the window the account LOCKS for
 *     `LOCK_SECONDS` (15 minutes) — further attempts fail closed with
 *     423 ACCOUNT_LOCKED (no oracle beyond what the attacker already has);
 *   - failures apply a PROGRESSIVE DELAY (up to 2s) before the response,
 *     so automated stuffing cannot run at request speed even under the
 *     lock threshold;
 *   - a successful login clears the counter;
 *   - the lock event is surfaced to the caller for audit logging.
 *
 * Interface: `withAccountLockout(cache, kind, identifier, fn)` — wraps the
 * credential check so failure/success bookkeeping cannot be forgotten by
 * a future route edit.
 */

import type { CacheAdapter } from '@platform/core/interfaces';

/** Failures inside the window before the account locks. */
export const MAX_FAILURES = 10;
/** Sliding window for the failure counter. */
export const WINDOW_SECONDS = 15 * 60;
/** How long a triggered lock lasts. */
export const LOCK_SECONDS = 15 * 60;
/** Cap for the progressive delay (ms). */
const MAX_DELAY_MS = 2000;

const key = (kind: string, id: string) => `lockout:${kind}:${id.toLowerCase()}`;
const lockKey = (kind: string, id: string) => `locked:${kind}:${id.toLowerCase()}`;

export interface LockoutOutcome<T> {
  result: T;
  /** True when THIS call was the one that tripped the lock (audit it). */
  lockTripped: boolean;
}

/**
 * Run `fn` (the credential verification) under the account-lockout
 * guard. `fn` must THROW on bad credentials (any error counts as a
 * failure) and return a value on success. Throws LOCKED (423) before
 * invoking `fn` while the lock is active.
 */
export async function withAccountLockout<T>(
  cache: CacheAdapter,
  kind: 'shop' | 'customer',
  identifier: string,
  fn: () => Promise<T>,
  opts: {
    /** Injectable clock — tests pass a no-op; production uses real time. */
    sleep?: (ms: number) => Promise<void>;
    /** Injectable now — tests can fake the lock window. */
    now?: () => number;
  } = {},
): Promise<LockoutOutcome<T>> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = opts.now ?? (() => Date.now());
  // Locked? Refuse before touching the credential path.
  const lockedUntil = await cache.get(lockKey(kind, identifier));
  if (lockedUntil) {
    const until = Number(lockedUntil) || 0;
    if (until > now()) {
      throw Object.assign(
        new Error('Too many failed sign-in attempts. This account is temporarily locked — try again later.'),
        { code: 'ACCOUNT_LOCKED', status: 423 },
      );
    }
    // Expired lock — clear it so the counter starts fresh.
    await cache.del(lockKey(kind, identifier)).catch(() => undefined);
    await cache.del(key(kind, identifier)).catch(() => undefined);
  }

  try {
    const result = await fn();
    // Success — clear the failure window.
    await cache.del(key(kind, identifier)).catch(() => undefined);
    return { result, lockTripped: false };
  } catch (cause) {
    // Failure — bump the counter, apply the progressive delay, and trip
    // the lock when the threshold is reached.
    let count = 1;
    try {
      const prior = await cache.get(key(kind, identifier));
      count = Number(prior ?? '0') + 1;
      // Window-relative TTL keeps the counter sliding.
      await cache.set(key(kind, identifier), String(count), WINDOW_SECONDS);
    } catch {
      /* counter is best-effort — the credential failure still surfaces */
    }
    // Progressive delay: up to MAX_DELAY_MS — slows stuffing below the
    // lock threshold without hurting a typo-ing human too much.
    const delay = Math.min(count * 100, MAX_DELAY_MS);
    if (delay > 0) await sleep(delay);
    let lockTripped = false;
    if (count >= MAX_FAILURES) {
      lockTripped = true;
      try {
        await cache.set(
          lockKey(kind, identifier),
          String(now() + LOCK_SECONDS * 1000),
          LOCK_SECONDS,
        );
      } catch { /* best-effort */ }
    }
    // Re-throw the ORIGINAL credential error — the route's error mapping
    // (401 Invalid email or password) must not change; the lock state is
    // a side-channel-free addition.
    const rethrown = cause instanceof Error ? cause : new Error(String(cause));
    throw Object.assign(rethrown, { __lockTripped: lockTripped });
  }
}
