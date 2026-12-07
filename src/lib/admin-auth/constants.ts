/**
 * Shared constants for the admin authentication chain — importable from
 * BOTH the Node runtime (API routes) and the Edge runtime (middleware)
 * with zero dependencies.
 */

/** The HTTP-only admin session cookie (set only after password + TOTP). */
export const ADMIN_SESSION_COOKIE = 'printelyx_admin_session';

/** The sessionStorage key the login UI uses to carry the pending-2FA
 * challenge token between the step-1 and step-2 screens (client only). */
export const ADMIN_CHALLENGE_STORAGE_KEY = 'printelyx_admin_challenge';

/** Public (unauthenticated) admin auth screens — the only /admin paths the
 * Edge middleware lets through without a session cookie. */
export const ADMIN_AUTH_SCREEN_PATHS: readonly string[] = [
  '/admin/login',
  '/admin/login/verify',
  '/admin/login/enroll',
  '/admin/login/enroll/backup-codes',
  '/admin/login/locked',
  '/admin/login/failed',
];
