/**
 * AES-256-GCM encryption of the TOTP secret at rest (Node runtime).
 *
 * The TOTP secret would let anyone who reads it mint valid codes forever,
 * so it is never stored in plaintext: `AdminMfa.totpSecretEnc` holds
 * `v1:<nonceHex>:<ciphertextHex>:<tagHex>` — the same envelope format as
 * the payment-credential encryption (src/lib/crypto/credential-encryption.ts)
 * but keyed with an HKDF-derived admin-auth key (purpose
 * 'admin.totp.enc.v1') so the two keystreams can never cross.
 *
 * The plaintext (base32 secret) exists only:
 *   - in memory during enrollment/verification,
 *   - in the otpauth:// URI returned ONCE to the enrolling administrator
 *     (whose browser session is the just-password-verified challenge).
 * It is never logged and never returned after enrollment completes.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { deriveAdminKey } from './keys';

async function keyBytes(): Promise<Buffer> {
  return Buffer.from(await deriveAdminKey('admin.totp.enc.v1'));
}

export async function encryptTotpSecret(secretBase32: string): Promise<string> {
  const key = await keyBytes();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(secretBase32, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${nonce.toString('hex')}:${ciphertext.toString('hex')}:${tag.toString('hex')}`;
}

export async function decryptTotpSecret(encrypted: string): Promise<string> {
  const parts = encrypted.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted TOTP secret format');
  }
  const [, nonceHex, ciphertextHex, tagHex] = parts;
  const key = await keyBytes();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonceHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
  return plaintext;
}
