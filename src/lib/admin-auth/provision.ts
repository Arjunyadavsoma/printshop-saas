/**
 * Admin account provisioning + explicit password rotation.
 *
 * PROVISIONING (idempotent, env-driven, fail-safe):
 *   - The authorized email comes from ADMIN_EMAIL (default: the platform
 *     owner's address in identity.ts).
 *   - The INITIAL password comes ONLY from PRINTELYX_ADMIN_INITIAL_PASSWORD.
 *     If it is missing (or too weak) provisioning refuses to run — no
 *     default password is ever created.
 *   - If no account exists for the authorized email: create the User row
 *     (role='admin', isAdmin, isSuperAdmin) with the password HASHED via
 *     the platform's existing PBKDF2-SHA256 adapter (600k iterations,
 *     per-user salt — see src/lib/auth/jwt-auth.adapter.ts), plus its
 *     AdminMfa row (username alias from ADMIN_USERNAME, unenrolled).
 *   - If the account already exists: the password is NEVER touched, the
 *     admin flags are re-asserted (self-healing legacy rows), and the MFA
 *     row is ensured. Repeated provisioning never duplicates accounts and
 *     never resets a password.
 *
 * ROTATION (explicit only):
 *   - In-app: POST /api/v1/admin-auth/rotate-password with the CURRENT
 *     password (requires a fully authenticated session).
 *   - Offline: bun run admin:rotate-password (operator-run, for the
 *     locked-out / first-run case) — reads ADMIN_NEW_PASSWORD from the
 *     environment, never from argv (shell-history hygiene).
 *   - Both paths revoke EVERY active session (security requirement:
 *     session invalidation after password change).
 *
 * Admin privileges are granted ONLY here (and asserted idempotently at
 * login): customer/shopkeeper registration has no code path that sets the
 * admin flags.
 */

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { getAdminUsername, getAuthorizedAdminEmail } from './identity';
import {
  ensureAdminMfa,
  revokeAllAdminSessions,
  syncAdminUsername,
} from './store';
import { logAdminAuthEvent } from './audit';

/** Minimum admin password length (documented policy). */
export const ADMIN_PASSWORD_MIN_LENGTH = 12;

export type ProvisionResult =
  | { status: 'created'; userId: string }
  | { status: 'exists'; userId: string }
  | { status: 'missing-secret' }
  | { status: 'weak-secret' }
  | { status: 'error'; message: string };

export function validateAdminPasswordPolicy(password: string): { ok: boolean; reason?: string } {
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH) {
    return { ok: false, reason: `at least ${ADMIN_PASSWORD_MIN_LENGTH} characters` };
  }
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, reason: 'both letters and numbers' };
  }
  return { ok: true };
}

/**
 * Provision (or re-assert) the single authorized administrator. Safe to
 * call repeatedly — on every admin login attempt and via
 * `bun run admin:provision`.
 */
export async function provisionAdminAccount(): Promise<ProvisionResult> {
  const email = getAuthorizedAdminEmail();
  const username = getAdminUsername();
  const container = getContainer();

  const initialPassword = process.env.PRINTELYX_ADMIN_INITIAL_PASSWORD;
  if (!initialPassword) {
    // Fail safe: without the deployment secret nothing is created or
    // modified. The admin login will answer with the same generic failure
    // it uses for wrong credentials (no configuration leak).
    return { status: 'missing-secret' };
  }
  const policy = validateAdminPasswordPolicy(initialPassword);
  if (!policy.ok) {
    return { status: 'weak-secret' };
  }

  const existing = await repos.users.findByEmail(email);
  if (existing) {
    // Idempotent: NEVER reset the password of an existing account. Only
    // re-assert the admin flags (a pre-D.1 row may lack them) and ensure
    // the MFA row exists; the username alias is synced from the env.
    if (existing.isSuperAdmin !== true || existing.isAdmin !== true || existing.role !== 'admin') {
      await repos.users.update(existing.id, {
        role: 'admin',
        isAdmin: true,
        isSuperAdmin: true,
      } as Parameters<typeof repos.users.update>[1]);
    }
    await ensureAdminMfa(existing.id, username);
    await syncAdminUsername(existing.id, username);
    return { status: 'exists', userId: existing.id };
  }

  // First provisioning: create the account with the env-supplied initial
  // password (hashed — never stored or logged in plaintext).
  const created = await repos.users.create(
    {
      email,
      phone: '+919999999999', // required by schema; placeholder, never dialled
      password: initialPassword,
      role: 'admin',
      shopId: null,
      isAdmin: true,
      isSuperAdmin: true,
    },
    container.auth,
  );
  await ensureAdminMfa(created.id, username);
  await logAdminAuthEvent('admin_auth.provisioned', {
    userId: created.id,
    metadata: { email, note: 'initial account created from deployment secret' },
  });
  return { status: 'created', userId: created.id };
}

/**
 * Explicit password rotation. Verifies the policy, re-hashes and stores,
 * and revokes every active admin session (including the caller's).
 */
export async function rotateAdminPassword(input: {
  userId: string;
  newPassword: string;
  ip?: string | null;
}): Promise<{ ok: boolean; reason?: string; revokedSessions?: number }> {
  const policy = validateAdminPasswordPolicy(input.newPassword);
  if (!policy.ok) {
    return { ok: false, reason: `Password must contain ${policy.reason}.` };
  }
  const container = getContainer();
  const passwordHash = await container.auth.hashPassword(input.newPassword);
  await repos.users.update(input.userId, { passwordHash } as Parameters<typeof repos.users.update>[1]);
  const revokedSessions = await revokeAllAdminSessions(input.userId);
  await logAdminAuthEvent('admin_auth.password.rotated', {
    userId: input.userId,
    ip: input.ip ?? null,
    metadata: { revokedSessions },
  });
  return { ok: true, revokedSessions };
}
