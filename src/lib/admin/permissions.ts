/**
 * PRINTELYX platform-admin permission model (Phase D.1).
 *
 * ── Why this module exists ──────────────────────────────────────────────
 * Before Phase D the admin console was a read-only surface gated purely by
 * the JWT role string (`withAuth(['admin'])`): one env-credential identity,
 * full powers, no granularity. Phases E–G add mutating admin operations
 * (plan publishing, coupons, billing ops), so authorization needs the §5
 * matrix of docs/ecosystem/05-ADMIN-UX-SPEC.md: named permissions, a
 * super-admin bypass, and server-side enforcement on every route — NEVER
 * by hiding buttons in the UI.
 *
 * ── Identity model (how an admin is recognised) ────────────────────────
 * The platform admin is the env-credential bootstrap owner: ADMIN_EMAIL +
 * ADMIN_PASSWORD env vars, verified constant-time in
 * POST /api/v1/auth/login. That route CREATES the admin User row on first
 * login (with a random unusable passwordHash — the env password is never
 * persisted) and, since Phase D, ALSO stamps it `isAdmin=true,
 * isSuperAdmin=true` (idempotently — every env login re-asserts the flags,
 * so a row created before this migration self-heals on the next login).
 *
 * Belt-and-braces for pre-migration rows: `isEnvBootstrapAdmin()` below
 * recognises the bootstrap owner by email even when the flags have not been
 * re-stamped yet. This is safe because the ONLY way to authenticate as that
 * email is the env-credential branch of the login route (the row's
 * passwordHash is a random value nobody knows, and registration can only
 * create `owner` rows). The guard additionally persists the missing flags
 * when it sees this case, so the fallback converges to the DB flags.
 *
 * ── Enforcement contract ───────────────────────────────────────────────
 *   withAdminAuth(handler)           — admin ROLE gate only (e.g. reauth).
 *   withAdminPermission(p, handler)  — role gate + permission p; a denial
 *                                      is 403 PERMISSION_DENIED **and** an
 *                                      AuditLog entry (action
 *                                      `admin.permission.denied`) carrying
 *                                      the attempted permission + route.
 *   requireStepUp(req, userId)       — Phase D.2: verifies the
 *                                      `x-stepup-token` header proof for
 *                                      high-risk operations.
 *
 * Error contract (platform envelope):
 *   401 UNAUTHORIZED          missing/invalid/expired token, deleted user,
 *                             stale shop scope (same checks as withAuth)
 *   403 FORBIDDEN             caller is not an admin role
 *   403 PERMISSION_DENIED     admin role OK but lacks the permission
 *   403 STEP_UP_REQUIRED      high-risk op without a fresh step-up proof
 *   403 STEP_UP_UNAVAILABLE   deployment's auth adapter cannot mint proofs
 *                             (fail-closed by design)
 *   429 RATE_LIMITED          per-user rate limit exceeded
 */
import type { NextRequest, NextResponse } from 'next/server';
import type { User } from '@platform/core/domain';
import { AppError, UnauthorizedError, RateLimitError } from '@platform/core/errors';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { rateLimit } from '@/lib/api/rate-limit';
import { fail, toAppError, requestId, logRequest } from '@/lib/api/envelope';
import { resolveAdminSession } from '@/lib/admin-auth/session';

// ── Permission registry ──────────────────────────────────────────────────
//
// The SINGLE source of truth for permission keys. Routes reference keys by
// literal (type-checked against this registry); `adminPermissions` JSON on
// User rows may only contain these keys — `parseAdminPermissions` DROPS
// unknown keys, so a stale/typo'd blob can never grant anything and adding
// a key here is what actually activates it.

/** Risk classification used for UI badges + step-up policy documentation. */
export type AdminPermissionRisk =
  /** View-only access to platform data. */
  | 'read'
  /** Mutates platform data; audited, but no password re-confirmation. */
  | 'write'
  /** The associated operations are high-risk: permission AND a fresh
   * step-up re-auth proof are both required (05-ADMIN-UX-SPEC §5). */
  | 'critical';

export interface AdminPermissionDef {
  /** Registry key — the exact string stored in User.adminPermissions. */
  key: string;
  /** Human label for the admin UI. */
  label: string;
  /** What the permission allows, for tooltips / audit context. */
  description: string;
  risk: AdminPermissionRisk;
}

/** The canonical permission registry (Phase D set; Phases E–G extend). */
export const ADMIN_PERMISSIONS = [
  {
    key: 'plans.read',
    label: 'View plan catalogue',
    description: 'Read the subscription plan catalogue: plans, published versions and the price book (Phase E).',
    risk: 'read',
  },
  {
    key: 'plans.write',
    label: 'Manage plans',
    description: 'Create/edit/duplicate subscription plans. Publishing a plan is a high-risk action and additionally requires step-up re-auth.',
    risk: 'critical',
  },
  {
    key: 'coupons.read',
    label: 'View coupons & campaigns',
    description: 'Read the promotions surface: coupons, campaigns, redemption stats and shop contracts (Phase F).',
    risk: 'read',
  },
  {
    key: 'coupons.write',
    label: 'Manage coupons & campaigns',
    description: 'Create/edit/enable/disable coupons and promotion campaigns (Phase F). Activating a campaign is a high-risk action and additionally requires step-up re-auth.',
    risk: 'write',
  },
  {
    key: 'campaigns.read',
    label: 'View promotion campaigns',
    description: 'Read promotion campaigns (auto discounts, coupon campaigns) with redemption counters (Phase F).',
    risk: 'read',
  },
  {
    key: 'campaigns.write',
    label: 'Manage promotion campaigns',
    description: 'Create/edit promotion campaigns; flip status (activate/pause/end). ACTIVATION (draft/paused → active) is high-risk and requires step-up re-auth; pausing is deliberately frictionless (instant-kill rollback switch).',
    risk: 'write',
  },
  {
    key: 'contracts.read',
    label: 'View shop contracts',
    description: 'Read shop-specific pricing contracts (custom negotiated prices per shop, Phase F).',
    risk: 'read',
  },
  {
    key: 'contracts.write',
    label: 'Manage shop contracts',
    description: 'Create/replace/end shop-specific price contracts — high-risk (rewrites a shop’s price of record), requires step-up re-auth and a mandatory commercial note (Phase F).',
    risk: 'critical',
  },
  {
    key: 'shops.write',
    label: 'Manage shops & offers',
    description: 'Cross-shop commercial controls: shop offers, private pricing, entitlement overrides — every grant requires a reason (Phase F).',
    risk: 'write',
  },
  {
    key: 'users.read',
    label: 'View users & roles',
    description: 'List platform users, their roles, shop membership, and admin permission grants.',
    risk: 'read',
  },
  {
    key: 'users.write',
    label: 'Manage users & admins',
    description: 'Change user roles / admin permission grants (super-admin only in v1).',
    risk: 'write',
  },
  {
    key: 'billing.write',
    label: 'Billing operations',
    description: 'Suspend/resume subscriptions, process refunds — high-risk, requires step-up re-auth (Phase G).',
    risk: 'critical',
  },
  {
    key: 'subscriptions.read',
    label: 'View subscribers',
    description: 'Read the subscriber surface: ShopSubscription rows with shop, plan, status, period, provider, amount and payment counts; confirm prepaid payments (that action additionally requires billing.write + step-up) (Phase G).',
    risk: 'read',
  },
  {
    key: 'analytics.read',
    label: 'View analytics',
    description: 'Platform-wide analytics dashboards (orders, shops, subscription metrics).',
    risk: 'read',
  },
  {
    key: 'audit.read',
    label: 'View audit log',
    description: 'Read the platform audit trail (all shops, all admin actions).',
    risk: 'read',
  },
  {
    key: 'fleet.read',
    label: 'View device & printer fleet',
    description: 'Cross-shop fleet views: print agents with presence tiers, printers with config-ack state.',
    risk: 'read',
  },
  {
    key: 'settings.read',
    label: 'View platform settings',
    description: 'Read platform key-value settings (feature flags, rollout switches).',
    risk: 'read',
  },
  {
    key: 'settings.write',
    label: 'Manage platform settings',
    description: 'Create/update platform key-value settings such as SUBSCRIPTIONS_ENABLED (Phase E feature flags).',
    risk: 'write',
  },
] as const satisfies readonly AdminPermissionDef[];

/** Union of every registry key — the type routes check against. */
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number]['key'];

const PERMISSION_KEYS: ReadonlySet<string> = new Set(ADMIN_PERMISSIONS.map((p) => p.key));

/** Lookup a registry definition (label/risk) for UI rendering or audit
 * context — returns undefined for unknown keys. */
export function permissionDef(key: string): AdminPermissionDef | undefined {
  return ADMIN_PERMISSIONS.find((p) => p.key === key);
}

// ── Permission parsing + checks ─────────────────────────────────────────

/**
 * Parse the `adminPermissions` JSON column FAIL-CLOSED: `null` (no
 * permissions), a non-array, non-string entries, and UNKNOWN keys all
 * resolve to nothing. Unknown keys are dropped rather than preserved so a
 * typo or a stale key from a rolled-back registry can never silently
 * authorize a route that later re-introduces that key.
 */
export function parseAdminPermissions(raw: string | null | undefined): AdminPermission[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (k): k is AdminPermission => typeof k === 'string' && PERMISSION_KEYS.has(k),
    );
  } catch {
    // Corrupt JSON grants nothing.
    return [];
  }
}

/**
 * Is this user the env-credential bootstrap owner (ADMIN_EMAIL)?
 *
 * Only the login route's env branch can authenticate this email — the row's
 * passwordHash is a random value nobody knows, and normal registration only
 * creates `owner` rows — so "role=admin + email=ADMIN_EMAIL" is equivalent
 * to "this row IS the super-admin", even before the D.1 flags were stamped.
 * See the module header for the full argument.
 */
export function isEnvBootstrapAdmin(user: Pick<User, 'role' | 'email'>): boolean {
  const adminEmail = process.env.ADMIN_EMAIL;
  if (!adminEmail) return false;
  if (user.role !== 'admin') return false;
  return user.email.toLowerCase() === adminEmail.toLowerCase();
}

/** Does the user hold a specific admin permission? Super-admin bypasses. */
export function hasPermission(user: User, perm: AdminPermission): boolean {
  // Super-admin bypass: explicit flag, or the env-credential bootstrap owner
  // (covers rows created before the D.1 columns existed — the login route
  // re-stamps the flags, but a long-lived refresh session may outlive that).
  if (user.isSuperAdmin === true) return true;
  if (isEnvBootstrapAdmin(user)) return true;
  // A user that is not an admin AT ALL cannot hold permissions. (role=
  // 'admin' rows without isAdmin=true are pre-migration bootstrap rows,
  // handled above; future non-super admins must set isAdmin explicitly.)
  if (user.isAdmin !== true) return false;
  return parseAdminPermissions(user.adminPermissions).includes(perm);
}

/**
 * The user's effective permission set for display: `'all'` for super-admins
 * (they bypass checks — listing keys would understate their powers),
 * otherwise the parsed registry keys.
 */
export function effectivePermissions(user: User): AdminPermission[] | 'all' {
  if (user.isSuperAdmin === true || isEnvBootstrapAdmin(user)) return 'all';
  if (user.isAdmin !== true) return [];
  return parseAdminPermissions(user.adminPermissions);
}

/**
 * Serialize a permission list for the User.adminPermissions column.
 * Round-trips with parseAdminPermissions; unknown keys are rejected so the
 * column can only ever contain registry keys.
 */
export function stringifyAdminPermissions(perms: AdminPermission[]): string | null {
  const known = perms.filter((p) => PERMISSION_KEYS.has(p));
  return known.length > 0 ? JSON.stringify(known) : null;
}

// ── Route guard ─────────────────────────────────────────────────────────

/** The verified platform-admin principal (shop-less by definition). */
export interface AdminPrincipal {
  userId: string;
  email: string;
  role: 'admin';
  /** The full resolved user row (carries isAdmin/isSuperAdmin/permissions). */
  user: User;
}

type RouteParams = Record<string, string>;
type RouteCtx<P extends RouteParams> = { params: Promise<P> };
type AdminHandler<P extends RouteParams> = (
  req: NextRequest,
  principal: AdminPrincipal,
  ctx: RouteCtx<P>,
) => Promise<NextResponse>;

export interface AdminAuthOptions {
  /** Per-user rate limit. Reads default to 240/min, mutations to 60/min
   * (same posture as the operator-console guard). */
  rateLimit?: { limit: number; windowSeconds: number };
}

/** Log + envelope an error the same way withAuth does (request-id header). */
function envelopeError(
  req: NextRequest,
  container: ReturnType<typeof getContainer> | null,
  cause: unknown,
): NextResponse {
  const res = fail(toAppError(cause));
  const rid = requestId(req);
  if (container) {
    logRequest(container.logger, req.method, req.nextUrl.pathname, res.status, 0, rid);
  }
  try { res.headers.set('x-request-id', rid); } catch { /* immutable in some cases */ }
  return res;
}

/** Time + log a handler call, envelope any throw (mirrors withAuth's `timed`
 * so permission/step-up errors thrown INSIDE handlers still get logged and
 * return the standard envelope). */
async function timedAdmin(
  req: NextRequest,
  container: ReturnType<typeof getContainer>,
  fn: () => Promise<NextResponse>,
): Promise<NextResponse> {
  const rid = requestId(req);
  const path = req.nextUrl.pathname;
  const start = Date.now();
  let res: NextResponse;
  try {
    res = await fn();
  } catch (cause) {
    res = fail(toAppError(cause));
  }
  logRequest(container.logger, req.method, path, res.status, Date.now() - start, rid);
  try { res.headers.set('x-request-id', rid); } catch { /* immutable in some cases */ }
  return res;
}

/**
 * The shared auth core: bearer verification → user resolution → stale-token
 * defense → admin role gate → (optional) permission check with audit-on-
 * denial → per-user rate limit. `perm: null` skips the permission check
 * (role gate only) for routes where re-proving the password is itself the
 * authorization (the reauth endpoint).
 */
function withAdminGate<P extends RouteParams = RouteParams>(
  perm: AdminPermission | null,
  handler: AdminHandler<P>,
  opts: AdminAuthOptions = {},
) {
  return async (req: NextRequest, ctx: RouteCtx<P>): Promise<NextResponse> => {
    // Container build can THROW in production (fail-fast env validation).
    // Acquire inside the try so those failures return the standard JSON
    // envelope instead of a bare 500 (same reason as withAuth).
    let container: ReturnType<typeof getContainer> | null = null;
    try {
      container = getContainer();

      // ── 1. Credential resolution: Bearer token OR admin session cookie ──
      // Admins authenticated through the 2FA flow hold a signed, HTTP-only
      // session cookie (src/lib/admin-auth/session.ts) — that is now the
      // PRIMARY admin credential. A Bearer JWT is still accepted for
      // compatibility, but no new password-only admin JWT can be minted
      // (the env-admin branch was removed from /api/v1/auth/login and the
      // refresh route refuses admin roles).
      let user: User | null = null;

      const header = req.headers.get('authorization') ?? '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';

      if (token) {
        // ── 2. Server-side JWT verification ──
        const claims = await container.auth.verifyAccessToken(token);
        if (claims) {
          if (claims.role !== 'admin') {
            throw new AppError(`Role '${claims.role}' is not permitted`, 'FORBIDDEN', 403);
          }
          const byToken = await repos.users.findById(claims.sub);
          if (byToken) {
            // ── Stale-token defense (admin shopId is always null) ──
            if (claims.shopId !== byToken.shopId) {
              throw new UnauthorizedError('Token shop scope is stale');
            }
            user = byToken;
          }
        }
      }

      if (!user) {
        // ── 2b. Admin session cookie (fully authenticated 2FA session) ──
        // resolveAdminSession verifies: signature + expiry, DB revocation,
        // live admin user row, and (for mutations) the Origin/Referer CSRF
        // check. Returns null for ANY failure.
        const principal = await resolveAdminSession(req);
        if (principal) user = principal.user;
      }

      if (!user) {
        throw new UnauthorizedError('Missing or invalid admin credentials');
      }

      // ── 5. Admin role gate on the CURRENT row (the JWT said admin, but
      // the row may have been demoted since issuance) ──
      if (user.role !== 'admin') {
        throw new AppError('This account is no longer a platform admin', 'FORBIDDEN', 403);
      }

      // ── 6. Self-heal the bootstrap flags ──
      // A row created before Phase D has isAdmin=false until the next env
      // login re-stamps it. Refresh-token rotation keeps sessions alive for
      // up to 30 days WITHOUT re-running the env login branch, so waiting
      // for a re-login could lock the bootstrap owner out of the new
      // permission-gated routes for weeks. When we can PROVE the row is the
      // bootstrap owner (isEnvBootstrapAdmin — see module header), persist
      // the flags once, best-effort (a failed write falls back to the
      // in-memory bypass above, so this never blocks the request).
      if (isEnvBootstrapAdmin(user) && user.isSuperAdmin !== true) {
        try {
          await repos.users.update(user.id, { isAdmin: true, isSuperAdmin: true });
          user.isAdmin = true;
          user.isSuperAdmin = true;
        } catch {
          // Best-effort only — the isEnvBootstrapAdmin bypass in
          // hasPermission keeps this request authorised regardless.
        }
      }

      // ── 7. Permission check (audited on denial) ──
      if (perm !== null && !hasPermission(user, perm)) {
        // D.4: EVERY permission denial is an audit event with the attempted
        // permission + route, so an admin probing beyond their grants leaves
        // a trail. AuditLogRepository.log never throws (best-effort by
        // design) — a broken audit sink must not turn a denial into a 500.
        await repos.audit.log({
          shopId: null,
          userId: user.id,
          action: 'admin.permission.denied',
          entityType: 'permission',
          entityId: perm,
          metadata: {
            permission: perm,
            route: req.nextUrl.pathname,
            method: req.method,
            email: user.email,
          },
          ip: req.headers.get('x-forwarded-for') ?? null,
        });
        throw new AppError(
          `Missing admin permission '${perm}' for ${req.method} ${req.nextUrl.pathname}`,
          'PERMISSION_DENIED',
          403,
          { permission: perm, route: req.nextUrl.pathname },
        );
      }

      const principal: AdminPrincipal = {
        userId: user.id,
        email: user.email,
        role: 'admin',
        user,
      };

      // ── 8. Per-user rate limit ──
      // Mutations are tighter than reads (same split as the console guard).
      // Infrastructure failures fail OPEN (never block on our own limiter
      // being down) — identical posture to withConsoleAuth.
      const isMutation = req.method !== 'GET' && req.method !== 'HEAD';
      const rl = opts.rateLimit ??
        (isMutation
          ? { limit: 60, windowSeconds: 60 }
          : { limit: 240, windowSeconds: 60 });
      try {
        await rateLimit(
          container.cache,
          `admin:${principal.userId}:${req.nextUrl.pathname}:${req.method}`,
          rl.limit,
          rl.windowSeconds,
        );
      } catch (cause) {
        if (cause instanceof RateLimitError) throw cause;
        // Limiter unavailable — fail open (see comment above).
      }

      return await timedAdmin(req, container, () => handler(req, principal, ctx));
    } catch (cause) {
      return envelopeError(req, container, cause);
    }
  };
}

/**
 * Wrap an admin route handler with the admin ROLE gate only (no permission
 * check). Use only where re-proving identity is the authorization itself
 * (the step-up reauth endpoint) — everything else should declare a
 * permission via withAdminPermission.
 */
export function withAdminAuth<P extends RouteParams = RouteParams>(
  handler: AdminHandler<P>,
  opts?: AdminAuthOptions,
) {
  return withAdminGate<P>(null, handler, opts);
}

/**
 * Wrap an admin route handler with the admin role gate AND a permission
 * check from the registry. Denials are 403 PERMISSION_DENIED and write an
 * `admin.permission.denied` audit entry (D.4).
 */
export function withAdminPermission<P extends RouteParams = RouteParams>(
  perm: AdminPermission,
  handler: AdminHandler<P>,
  opts?: AdminAuthOptions,
) {
  return withAdminGate<P>(perm, handler, opts);
}

// ── Step-up re-auth (Phase D.2) ─────────────────────────────────────────

/** Header high-risk routes read the step-up proof from. */
export const STEPUP_HEADER = 'x-stepup-token';

/**
 * Verify a fresh step-up proof for a specific admin. High-risk operations
 * (Phase E plan publish, destructive admin ops) call this AFTER their
 * permission check. Throws a 403 AppError on any failure:
 *
 *   STEP_UP_REQUIRED     no/invalid/expired token, or a token minted for a
 *                        DIFFERENT admin (sub binding — a step-up proof is
 *                        personal, never transferable)
 *   STEP_UP_UNAVAILABLE  this deployment's auth adapter cannot verify
 *                        step-up tokens — fail-closed: a missing capability
 *                        must never degrade into "skip the check"
 *
 * Returns the verified claims on success (callers may log `exp`).
 */
export async function requireStepUp(
  req: NextRequest,
  adminUserId: string,
): Promise<{ sub: string; exp: number }> {
  const token = req.headers.get(STEPUP_HEADER);
  if (!token) {
    throw new AppError(
      'Step-up re-authentication required: re-enter your password (POST /api/v1/admin/reauth) and retry with the x-stepup-token header.',
      'STEP_UP_REQUIRED',
      403,
    );
  }
  const auth = getContainer().auth;
  if (typeof auth.verifyAdminStepUpToken !== 'function') {
    throw new AppError(
      'Step-up re-authentication is not available on this deployment — high-risk operations are disabled.',
      'STEP_UP_UNAVAILABLE',
      403,
    );
  }
  const claims = await auth.verifyAdminStepUpToken(token);
  if (!claims) {
    throw new AppError(
      'Step-up proof is invalid or expired — re-enter your password and retry.',
      'STEP_UP_REQUIRED',
      403,
    );
  }
  // Bind the proof to THIS admin: a token minted for another principal
  // (e.g. another admin's reauth) must not authorise this one.
  if (claims.sub !== adminUserId || claims.role !== 'admin') {
    throw new AppError(
      'Step-up proof does not belong to this account.',
      'STEP_UP_REQUIRED',
      403,
    );
  }
  return { sub: claims.sub, exp: claims.exp };
}
