import { z } from 'zod';
import { USER_ROLES, type UserRole } from './enums';

/** A user account (shop owner or staff). */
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
