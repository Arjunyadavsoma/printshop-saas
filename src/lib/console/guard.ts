/**
 * PRINTELYX operator console — authentication + authorization guard.
 *
 * Phase 2 (P0 remediation): every /api/console/* route MUST be wrapped in
 * `withConsoleAuth`. Before this guard existed, all 18 console routes
 * resolved a fixed demo shop slug (`printelyx-studio`) with NO caller
 * authentication — anyone could read shop data and drive mutations
 * (confirm payments, cancel orders, disable devices, rewrite pricing) if
 * that shop existed.
 *
 * This guard reuses the REAL application authentication stack (same as
 * /api/v1/shops/me/*): Bearer JWT verified server-side by
 * container.auth.verifyAccessToken, then the user is loaded from the
 * database, the JWT's shopId is checked against the user's CURRENT shopId
 * (stale-token defense), and the shop scope is derived from the verified
 * membership — NEVER from the client.
 *
 * Console role policy (documented, enforced here):
 *   staff     — read-only + mark-notifications-read + own profile updates
 *   operator  — staff + operational actions (orders, jobs, printers, devices)
 *   owner     — operator + financial configuration (pricing, shop settings)
 *   admin     — platform admin; only with a shop scope (admin users whose
 *               shopId is null are rejected — they have no shop console)
 *
 * Error contract (mirrors the platform envelope used by with-auth):
 *   401 { ok:false, code:'UNAUTHORIZED' }   missing/invalid/expired token
 *   403 { ok:false, code:'FORBIDDEN' }      wrong role or no shop scope
 *   429 { ok:false, code:'RATE_LIMITED' }   per-user rate limit exceeded
 */
import type { NextRequest } from 'next/server';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { rateLimit } from '@/lib/api/rate-limit';
import { RateLimitError } from '@platform/core/errors';
import type { UserRole } from '@platform/core/domain';
import { ok, fail } from './http';

/** The verified console caller. shopId is the tenant scope for EVERY query. */
export interface ConsolePrincipal {
  userId: string;
  shopId: string;
  role: UserRole;
  email: string;
}

/** Roles that may hold a console session at all. */
export const CONSOLE_ROLES: readonly UserRole[] = ['owner', 'operator', 'staff', 'admin'] as const;

/** Role tiers — a caller's tier is the most permissive role they hold. */
const TIER: Record<string, number> = { staff: 1, operator: 2, owner: 3, admin: 3 };

export function roleTier(role: UserRole): number {
  return TIER[role] ?? 0;
}

export const TIER_STAFF = 1;
export const TIER_OPERATOR = 2;
export const TIER_OWNER = 3;

type RouteParams = Record<string, string>;
type RouteCtx<P extends RouteParams> = { params: Promise<P> };

export interface ConsoleAuthOptions {
  /** Minimum role tier required (default: any console role, i.e. staff). */
  minTier?: number;
  /** Per-user rate limit. Reads default to 240/min, mutations to 60/min. */
  rateLimit?: { limit: number; windowSeconds: number };
}

type ConsoleHandler<P extends RouteParams> = (
  req: NextRequest,
  principal: ConsolePrincipal,
  ctx: RouteCtx<P>,
) => Promise<Response>;

/**
 * Wrap a console route handler with JWT auth + role-tier enforcement.
 * Handlers receive the verified principal; `principal.shopId` is the ONLY
 * tenant scope they may use.
 */
export function withConsoleAuth<P extends RouteParams = RouteParams>(
  handler: ConsoleHandler<P>,
  opts: ConsoleAuthOptions = {},
) {
  const minTier = opts.minTier ?? TIER_STAFF;
  const rl = opts.rateLimit ?? { limit: 240, windowSeconds: 60 };
  return async (req: NextRequest, ctx: RouteCtx<P>): Promise<Response> => {
    try {
      const container = getContainer();

      // ── 1. Bearer token ──
      const header = req.headers.get('authorization') ?? '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!token) {
        return fail('Missing bearer token', 401, 'UNAUTHORIZED');
      }

      // ── 2. Server-side JWT verification (signed session) ──
      const claims = await container.auth.verifyAccessToken(token);
      if (!claims) {
        return fail('Invalid or expired token', 401, 'UNAUTHORIZED');
      }

      // ── 3. Resolve the authenticated user from the database ──
      const user = await repos.users.findById(claims.sub);
      if (!user) {
        return fail('User no longer exists', 401, 'UNAUTHORIZED');
      }

      // ── 4. Stale-token defense: JWT shop scope must match current membership ──
      if (claims.shopId !== user.shopId) {
        return fail('Token shop scope is stale', 401, 'UNAUTHORIZED');
      }

      // ── 5. Shop scope is REQUIRED for the console (no global console) ──
      if (!user.shopId) {
        return fail('No shop associated with this account', 403, 'FORBIDDEN');
      }

      // ── 6. Role gate ──
      if (!CONSOLE_ROLES.includes(user.role as UserRole) || roleTier(user.role as UserRole) < minTier) {
        return fail(`Role '${user.role}' is not permitted for this action`, 403, 'FORBIDDEN');
      }

      const principal: ConsolePrincipal = {
        userId: user.id,
        shopId: user.shopId,
        role: user.role as UserRole,
        email: user.email,
      };

      // ── 7. Per-user rate limit ──
      try {
        await rateLimit(
          container.cache,
          `console:${principal.userId}:${req.nextUrl.pathname}:${req.method}`,
          rl.limit,
          rl.windowSeconds,
        );
      } catch (cause) {
        if (cause instanceof RateLimitError) {
          return fail('Rate limit exceeded — slow down', 429, 'RATE_LIMITED');
        }
        // Rate-limit infrastructure unavailable — never block on our own
        // infra error (same fail-open posture as the platform limiter).
      }

      return await handler(req, principal, ctx);
    } catch (cause) {
      // Surface auth-infrastructure failures as 500 without leaking internals.
      console.error('[console-auth]', cause);
      return fail('Authentication failed', 500, 'INTERNAL');
    }
  };
}

/** Resolve the console shop row for an authenticated principal (404 if gone). */
export async function requireConsoleShop(principal: ConsolePrincipal) {
  const { db } = await import('@/lib/db');
  const shop = await db.shop.findUnique({ where: { id: principal.shopId } });
  if (!shop) {
    const err = new Error('Shop not found for this account') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  return shop;
}
