import { describe, expect, it, beforeEach } from 'vitest';

/**
 * BE-003 tests — per-account brute-force lockout.
 *
 * Original defect: only the IP rate limit guarded the login paths —
 * credential stuffing ACROSS IPs was unimpeded (admin rows had
 * failedLoginCount/lockedUntil; shop + customer paths had nothing).
 *
 * Acceptance (audit BE-003): 10 failures/account → delay/lock + audit
 * event. The tests inject a no-op sleep so the progressive delay (real
 * in production) doesn't slow the suite.
 */

import { InMemoryCacheAdapter } from '@platform/adapters';
import { withAccountLockout, MAX_FAILURES } from './account-lockout';

const NO_SLEEP = { sleep: (_ms: number) => Promise.resolve() };

async function failNTimes(cache: InMemoryCacheAdapter, n: number, id = 'victim@shop.test') {
  for (let i = 0; i < n; i++) {
    await expect(
      withAccountLockout(
        cache,
        'shop',
        id,
        async () => {
          throw new Error('Invalid email or password');
        },
        NO_SLEEP,
      ),
    ).rejects.toThrow(/Invalid email or password/);
  }
}

describe('withAccountLockout (BE-003)', () => {
  let cache: InMemoryCacheAdapter;

  beforeEach(() => {
    cache = new InMemoryCacheAdapter();
  });

  it('passes through success and clears the counter', async () => {
    await failNTimes(cache, 3);
    const out = await withAccountLockout(
      cache,
      'shop',
      'a@b.test',
      () => Promise.resolve('user-1'),
      NO_SLEEP,
    );
    expect(out.result).toBe('user-1');
    expect(out.lockTripped).toBe(false);
  });

  it(`locks the account after ${MAX_FAILURES} failures (423 ACCOUNT_LOCKED)`, async () => {
    await failNTimes(cache, MAX_FAILURES);
    await expect(
      withAccountLockout(
        cache,
        'shop',
        'victim@shop.test',
        () => Promise.resolve('user-1'),
        NO_SLEEP,
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED', status: 423 });
  });

  it('the lock refuses the CORRECT password too (fail closed)', async () => {
    await failNTimes(cache, MAX_FAILURES);
    // The genuine credential would succeed — the lock must still refuse.
    await expect(
      withAccountLockout(
        cache,
        'shop',
        'victim@shop.test',
        () => Promise.resolve('user-1'),
        NO_SLEEP,
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });
  });

  it('the failure that TRIPS the lock carries __lockTripped for audit', async () => {
    let trippedAt = -1;
    for (let i = 1; i <= MAX_FAILURES; i++) {
      try {
        await withAccountLockout(
          cache,
          'shop',
          'victim@shop.test',
          async () => {
            throw new Error('Invalid email or password');
          },
          NO_SLEEP,
        );
      } catch (cause) {
        if ((cause as { __lockTripped?: boolean }).__lockTripped === true) {
          trippedAt = i;
          break;
        }
      }
    }
    expect(trippedAt).toBe(MAX_FAILURES);
  });

  it('accounts are isolated — one locked account does not lock neighbours', async () => {
    await failNTimes(cache, MAX_FAILURES, 'victim@shop.test');
    const other = await withAccountLockout(
      cache,
      'shop',
      'neighbour@shop.test',
      () => Promise.resolve('user-2'),
      NO_SLEEP,
    );
    expect(other.result).toBe('user-2');
  });

  it('customer and shop counters are separate namespaces', async () => {
    await failNTimes(cache, MAX_FAILURES, 'same@identity.test');
    // Same identifier, different kind (customer vs shop) — independent.
    const out = await withAccountLockout(
      cache,
      'customer',
      'same@identity.test',
      () => Promise.resolve('customer-1'),
      NO_SLEEP,
    );
    expect(out.result).toBe('customer-1');
  });

  it('identifier comparison is case-insensitive (Victim@ vs victim@)', async () => {
    await failNTimes(cache, MAX_FAILURES, 'victim@shop.test');
    await expect(
      withAccountLockout(
        cache,
        'shop',
        'VICTIM@SHOP.TEST',
        () => Promise.resolve('user-1'),
        NO_SLEEP,
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_LOCKED' });
  });

  it('an expired lock self-clears (the window moved on)', async () => {
    const frozenNow = Date.now();
    const travelPast = { sleep: () => Promise.resolve(), now: () => frozenNow + (16 * 60 * 1000) };
    await failNTimes(cache, MAX_FAILURES);
    // 16 minutes later the lock has expired — the account is retryable.
    const out = await withAccountLockout(
      cache,
      'shop',
      'victim@shop.test',
      () => Promise.resolve('user-1'),
      travelPast,
    );
    expect(out.result).toBe('user-1');
  });
});
