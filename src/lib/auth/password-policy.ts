/**
 * BE-002 fix — the server-side password policy.
 *
 * The previous floor was 8 characters with NO breached/common-password
 * check — `password123` (and every other top-100 breach entry) sailed
 * through register, reset, and change. This module is the single gate
 * every credential-SETTING path must call (login only verifies; it never
 * sets a password).
 *
 * Policy:
 *   - minimum 10 characters (raised from 8);
 *   - at least two of the four character classes (lower, upper, digit,
 *     symbol) — entropy without over-restricting real users;
 *   - the common/breached-password blocklist (top breach defaults plus
 *     the acceptance-test canonical `password123`) is rejected outright.
 *
 * No external network dependency (HaveIBeenPwned k-anonymity is the
 * eventual upgrade path — a fetch at register time; deliberately not
 * added now so a flaky third party can never block signups).
 */

/** The canonical acceptance password (audit BE-002) plus the usual
 *  breach-tenant-of-millions list. All comparisons are lowercase. */
const COMMON_PASSWORDS = new Set([
  'password123',
  'password1234',
  'password12',
  'password1',
  'password',
  'passw0rd',
  'passwordpassword',
  '1234567890',
  '123456789',
  '12345678',
  '12345678910',
  'qwerty123',
  'qwerty1234',
  'qwertyuiop',
  '1q2w3e4r5t',
  '1qaz2wsx3edc',
  'letmein123',
  'letmein',
  'welcome123',
  'welcome1',
  'welcome2024',
  'admin12345',
  'admin1234',
  'admin123',
  'admin',
  'root123',
  'toor1234',
  'iloveyou123',
  'iloveyou',
  'sunshine123',
  'princess123',
  'football123',
  'baseball123',
  'superman123',
  'batman1234',
  'trustno123',
  'trustno1',
  'freedom123',
  'summer2024',
  'summer123',
  'spring2024',
  'winter2024',
  'monkey12345',
  'dragon12345',
  'master12345',
  'michael12345',
  'shadow12345',
  'ashley12345',
  'bailey12345',
  'pokemon1234',
  'starwars1234',
  'google12345',
  'asdfgh12345',
  'abcd123456',
  'a1b2c3d4e5',
  'p@ssw0rd123',
  'pass@123',
  'india@123',
  'india12345',
  'qwerty@123',
  'qwerty@12345',
]);

export interface PasswordPolicyResult {
  ok: boolean;
  /** Human-readable reason (safe to surface to the user). */
  reason?: string;
}

/** True when the password is on the common/breached blocklist. */
export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.toLowerCase().trim());
}

/**
 * Validate a NEW password (register / reset / change — never login).
 * Returns { ok: true } or { ok: false, reason }.
 */
export function validatePasswordStrength(password: string): PasswordPolicyResult {
  if (typeof password !== 'string' || password.length < 10) {
    return {
      ok: false,
      reason: 'Password must be at least 10 characters long.',
    };
  }
  if (password.length > 200) {
    return { ok: false, reason: 'Password must be at most 200 characters long.' };
  }
  if (isCommonPassword(password)) {
    return {
      ok: false,
      reason:
        'This password is too common and appears in known data breaches. Choose something unique.',
    };
  }
  const classes =
    (/[a-z]/.test(password) ? 1 : 0) +
    (/[A-Z]/.test(password) ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
  if (classes < 2) {
    return {
      ok: false,
      reason: 'Password must mix at least two of: lowercase, uppercase, numbers, symbols.',
    };
  }
  return { ok: true };
}

/** Throw-ready variant: returns the reason string or null when strong. */
export function passwordPolicyReason(password: string): string | null {
  return validatePasswordStrength(password).reason ?? null;
}
