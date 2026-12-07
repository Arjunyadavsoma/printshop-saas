/**
 * The single authorized platform administrator — server-side enforcement.
 *
 * Exactly ONE administrator account is supported initially. The authorized
 * email is fixed by deployment configuration (default: the platform owner's
 * address below, overridable with ADMIN_EMAIL for staging environments).
 * Login accepts EITHER the email address OR an optional username alias
 * (ADMIN_USERNAME) — both resolve to the same single account.
 *
 * Every other identity — including valid customer and shopkeeper accounts —
 * is rejected by the admin login with the SAME generic error message, so an
 * attacker cannot learn whether any email exists.
 *
 * SECURITY RULES ENFORCED HERE:
 *   - The authorized email is the ONLY identity that may pass step 1 of the
 *     admin login (src/app/api/v1/admin-auth/login/route.ts).
 *   - Normal registration can NEVER grant admin rights (the register route
 *     only creates owner/customer accounts — no code path sets the admin
 *     flags except provisioning, src/lib/admin-auth/provision.ts).
 *   - The legacy password-only admin login is REMOVED; the shared login
 *     route explicitly rejects the authorized admin email and any admin-
 *     flagged account (see /api/v1/auth/login).
 */

/** The platform owner's authorized admin address (requirement default). */
const AUTHORIZED_ADMIN_EMAIL_DEFAULT = 'arjunyadav35763@gmail.com';

export function getAuthorizedAdminEmail(): string {
  const raw = process.env.ADMIN_EMAIL?.trim() || AUTHORIZED_ADMIN_EMAIL_DEFAULT;
  return raw.toLowerCase();
}

/** Optional username alias for the same single administrator (or null). */
export function getAdminUsername(): string | null {
  const raw = process.env.ADMIN_USERNAME?.trim();
  return raw ? raw.toLowerCase() : null;
}

/** Normalize any login identifier (email or username) for comparison. */
export function normalizeIdentifier(identifier: string): string {
  return identifier.trim().toLowerCase();
}

export function isEmailShape(identifier: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
}

/**
 * Does the (already-normalized) identifier belong to the authorized
 * administrator? True for the authorized email OR the configured username.
 */
export function isAuthorizedAdminIdentifier(normalized: string): boolean {
  if (normalized === getAuthorizedAdminEmail()) return true;
  const username = getAdminUsername();
  return username !== null && normalized === username;
}
