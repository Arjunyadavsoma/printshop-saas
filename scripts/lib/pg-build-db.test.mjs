/**
 * Tests for scripts/lib/pg-build-db.mjs — the build-time connection
 * hardening (2026-12-06, dpl_8ASD EMAXCONNSESSION).
 *
 * Pure-logic tests only: no real database is touched. The retry loop is
 * exercised with a fake pg.Client factory and an injected (instant) sleep.
 *
 * Run: bun x vitest run scripts/lib/pg-build-db.test.mjs
 * (the default vitest config only includes packages/** and src/**, so
 * this file is run by explicit path — see the note in the run command.)
 */
import { describe, expect, it, vi } from 'vitest';
import {
  backoffDelayMs,
  connectWithRetry,
  isTransientConnectionError,
  resolveBuildConnectionString,
  withConnectionLimit,
} from './pg-build-db.mjs';

const transientError = (message, code) => {
  const err = new Error(message);
  if (code) err.code = code;
  return err;
};

describe('isTransientConnectionError', () => {
  it.each([
    ['EMAXCONNSESSION from the pooler', transientError('MaxClientsInSessionMode: max clients reached'), true],
    ['Postgres 53300 too_many_connections', transientError('too many connections for role', '53300'), true],
    ['remaining connection slots are reserved', transientError('remaining connection slots are reserved for non-replication superuser connections'), true],
    ['too many clients', transientError('sorry, too many clients already'), true],
    ['ECONNRESET', transientError('read ECONNRESET', 'ECONNRESET'), true],
    ['ECONNREFUSED', transientError('connect ECONNREFUSED 127.0.0.1:6543', 'ECONNREFUSED'), true],
    ['ETIMEDOUT', transientError('connect ETIMEDOUT', 'ETIMEDOUT'), true],
    ['EPIPE', transientError('write EPIPE', 'EPIPE'), true],
    ['57P03 cannot_connect_now', transientError('the database system is starting up', '57P03'), true],
    ['connection terminated', transientError('Connection terminated unexpectedly'), true],
  ])('%s → transient', (_name, err, expected) => {
    expect(isTransientConnectionError(err)).toBe(expected);
  });

  it.each([
    ['TLS self-signed certificate (NOT transient — must fail fast)', transientError('self signed certificate in certificate chain'), false],
    ['auth failure (NOT transient)', transientError('password authentication failed for user "postgres"', '28P01'), false],
    ['missing relation (NOT transient)', transientError('relation "User" does not exist', '42P01'), false],
    ['datasource validation (NOT transient)', transientError('Error validating datasource: the URL must start with the protocol'), false],
    ['null / undefined', null, false],
    ['plain string error', 'boom', false],
  ])('%s → not transient', (_name, err, expected) => {
    expect(isTransientConnectionError(err)).toBe(expected);
  });
});

describe('backoffDelayMs', () => {
  const noJitter = { random: () => 0 };

  it('doubles each attempt from the base', () => {
    expect(backoffDelayMs(0, { baseMs: 1000, maxMs: 8000, ...noJitter })).toBe(1000);
    expect(backoffDelayMs(1, { baseMs: 1000, maxMs: 8000, ...noJitter })).toBe(2000);
    expect(backoffDelayMs(2, { baseMs: 1000, maxMs: 8000, ...noJitter })).toBe(4000);
  });

  it('caps at maxMs', () => {
    expect(backoffDelayMs(3, { baseMs: 1000, maxMs: 8000, ...noJitter })).toBe(8000);
    expect(backoffDelayMs(9, { baseMs: 1000, maxMs: 8000, ...noJitter })).toBe(8000);
  });

  it('adds jitter on top of the backoff', () => {
    // random() = 0.5, jitterMs = 500 → +250ms.
    expect(backoffDelayMs(1, { baseMs: 1000, maxMs: 8000, jitterMs: 500, random: () => 0.5 })).toBe(2250);
  });
});

describe('resolveBuildConnectionString', () => {
  const pooled = 'postgresql://postgres:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';
  const direct = 'postgresql://postgres:pw@db.duyharicyurufmsjyhgs.supabase.co:5432/postgres';

  it('prefers DIRECT_DATABASE_URL when set', () => {
    expect(resolveBuildConnectionString({ DIRECT_DATABASE_URL: direct, DATABASE_URL: pooled })).toEqual({
      connectionString: direct,
      source: 'DIRECT_DATABASE_URL',
    });
  });

  it('falls back to DATABASE_URL when no direct URL is set', () => {
    expect(resolveBuildConnectionString({ DATABASE_URL: pooled })).toEqual({
      connectionString: pooled,
      source: 'DATABASE_URL',
    });
  });

  it('returns no connection string when neither is set', () => {
    expect(resolveBuildConnectionString({})).toEqual({ connectionString: undefined, source: null });
  });
});

describe('withConnectionLimit', () => {
  const base = 'postgresql://postgres:pw@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';

  it('appends ?connection_limit when the URL has no query string', () => {
    expect(withConnectionLimit(base, 2)).toBe(`${base}?connection_limit=2`);
  });

  it('appends &connection_limit when the URL already has params', () => {
    expect(withConnectionLimit(`${base}?sslmode=require`, 2)).toBe(`${base}?sslmode=require&connection_limit=2`);
  });

  it('replaces an existing connection_limit instead of duplicating it', () => {
    expect(withConnectionLimit(`${base}?connection_limit=9&sslmode=require`, 2)).toBe(
      `${base}?connection_limit=2&sslmode=require`,
    );
  });

  it('preserves the rest of the URL untouched', () => {
    const url = `${base}?pgbouncer=true&sslmode=no-verify`;
    expect(withConnectionLimit(url, 1)).toBe(`${url}&connection_limit=1`);
  });

  it('passes an empty URL through', () => {
    expect(withConnectionLimit('', 2)).toBe('');
    expect(withConnectionLimit(undefined, 2)).toBe(undefined);
  });
});

describe('connectWithRetry', () => {
  const poolExhausted = () => transientError('MaxClientsInSessionMode: max clients reached');
  const authFailed = () => transientError('password authentication failed', '28P01');

  /** Fake pg.Client: fails connect() `failures` times, then succeeds. */
  const fakeClientFactory = (failures, errorFactory) => {
    let calls = 0;
    let ended = 0;
    const createClient = () => {
      calls += 1;
      return {
        connect: async () => {
          if (calls <= failures) throw errorFactory();
        },
        end: async () => {
          ended += 1;
        },
      };
    };
    return { createClient, get calls() { return calls; }, get ended() { return ended; } };
  };

  it('returns the client on the first try when the pool is free', async () => {
    const fake = fakeClientFactory(0, poolExhausted);
    const client = await connectWithRetry(fake.createClient, { sleep: async () => {} });
    expect(client).toBeDefined();
    expect(fake.calls).toBe(1);
    expect(fake.ended).toBe(0);
  });

  it('retries transient pool exhaustion and succeeds once a slot frees', async () => {
    const fake = fakeClientFactory(2, poolExhausted);
    const sleeps = [];
    const retries = [];
    const client = await connectWithRetry(fake.createClient, {
      sleep: async (ms) => { sleeps.push(ms); },
      random: () => 0,
      onRetry: (attempt, _err, delayMs) => { retries.push([attempt, delayMs]); },
    });
    expect(client).toBeDefined();
    expect(fake.calls).toBe(3);
    expect(fake.ended).toBe(2); // each failed client is ended, never reused
    expect(sleeps).toEqual([1000, 2000]); // exponential backoff, no jitter
    expect(retries.map(([a]) => a)).toEqual([1, 2]);
  });

  it('throws the last error after exhausting attempts', async () => {
    const fake = fakeClientFactory(99, poolExhausted);
    await expect(
      connectWithRetry(fake.createClient, { maxAttempts: 3, sleep: async () => {}, random: () => 0 }),
    ).rejects.toThrow('MaxClientsInSessionMode');
    expect(fake.calls).toBe(3);
  });

  it('does NOT retry non-transient errors (auth failure fails immediately)', async () => {
    const fake = fakeClientFactory(99, authFailed);
    await expect(
      connectWithRetry(fake.createClient, { maxAttempts: 5, sleep: async () => {} }),
    ).rejects.toThrow('password authentication failed');
    expect(fake.calls).toBe(1);
  });

  it('does not sleep after the final failed attempt', async () => {
    const fake = fakeClientFactory(99, poolExhausted);
    const sleep = vi.fn(async () => {});
    await expect(
      connectWithRetry(fake.createClient, { maxAttempts: 3, sleep, random: () => 0 }),
    ).rejects.toThrow();
    expect(sleep).toHaveBeenCalledTimes(2); // only between attempts 1→2 and 2→3
  });
});
