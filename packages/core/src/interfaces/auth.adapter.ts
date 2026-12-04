import type { User } from '../domain';
import type { AccessTokenClaims, RefreshTokenClaims, AdminStepUpClaims } from '../domain';

/**
 * Auth abstraction so we can swap Lucia ↔ Supabase Auth ↔ a custom JWT impl
 * without touching the route layer.
 */
export interface AuthAdapter {
  readonly provider: string;
  /** Hash a password with argon2id. */
  hashPassword(plain: string): Promise<string>;
  /** Verify a password against a stored hash. Constant-time. */
  verifyPassword(plain: string, hash: string): Promise<boolean>;
  /** Issue a short-lived access token. */
  issueAccessToken(user: Pick<User, 'id' | 'shopId' | 'role'>): Promise<{ token: string; claims: AccessTokenClaims }>;
  /** Issue a rotating refresh token (stores its `jti` for revocation). */
  issueRefreshToken(user: Pick<User, 'id' | 'shopId' | 'role'>): Promise<{ token: string; claims: RefreshTokenClaims }>;
  /** Verify an access token and return its claims, or `null`. */
  verifyAccessToken(token: string): Promise<AccessTokenClaims | null>;
  /**
   * Verify a refresh token WITHOUT rotating it — returns its claims, or `null`.
   *
   * H16 fix: logout needs to read the `jti` so it can call
   * `revokeRefreshToken(jti)` to invalidate the session server-side.
   * Previously the only way to read a refresh token's claims was via
   * `rotateRefreshToken`, which DELETEs the jti + issues a fresh pair —
   * wrong semantics for logout (we don't want to mint new tokens, we want
   * to kill the existing one). This method does a side-effect-free verify
   * so the logout route can extract the jti and revoke it.
   */
  verifyRefreshToken(token: string): Promise<RefreshTokenClaims | null>;
  /** Verify a refresh token AND rotate it (returns the new pair). */
  rotateRefreshToken(token: string): Promise<{ access: string; refresh: string } | null>;
  /** Revoke a refresh token by jti (logout / breach). */
  revokeRefreshToken(jti: string): Promise<void>;
  // ── Admin step-up re-auth (Phase D.2, optional) ──
  // Optional so the pre-existing test fakes / alternative AuthAdapter
  // implementations keep compiling without knowing about step-up. Consumers
  // MUST treat "not implemented" as fail-closed (403 STEP_UP_UNAVAILABLE)
  // — the whole point of step-up is that a deployment without the capability
  // can never silently wave high-risk operations through.
  /** Issue a short-lived (15 min) admin step-up proof token. */
  issueAdminStepUpToken?(user: Pick<User, 'id' | 'role'>): Promise<{ token: string; claims: AdminStepUpClaims }>;
  /** Verify an admin step-up token (signature + type + exp), or `null`. */
  verifyAdminStepUpToken?(token: string): Promise<AdminStepUpClaims | null>;
}
