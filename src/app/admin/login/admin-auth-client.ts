/**
 * Client-side helpers for the admin login screens.
 *
 * The pending-2FA challenge token lives in sessionStorage (NOT a cookie,
 * NOT localStorage): it dies with the tab, is never sent automatically
 * with requests, and is only ever read by the verify/enroll screens that
 * present it back to the API in the request body.
 */

import { ADMIN_CHALLENGE_STORAGE_KEY } from '@/lib/admin-auth/constants';

export interface AdminProvisioning {
  otpauthUri: string;
  qrDataUrl: string;
  secret: string;
}

export interface AdminChallengeState {
  challengeToken: string;
  mode: 'verify' | 'enroll';
  email: string;
  provisioning?: AdminProvisioning;
}

export function saveChallenge(state: AdminChallengeState): void {
  try {
    sessionStorage.setItem(ADMIN_CHALLENGE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode / storage disabled — the flow simply restarts */
  }
}

export function loadChallenge(): AdminChallengeState | null {
  try {
    const raw = sessionStorage.getItem(ADMIN_CHALLENGE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminChallengeState;
    if (!parsed.challengeToken || (parsed.mode !== 'verify' && parsed.mode !== 'enroll')) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearChallenge(): void {
  try {
    sessionStorage.removeItem(ADMIN_CHALLENGE_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

const BACKUP_CODES_KEY = 'printelyx_admin_backup_codes';

export function saveBackupCodes(codes: string[]): void {
  try {
    sessionStorage.setItem(BACKUP_CODES_KEY, JSON.stringify(codes));
  } catch {
    /* ignore */
  }
}

export function loadBackupCodes(): string[] | null {
  try {
    const raw = sessionStorage.getItem(BACKUP_CODES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed as string[];
  } catch {
    return null;
  }
}

export function clearBackupCodes(): void {
  try {
    sessionStorage.removeItem(BACKUP_CODES_KEY);
  } catch {
    /* ignore */
  }
}

/** Extract the API error envelope message from a fetch Response. */
export async function apiErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { error?: { message?: string } };
    return json.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}

/** Extract a numeric detail (e.g. retryAfterSeconds) from the error context. */
export async function apiErrorDetail(res: Response): Promise<Record<string, unknown>> {
  try {
    const json = (await res.json()) as { error?: { details?: Record<string, unknown> } };
    return json.error?.details ?? {};
  } catch {
    return {};
  }
}
