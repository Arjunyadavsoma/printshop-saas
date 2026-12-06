import { describe, expect, it } from 'vitest';
import { OrderRealtimeClient } from './realtime-client';

/**
 * OrderRealtimeClient constructor — regression tests for the tracking-page
 * crash: the constructor used to require 32–128 hex chars, but live
 * customerTokens are mostly 6-char codes (generateOrderToken, e.g. KJDNYN)
 * — 61 of 117 orders. It runs inside `useOrderRealtime`'s effect, so the
 * throw killed the whole /o/[token] page into the error boundary
 * ("We couldn't load this order"). The constructor must accept every token
 * shape the app issues and reject only empty/garbage input.
 *
 * Construction is side-effect free (no socket is opened until connect()),
 * so these tests need no mocks.
 */

const HEX_64 = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const HEX_32 = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';

describe('OrderRealtimeClient constructor', () => {
  it('accepts a 6-char short token (KJDNYN)', () => {
    expect(() => new OrderRealtimeClient('KJDNYN')).not.toThrow();
  });

  it('accepts a 6-char short token (ASDKQF)', () => {
    expect(() => new OrderRealtimeClient('ASDKQF')).not.toThrow();
  });

  it('accepts a 6-char UUID-fallback token (0123AB)', () => {
    expect(() => new OrderRealtimeClient('0123AB')).not.toThrow();
  });

  it('accepts a 64-char walk-in hex token', () => {
    expect(() => new OrderRealtimeClient(HEX_64)).not.toThrow();
  });

  it('accepts a 32-char legacy hex token', () => {
    expect(() => new OrderRealtimeClient(HEX_32)).not.toThrow();
  });

  it('rejects an empty string', () => {
    expect(() => new OrderRealtimeClient('')).toThrow('Invalid order token format');
  });

  it("rejects garbage ('!!!')", () => {
    expect(() => new OrderRealtimeClient('!!!')).toThrow('Invalid order token format');
  });

  it('rejects a token with a hyphen', () => {
    expect(() => new OrderRealtimeClient('my-order')).toThrow('Invalid order token format');
    expect(() => new OrderRealtimeClient('KJDN-YN')).toThrow('Invalid order token format');
  });

  it('rejects null/undefined with the clean error, not a TypeError', () => {
    expect(() => new OrderRealtimeClient(null as unknown as string)).toThrow(
      'Invalid order token format',
    );
    expect(() => new OrderRealtimeClient(undefined as unknown as string)).toThrow(
      'Invalid order token format',
    );
  });
});
