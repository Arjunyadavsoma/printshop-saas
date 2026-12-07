/**
 * Signed, purpose-scoped tokens for the admin authentication chain — Edge-safe.
 *
 * Token format: `v1.<b64url(payload JSON)>.<b64url(HMAC-SHA256 signature)>`
 *
 * Used for TWO distinct token types (never interchangeable — the purpose is
 * bound into both the payload `typ` field AND the HKDF key derivation label):
 *
 *   - `admin_challenge` — the short-lived pending-2FA challenge created after
 *     a successful password verification. It grants access ONLY to the OTP
 *     verification / enrollment endpoints and expires in 5 minutes.
 *   - `admin_session`   — the fully authenticated admin session token stored
 *     in an HTTP-only cookie. DB-backed (revocable) via its `jti`.
 *
 * Implementation notes:
 *   - WebCrypto HMAC only → identical behaviour in Node (API routes) and
 *     Edge (middleware), no Node-only APIs (no Buffer, no node:crypto).
 *   - Signature comparison goes through crypto.subtle.verify, which is
 *     constant-time for MACs.
 *   - Every payload carries `iat`, `exp`, `jti` and `typ`; verification
 *     checks all of them and NEVER trusts the payload before the signature.
 */

import { deriveAdminKey } from './keys';

export interface AdminTokenPayload {
  typ: 'admin_challenge' | 'admin_session';
  /** Subject — the admin User id. */
  sub: string;
  /** Unique token id (challenge row id / session row id). */
  jti: string;
  /** Issued-at / expiry, unix seconds. */
  iat: number;
  exp: number;
  /** Extra claims (challenge purpose: 'verify' | 'enroll'). */
  purpose?: string;
}

// ── base64url helpers (Edge-safe: btoa/atob, no Buffer) ────────────────

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function signingPurpose(typ: AdminTokenPayload['typ']): 'admin.session.sign.v1' | 'admin.challenge.sign.v1' {
  return typ === 'admin_session' ? 'admin.session.sign.v1' : 'admin.challenge.sign.v1';
}

async function hmac(
  typ: AdminTokenPayload['typ'],
  data: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> {
  const keyBits = await deriveAdminKey(signingPurpose(typ));
  const key = await crypto.subtle.importKey(
    'raw',
    keyBits,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', key, data);
}

/** Create a signed token for the given payload. TTL is relative to now. */
export async function createAdminToken(
  payload: Omit<AdminTokenPayload, 'iat' | 'exp'> & { ttlSeconds: number },
): Promise<{ token: string; expiresAt: Date; issuedAt: Date }> {
  const now = Math.floor(Date.now() / 1000);
  const full: AdminTokenPayload = {
    typ: payload.typ,
    sub: payload.sub,
    jti: payload.jti,
    purpose: payload.purpose,
    iat: now,
    exp: now + payload.ttlSeconds,
  };
  const body = new TextEncoder().encode(JSON.stringify(full));
  const sigBuf = await hmac(full.typ, body);
  const sig = new Uint8Array(sigBuf);
  return {
    token: `v1.${bytesToB64Url(body)}.${bytesToB64Url(sig)}`,
    issuedAt: new Date(now * 1000),
    expiresAt: new Date(full.exp * 1000),
  };
}

/**
 * Verify a signed token. Returns the payload only when the signature is
 * valid, the expected type matches, and the token is unexpired. Returns
 * null for ANY malformed input (never throws — callers treat null as
 * "unauthenticated").
 */
export async function verifyAdminToken(
  token: string | undefined | null,
  expectedTyp: AdminTokenPayload['typ'],
): Promise<AdminTokenPayload | null> {
  try {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== 'v1') return null;
    const bodyBytes = b64UrlToBytes(parts[1]);
    const sigBytes = b64UrlToBytes(parts[2]);

    const bodyJson = new TextDecoder().decode(bodyBytes);
    const parsed = JSON.parse(bodyJson) as Partial<AdminTokenPayload>;
    if (
      parsed.typ !== expectedTyp ||
      typeof parsed.sub !== 'string' ||
      typeof parsed.jti !== 'string' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.iat !== 'number'
    ) {
      return null;
    }

    const keyBits = await deriveAdminKey(signingPurpose(expectedTyp));
    const key = await crypto.subtle.importKey(
      'raw',
      keyBits,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, bodyBytes);
    if (!valid) return null;

    // Expiry — checked AFTER signature verification.
    const now = Math.floor(Date.now() / 1000);
    if (parsed.exp <= now) return null;

    return parsed as AdminTokenPayload;
  } catch {
    return null;
  }
}
