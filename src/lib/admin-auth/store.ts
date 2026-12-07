/**
 * Data access for the admin authentication tables (AdminMfa,
 * AdminBackupCode, AdminAuthChallenge, AdminSession).
 *
 * All writes that implement a security property are ATOMIC:
 *   - backup-code redemption is a conditional UPDATE (`usedAt IS NULL`) —
 *     a concurrent replay of the same code loses the race by construction;
 *   - failure counters use `increment` — no read-modify-write race;
 *   - challenge consumption is a conditional UPDATE on `consumedAt IS NULL`.
 */

import { createHash, randomBytes } from 'node:crypto';
import { db } from '@/lib/db';

// ── Lockout / lifetime policy (single source of truth) ─────────────────
export const ADMIN_LOGIN_MAX_FAILURES = 5; // wrong passwords before lockout
export const ADMIN_OTP_MAX_FAILURES = 5; // wrong OTP/backup codes before lockout
export const ADMIN_LOCKOUT_MINUTES = 15;
export const ADMIN_CHALLENGE_TTL_SECONDS = 5 * 60; // pending-2FA window
export const ADMIN_CHALLENGE_MAX_ATTEMPTS = 5; // OTP tries per challenge
export const ADMIN_SESSION_TTL_HOURS_DEFAULT = 4;
export const ADMIN_BACKUP_CODE_COUNT = 10;

export function adminSessionTtlHours(): number {
  const raw = Number(process.env.ADMIN_SESSION_TTL_HOURS);
  if (Number.isFinite(raw) && raw >= 0.25 && raw <= 24) return raw;
  return ADMIN_SESSION_TTL_HOURS_DEFAULT;
}

// ── AdminMfa ────────────────────────────────────────────────────────────

export interface AdminMfaRow {
  id: string;
  userId: string;
  username: string | null;
  totpSecretEnc: string | null;
  enrolledAt: Date | null;
  lastTotpCounter: number | null;
  failedOtpCount: number;
  failedLoginCount: number;
  lockedUntil: Date | null;
}

export async function findAdminMfa(userId: string): Promise<AdminMfaRow | null> {
  return db.adminMfa.findUnique({ where: { userId } });
}

/** Find the MFA row by the (unique, normalized) username alias. */
export async function findAdminMfaByUsername(username: string): Promise<AdminMfaRow | null> {
  return db.adminMfa.findUnique({ where: { username } });
}

/** Create the MFA row if it does not exist; never overwrites anything. */
export async function ensureAdminMfa(userId: string, username: string | null): Promise<AdminMfaRow> {
  const existing = await db.adminMfa.findUnique({ where: { userId } });
  if (existing) return existing;
  return db.adminMfa.create({
    data: {
      userId,
      username: username ?? undefined,
      // A UNIQUE column on a nullable value tolerates multiple NULLs in
      // both SQLite and PostgreSQL — other admins (future) may omit it.
    },
  });
}

export async function setAdminTotpSecret(
  userId: string,
  totpSecretEnc: string,
): Promise<void> {
  await db.adminMfa.update({
    where: { userId },
    data: { totpSecretEnc, enrolledAt: null, lastTotpCounter: null },
  });
}

export async function activateAdminTotp(
  userId: string,
  verifiedCounter: number,
): Promise<void> {
  await db.adminMfa.update({
    where: { userId },
    data: { enrolledAt: new Date(), lastTotpCounter: verifiedCounter, failedOtpCount: 0 },
  });
}

export async function markTotpSuccess(userId: string, counter: number): Promise<void> {
  await db.adminMfa.update({
    where: { userId },
    data: { lastTotpCounter: counter, failedOtpCount: 0, failedLoginCount: 0, lockedUntil: null },
  });
}

/** Atomically count a failed password attempt; returns the new count. */
export async function recordLoginFailure(userId: string): Promise<{ count: number }> {
  const row = await db.adminMfa.update({
    where: { userId },
    data: { failedLoginCount: { increment: 1 } },
  });
  return { count: row.failedLoginCount };
}

/** Atomically count a failed OTP/backup attempt; returns the new count. */
export async function recordOtpFailure(userId: string): Promise<{ count: number }> {
  const row = await db.adminMfa.update({
    where: { userId },
    data: { failedOtpCount: { increment: 1 } },
  });
  return { count: row.failedOtpCount };
}

export async function lockAdminAccount(userId: string, minutes = ADMIN_LOCKOUT_MINUTES): Promise<Date> {
  const until = new Date(Date.now() + minutes * 60 * 1000);
  await db.adminMfa.update({
    where: { userId },
    data: {
      lockedUntil: until,
      // Reset the counters so the NEXT window (after the lock expires)
      // starts fresh.
      failedLoginCount: 0,
      failedOtpCount: 0,
    },
  });
  return until;
}

export async function clearLoginFailures(userId: string): Promise<void> {
  await db.adminMfa.update({
    where: { userId },
    data: { failedLoginCount: 0, lockedUntil: null },
  });
}

/** Sync the username alias from the environment (idempotent). */
export async function syncAdminUsername(userId: string, username: string | null): Promise<void> {
  await db.adminMfa.updateMany({
    where: { userId, NOT: { username } },
    data: { username },
  });
}

// ── Backup codes ────────────────────────────────────────────────────────

// Alphabet without 0/O/1/I/L — unambiguous when read aloud or handwritten.
const BACKUP_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function generateBackupCode(): string {
  const bytes = randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += BACKUP_CODE_ALPHABET[bytes[i] % BACKUP_CODE_ALPHABET.length];
    if (i === 3) code += '-';
  }
  return code; // e.g. "A3K7-P9QM"
}

export function normalizeBackupCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function hashBackupCode(code: string): string {
  return createHash('sha256').update(normalizeBackupCode(code)).digest('hex');
}

/** Replace the whole backup-code set (enrollment). Returns PLAINTEXT codes
 * exactly once — only their SHA-256 hashes are persisted. */
export async function replaceBackupCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: ADMIN_BACKUP_CODE_COUNT }, () => generateBackupCode());
  await db.adminBackupCode.deleteMany({ where: { userId } });
  await db.adminBackupCode.createMany({
    data: codes.map((c) => ({ userId, codeHash: hashBackupCode(c) })),
  });
  return codes;
}

/**
 * Redeem a backup code — ATOMIC single-use. Returns true only when this
 * call flipped an unused code to used; a replay returns false.
 */
export async function redeemBackupCode(userId: string, rawCode: string): Promise<boolean> {
  const codeHash = hashBackupCode(rawCode);
  const result = await db.adminBackupCode.updateMany({
    where: { userId, codeHash, usedAt: null },
    data: { usedAt: new Date() },
  });
  return result.count === 1;
}

export async function countUnusedBackupCodes(userId: string): Promise<number> {
  return db.adminBackupCode.count({ where: { userId, usedAt: null } });
}

// ── Pending-2FA challenges ──────────────────────────────────────────────

export interface AdminChallengeRow {
  id: string;
  userId: string;
  purpose: 'verify' | 'enroll' | string;
  tokenHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  ip: string | null;
}

export function hashChallengeToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createAdminChallenge(input: {
  userId: string;
  purpose: 'verify' | 'enroll';
  token: string;
  ip: string | null;
  expiresAt: Date;
}): Promise<AdminChallengeRow> {
  // Housekeeping: drop expired/stale challenges for this user so the table
  // stays tiny (one admin) and a forgotten challenge cannot pile up.
  await db.adminAuthChallenge.deleteMany({
    where: { userId: input.userId, OR: [{ expiresAt: { lt: new Date() } }, { consumedAt: { not: null } }] },
  });
  return db.adminAuthChallenge.create({
    data: {
      userId: input.userId,
      purpose: input.purpose,
      tokenHash: hashChallengeToken(input.token),
      expiresAt: input.expiresAt,
      ip: input.ip,
    },
  });
}

/** Load an unconsumed, unexpired challenge by its (raw) token. */
export async function findLiveChallenge(token: string): Promise<AdminChallengeRow | null> {
  const row = await db.adminAuthChallenge.findUnique({ where: { tokenHash: hashChallengeToken(token) } });
  if (!row) return null;
  if (row.consumedAt) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;
  return row;
}

/** Atomic: increment the attempt counter, return the new count. */
export async function recordChallengeAttempt(challengeId: string): Promise<number> {
  const row = await db.adminAuthChallenge.update({
    where: { id: challengeId },
    data: { attempts: { increment: 1 } },
  });
  return row.attempts;
}

/** Atomic: consume the challenge so it can never be used again. */
export async function consumeChallenge(challengeId: string): Promise<void> {
  await db.adminAuthChallenge.updateMany({
    where: { id: challengeId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
}

// ── Admin sessions ──────────────────────────────────────────────────────

export interface AdminSessionRow {
  id: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  ip: string | null;
  userAgent: string | null;
}

export async function createAdminSessionRow(input: {
  id: string;
  userId: string;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
}): Promise<AdminSessionRow> {
  return db.adminSession.create({ data: input });
}

export async function findValidAdminSession(id: string): Promise<AdminSessionRow | null> {
  const row = await db.adminSession.findUnique({ where: { id } });
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;
  return row;
}

export async function revokeAdminSession(id: string): Promise<void> {
  await db.adminSession.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Revoke EVERY session for the user (password/2FA change, lockout). */
export async function revokeAllAdminSessions(userId: string): Promise<number> {
  const res = await db.adminSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return res.count;
}
