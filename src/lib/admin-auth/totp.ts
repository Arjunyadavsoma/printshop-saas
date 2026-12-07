/**
 * RFC 6238 TOTP (Time-based One-Time Password) — Microsoft Authenticator
 * compatible, implemented with zero external dependencies on node:crypto.
 *
 * Compatibility targets (Microsoft Authenticator defaults, also the RFC
 * 6238 recommended parameters):
 *   - algorithm : SHA-1 (HMAC-SHA1 — required by MS Authenticator)
 *   - digits    : 6
 *   - period    : 30 seconds
 *   - secret    : 160 bits (20 bytes), base32 (RFC 4648) encoded
 *
 * Verification allows a ±1 timestep drift window (clock skew between the
 * phone and the server) and supports replay prevention: a `minCounter`
 * floor rejects any timestep that was already accepted (or that is older
 * than the newest one ever accepted).
 *
 * The reference test vectors from RFC 6238 §B (secret
 * "12345678901234567890" = base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")
 * were used to validate this implementation (see
 * docs/admin-authentication-security.md §Test results).
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1; // ±1 timestep drift tolerance
export const TOTP_SECRET_BYTES = 20; // 160 bits — RFC 4226 recommended

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// ── base32 (RFC 4648) ──────────────────────────────────────────────────

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Uint8Array {
  const clean = input.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) throw new Error(`Invalid base32 character: ${char}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

// ── secret + URI ────────────────────────────────────────────────────────

/** Generate a fresh, cryptographically random TOTP secret (base32). */
export function generateTotpSecret(): string {
  return base32Encode(new Uint8Array(randomBytes(TOTP_SECRET_BYTES)));
}

/**
 * Build the otpauth:// provisioning URI that Microsoft Authenticator (and
 * any RFC 6238 app) scans from the enrollment QR code.
 */
export function totpProvisioningUri(
  secretBase32: string,
  account: string,
  issuer = 'Printelyx',
): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ── HOTP/TOTP core ──────────────────────────────────────────────────────

/** RFC 4226 HOTP — the deterministic core of TOTP. */
export function hotp(secretBytes: Uint8Array, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  // 64-bit big-endian counter (JS numbers are safe to 2^53; counters here
  // are unix/30 ≈ 5.9e7, far below).
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter % 0x100000000, 4);

  const digest = createHmac('sha1', Buffer.from(secretBytes)).update(counterBuf).digest();

  // Dynamic truncation (RFC 4226 §5.3)
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];

  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

/** Current timestep (unix seconds / period). */
export function currentTotpCounter(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

/** Compute the code valid RIGHT NOW (server side) — used by tests only. */
export function currentTotpCode(secretBase32: string, nowMs = Date.now()): string {
  return hotp(base32Decode(secretBase32), currentTotpCounter(nowMs));
}

export interface TotpVerifyResult {
  valid: boolean;
  /** The timestep that matched (only set when valid). */
  counter?: number;
  /** True when a code was correct but its timestep was already consumed. */
  replayed?: boolean;
}

/**
 * Verify a 6-digit code against a TOTP secret.
 *
 * @param secretBase32 the base32-encoded secret
 * @param code         the user-supplied 6-digit code
 * @param minCounter   replay-prevention floor: only timesteps STRICTLY
 *                     GREATER than this value are accepted (the stored
 *                     `lastTotpCounter` — the highest timestep ever
 *                     accepted for this account). Pass 0/null for none.
 * @param window       drift window in timesteps (default ±1)
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  minCounter?: number | null,
  window: number = TOTP_WINDOW,
): TotpVerifyResult {
  const normalized = (code ?? '').replace(/\D/g, '');
  if (normalized.length !== TOTP_DIGITS) return { valid: false };

  const secret = base32Decode(secretBase32);
  const nowCounter = currentTotpCounter();
  const floor = typeof minCounter === 'number' ? minCounter : 0;

  let replayedMatch = false;
  // Check the CURRENT timestep first, then the drift window (older first,
  // so a valid-but-slow clock still binds to the oldest acceptable step).
  const candidates: number[] = [nowCounter];
  for (let drift = 1; drift <= window; drift++) {
    candidates.push(nowCounter - drift, nowCounter + drift);
  }

  const submitted = Buffer.from(normalized, 'ascii');
  for (const counter of candidates) {
    if (counter < 0) continue;
    const expected = Buffer.from(hotp(secret, counter), 'ascii');
    // Constant-time comparison of the 6 ASCII digits.
    if (submitted.length === expected.length && timingSafeEqual(submitted, expected)) {
      if (counter <= floor) {
        // Correct code, but this timestep was already consumed (or is
        // older than the newest ever accepted) — replay. No other
        // candidate in the window can match this same code except with
        // negligible 1/10^6 probability, and even then it would be an
        // OLDER step that also fails the floor.
        replayedMatch = true;
        break;
      }
      return { valid: true, counter };
    }
  }

  if (replayedMatch) return { valid: false, replayed: true };
  return { valid: false };
}
