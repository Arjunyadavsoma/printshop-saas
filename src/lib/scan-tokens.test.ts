import { describe, expect, it } from 'vitest';
import { extractOrderToken, extractShopSlug, isOrderToken } from './scan-tokens';

/**
 * Scanner matchers — regression tests for the short-token bug: order QRs
 * encode /o/<token>, but live customerTokens are mostly 6-char
 * alphanumeric (generateOrderToken, e.g. KJDNYN), not 16–64 hex.
 * The old matcher rejected every one of those.
 */

const HEX_64 = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const HEX_32 = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';

describe('extractOrderToken', () => {
  it('accepts a 6-char short token from an order URL', () => {
    expect(extractOrderToken('https://printelyx.cc.cd/o/KJDNYN')).toBe('KJDNYN');
    expect(extractOrderToken('https://printelyx.cc.cd/o/KJDNYN/')).toBe('KJDNYN');
  });

  it('accepts a bare 6-char short token', () => {
    expect(extractOrderToken('KJDNYN')).toBe('KJDNYN');
    expect(extractOrderToken('  BGBCM5  ')).toBe('BGBCM5');
  });

  it('normalises a lowercase short token in a URL to uppercase', () => {
    // The tracking lookup is case-sensitive and tokens are stored
    // uppercase — a lowercased link must still find the order.
    expect(extractOrderToken('https://printelyx.cc.cd/o/kjdnyn')).toBe('KJDNYN');
  });

  it('does NOT accept a bare lowercase short token (that is slug territory)', () => {
    // Bare lowercase goes to the slug matcher — shop slugs are lowercase.
    expect(extractOrderToken('kjdnyn')).toBeNull();
  });

  it('accepts the full generateOrderToken length range (4–8 chars)', () => {
    expect(extractOrderToken('https://printelyx.cc.cd/o/AB23')).toBe('AB23');
    expect(extractOrderToken('ABCDEFGH')).toBe('ABCDEFGH');
    expect(extractOrderToken('ABC')).toBeNull(); // too short
    expect(extractOrderToken('ABCDEFGHI')).toBeNull(); // too long
  });

  it('accepts the 6-char UUID-fallback shape (may contain 0/1)', () => {
    expect(extractOrderToken('0123AB')).toBe('0123AB');
    expect(extractOrderToken('https://printelyx.cc.cd/o/0123ab')).toBe('0123AB');
  });

  it('accepts 64-char walk-in hex tokens, bare and in a URL', () => {
    expect(extractOrderToken(HEX_64)).toBe(HEX_64);
    expect(extractOrderToken(`https://printelyx.cc.cd/o/${HEX_64}`)).toBe(HEX_64);
    expect(extractOrderToken(`https://printelyx.cc.cd/o/${HEX_64.toUpperCase()}`)).toBe(HEX_64);
  });

  it('accepts legacy 32-char hex tokens', () => {
    expect(extractOrderToken(HEX_32)).toBe(HEX_32);
  });

  it('rejects non-order payloads', () => {
    expect(extractOrderToken('')).toBeNull();
    expect(extractOrderToken('   ')).toBeNull();
    expect(extractOrderToken('https://printelyx.cc.cd/s/arjun-print-hub')).toBeNull();
    expect(extractOrderToken('arjun-print-hub')).toBeNull();
    expect(extractOrderToken('https://printelyx.cc.cd/o/')).toBeNull();
    expect(extractOrderToken('https://printelyx.cc.cd/o/my-order')).toBeNull();
    expect(extractOrderToken('https://printelyx.cc.cd/o/KJDNYN/extra')).toBeNull();
    expect(extractOrderToken('KJDNYN!')).toBeNull();
    expect(extractOrderToken('hello world')).toBeNull();
  });
});

describe('isOrderToken', () => {
  it('accepts every shape the app issues', () => {
    expect(isOrderToken('KJDNYN')).toBe(true);
    expect(isOrderToken('ASDKQF')).toBe(true);
    expect(isOrderToken('0123AB')).toBe(true); // UUID fallback
    expect(isOrderToken(HEX_64)).toBe(true);
    expect(isOrderToken(HEX_32)).toBe(true);
  });

  it('accepts a short token in any case (URL context — the /o/ path already proved it is a token)', () => {
    expect(isOrderToken('kjdnyn')).toBe(true);
  });

  it('rejects empty and garbage input', () => {
    expect(isOrderToken('')).toBe(false);
    expect(isOrderToken('   ')).toBe(false);
    expect(isOrderToken('!!!')).toBe(false);
    expect(isOrderToken('my-order')).toBe(false); // hyphen
    expect(isOrderToken('hello world')).toBe(false);
    expect(isOrderToken('KJDNYN!')).toBe(false);
  });
});

describe('extractShopSlug', () => {
  it('accepts shop URLs and bare slugs', () => {
    expect(extractShopSlug('https://printelyx.cc.cd/s/arjun-print-hub')).toBe('arjun-print-hub');
    expect(extractShopSlug('https://printelyx.cc.cd/s/arjun-print-hub/')).toBe('arjun-print-hub');
    expect(extractShopSlug('arjun-print-hub')).toBe('arjun-print-hub');
    expect(extractShopSlug('ARJUN-PRINT-HUB')).toBe('arjun-print-hub');
  });

  it('rejects order URLs and non-shop payloads', () => {
    expect(extractShopSlug('https://printelyx.cc.cd/o/KJDNYN')).toBeNull();
    expect(extractShopSlug('')).toBeNull();
    expect(extractShopSlug('not a slug!')).toBeNull();
    expect(extractShopSlug('https://printelyx.cc.cd/s/')).toBeNull();
  });

  it('still matches a bare uppercase token-shaped string — callers must check the token FIRST', () => {
    // A bare "KJDNYN" is slug-shaped too; /scan tries extractOrderToken
    // before extractShopSlug so it routes to /o/KJDNYN, not /s/kjdnyn.
    expect(extractShopSlug('KJDNYN')).toBe('kjdnyn');
  });
});
