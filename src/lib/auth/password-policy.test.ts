import { describe, expect, it } from 'vitest';

/**
 * BE-002 tests — the server-side password policy.
 *
 * Original defect: the only floor was 8 characters with no
 * breached/common-password check — the acceptance password
 * `password123` (and every other top-breach entry) was accepted at
 * register, reset, and change time.
 *
 * Acceptance (audit BE-002): `password123` rejected at
 * register/reset/change.
 */

import {
  validatePasswordStrength,
  isCommonPassword,
} from './password-policy';

describe('validatePasswordStrength (BE-002)', () => {
  it('rejects the canonical weak password `password123`', () => {
    const r = validatePasswordStrength('password123');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/too common|breach/i);
  });

  it.each([
    '1234567890', // digits only, single class
    'qwertyuiop', // letters only, common list
    'letmein123', // common list
    'welcome2024', // common list
    'Short9!', // under 10 chars
    'aaaaaaaaaa', // single class
  ])('rejects %s', (weak) => {
    expect(validatePasswordStrength(weak).ok).toBe(false);
  });

  it.each([
    'InkDrinker-Tanager-42', // passphrase-style, strong
    'violet#Cascade9', // mixed classes
    'sunlit-mango-77',
  ])('accepts %s', (strong) => {
    expect(validatePasswordStrength(strong).ok).toBe(true);
  });

  it('rejects under-10 length even with mixed classes', () => {
    expect(validatePasswordStrength('Ab1!x9').ok).toBe(false);
  });

  it('reason is present on every rejection (safe to surface)', () => {
    for (const pw of ['password123', 'short', 'aaaaaaaaaa']) {
      const r = validatePasswordStrength(pw);
      expect(r.ok).toBe(false);
      expect(typeof r.reason).toBe('string');
      expect(r.reason!.length).toBeGreaterThan(10);
    }
  });
});

describe('isCommonPassword', () => {
  it('is case-insensitive', () => {
    expect(isCommonPassword('PaSsWoRd123')).toBe(true);
  });
  it('trims surrounding whitespace', () => {
    expect(isCommonPassword('  password123  ')).toBe(true);
  });
});
