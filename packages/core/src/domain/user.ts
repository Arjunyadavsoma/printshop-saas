import { z } from 'zod';
import { USER_ROLES, type UserRole } from './enums';

/** A user account (shop owner, staff, or platform admin). */
export interface User {
  id: string;
  email: string;
  phone: string;
  /** Display name (DB column `name`, nullable). Optional in the domain —
   * pre-existing rows and Clerk-created rows may have none. The Google
   * finish-setup path (register API) patches it onto the owner row. */
  name?: string | null;
  passwordHash: string;
  role: UserRole;
  shopId: string | null;
  /** Clerk user id (`user_…`) when the account is linked to Clerk sign-in.
   * Null for password-only accounts. Set by the Clerk session exchange /
   * webhook — never by the registration form. */
  clerkId: string | null;
  // ── Platform-admin permission model (Phase D.1, additive) ──
  // Optional because every pre-migration row (and every non-admin row)
  // lacks them; the permission layer treats absent as `false`/none.
  // `adminPermissions` is the RAW JSON string from the DB column
  // (e.g. '["audit.read","fleet.read"]', null = no permissions) — parsing
  // lives in src/lib/admin/permissions.ts so an unparseable blob can never
  // grant anything (fail-closed).
  isAdmin?: boolean;
  adminPermissions?: string | null;
  /** Bypasses ALL admin permission checks. Only the env-credential
   * bootstrap owner (ADMIN_EMAIL login path) carries this. */
  isSuperAdmin?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const UserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  phone: z.string().max(20),
  passwordHash: z.string(),
  role: z.enum(USER_ROLES as [UserRole, ...UserRole[]]),
  shopId: z.string().uuid().nullable(),
  clerkId: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

/** Payload embedded in a JWT access token. */
export interface AccessTokenClaims {
  sub: string;
  shopId: string | null;
  role: UserRole;
  type: 'access';
  iat: number;
  exp: number;
}

/** Payload embedded in a short-lived admin step-up token (Phase D.2).
 *
 * Step-up is NOT a session: it is a stateless, 15-minute proof that the
 * admin re-entered their password, required by high-risk operations
 * (Phase E plan publish, destructive admin ops). The token is signed with
 * the SAME access secret but a DISTINCT `type` claim, so an access token
 * can never be replayed as a step-up proof and vice versa — the type
 * check happens in the verifier, before anything else. `sub` binds the
 * proof to exactly one admin: requireStepUp rejects a step-up token
 * minted for a different userId. */
export interface AdminStepUpClaims {
  sub: string;
  role: UserRole;
  type: 'admin_stepup';
  iat: number;
  exp: number;
}

/** Payload embedded in a rotating refresh token. */
export interface RefreshTokenClaims {
  sub: string;
  shopId: string | null;
  role: UserRole;
  type: 'refresh';
  jti: string;
  iat: number;
  exp: number;
}
