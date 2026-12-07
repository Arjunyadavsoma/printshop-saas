/**
 * Admin authentication key material — Edge-safe.
 *
 * All symmetric keys for the admin authentication chain are derived from a
 * single deployment secret (ADMIN_SESSION_SECRET) via HKDF-SHA256 with a
 * distinct `info` label per purpose, so that:
 *
 *   - operators configure exactly ONE secret,
 *   - no key can be replayed in another role (the purpose label is bound
 *     into the derivation),
 *   - the derivation works identically in the Node runtime (API routes)
 *     and the Edge runtime (middleware) — only WebCrypto is used.
 *
 * Purposes:
 *   - 'admin.session.sign.v1'    → HMAC-SHA256 signing of admin session cookies
 *   - 'admin.challenge.sign.v1'  → HMAC-SHA256 signing of pending-2FA challenge tokens
 *   - 'admin.totp.enc.v1'        → AES-256-GCM encryption of the TOTP secret at rest
 *
 * SECRET HANDLING RULES (docs/admin-authentication-security.md):
 *   - ADMIN_SESSION_SECRET must be a long random string (≥ 16 chars).
 *   - It is NEVER logged, returned, or committed.
 *   - In production it is REQUIRED — the admin login fails closed without it.
 *   - In development a fixed fallback is used so the sandbox works out of
 *     the box; the fallback is loudly announced and never valid in prod.
 */

const DEV_FALLBACK_SECRET = 'printelyx-dev-only-admin-secret-NOT-FOR-PRODUCTION';

export type AdminKeyPurpose =
  | 'admin.session.sign.v1'
  | 'admin.challenge.sign.v1'
  | 'admin.totp.enc.v1';

/** Module-level cache so hot paths do not re-run HKDF on every request. */
const keyCache = new Map<AdminKeyPurpose, ArrayBuffer>();

export function getAdminSecretInput(): string {
  const raw = process.env.ADMIN_SESSION_SECRET;
  if (raw && raw.trim().length >= 16) return raw.trim();
  if (process.env.NODE_ENV === 'production') {
    // Fail closed: without the secret, sessions/challenges cannot be signed
    // or verified — issuing them from a guessable dev value would be worse
    // than refusing to work.
    throw new Error(
      'ADMIN_SESSION_SECRET is required in production (a long random string, ≥16 chars). ' +
        'Generate one with: openssl rand -base64 48',
    );
  }
  if (typeof console !== 'undefined') {
    console.warn(
      '[admin-auth] ADMIN_SESSION_SECRET not set — using the DEV-ONLY fallback. ' +
        'Set a real secret before deploying.',
    );
  }
  return DEV_FALLBACK_SECRET;
}

/**
 * Derive 32 bytes of key material for a purpose via HKDF-SHA256.
 * Works in both the Node and Edge runtimes (WebCrypto only).
 */
export async function deriveAdminKey(purpose: AdminKeyPurpose): Promise<ArrayBuffer> {
  const cached = keyCache.get(purpose);
  if (cached) return cached;

  const master = new TextEncoder().encode(getAdminSecretInput());
  const key = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  // Fixed salt bound to the app (not secret — its job is domain separation
  // across Printelyx deployments that might share a weak master secret).
  const salt = new TextEncoder().encode('printelyx-admin-auth-v1');
  const info = new TextEncoder().encode(purpose);

  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    32 * 8,
  );
  keyCache.set(purpose, bits);
  return bits;
}
