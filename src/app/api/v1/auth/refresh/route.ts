import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getContainer } from '@/lib/container';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import {
  readRefreshCookie, setRefreshCookie, clearRefreshCookie, isSameOriginOrAbsent,
} from '@/lib/auth/refresh-cookie';

const RefreshSchema = z.object({ refreshToken: z.string().min(1) });

/** The distinguishable refresh-rotation failure reasons. */
export type RefreshFailureReason = 'invalid' | 'replayed' | 'expired';

/**
 * Map a rotation failure reason to its stable error code (all 401 — the CODE
 * is the contract, never a different status). Exported for unit tests; the
 * messages stay byte-identical to the pre-code responses where they existed.
 */
export function refreshFailureToAppError(reason: RefreshFailureReason): AppError {
  switch (reason) {
    case 'replayed':
      return new AppError(
        'Refresh token was just used by another request (rotation race). Sign in again.',
        'DEVICE_REFRESH_REPLAYED',
        401,
      );
    case 'expired':
      return new AppError(
        'Refresh token is invalid, expired, or already used (expired). Sign in again.',
        'DEVICE_REFRESH_EXPIRED',
        401,
      );
    case 'invalid':
    default:
      // 'invalid' covers unknown / long-consumed / revoked / bad-signature.
      return new AppError(
        'Refresh token is invalid, expired, or already used',
        'DEVICE_REFRESH_INVALID',
        401,
      );
  }
}

/**
 * POST /api/v1/auth/refresh — rotate a single-use refresh token.
 *
 * Token sources (cookie first, body fallback — Phase 5 hardening):
 *   1. HttpOnly `printshop_refresh` cookie (browser sessions). SameSite=Lax
 *      means a cross-site POST never carries it; an explicit same-origin
 *      check is defence in depth.
 *   2. JSON body `{ refreshToken }` (Android native bridge, curl, tests —
 *      byte-identical to the pre-cookie contract).
 *
 * The response JSON still carries BOTH tokens (backward compatible); in
 * cookie mode the new refresh token is ALSO set as an HttpOnly cookie that
 * replaces the consumed one atomically with the rotation.
 *
 * Error codes (2026-12-01 incident follow-up — every failure is still a 401;
 * the CODE is what distinguishes them for triage, never the status):
 *   DEVICE_REFRESH_INVALID  — the token was never issued, was revoked, or its
 *                             signature/claims are wrong. Includes tokens
 *                             consumed long ago (the jti row is gone).
 *   DEVICE_REFRESH_REPLAYED — the token WAS valid and unexpired, but another
 *                             concurrent request consumed it first (the exact
 *                             race PrintEXE's single-flight refresh prevents
 *                             client-side). The winner's rotation is
 *                             authoritative — sign in again if this persists.
 *   DEVICE_REFRESH_EXPIRED  — the token's TTL has passed; sign in again.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  // Cookie mode only: same-origin enforcement (Lax already blocks cross-site
  // POSTs from carrying the cookie — this is layered defence).
  const cookieToken = readRefreshCookie(req);
  if (cookieToken !== null && !isSameOriginOrAbsent(req)) {
    return fail(toAppError(new AppError(
      'Cross-origin refresh rejected',
      'DEVICE_REFRESH_INVALID',
      401,
    )));
  }

  let refreshToken: string;
  if (cookieToken !== null) {
    refreshToken = cookieToken;
  } else {
    const body = RefreshSchema.safeParse(await req.json().catch(() => null));
    if (!body.success) {
      return fail(refreshFailureToAppError('invalid'));
    }
    refreshToken = body.data.refreshToken;
  }
  const usedCookie = cookieToken !== null;

  try {
    const auth = getContainer().auth;
    // The detailed rotation is implemented by the JWT adapter; any other
    // adapter falls back to the pair-or-null contract.
    const outcome = auth instanceof JwtAuthAdapter
      ? await auth.rotateRefreshTokenDetailed(refreshToken)
      : await (async () => {
          const pair = await auth.rotateRefreshToken(refreshToken);
          return pair
            ? { ok: true as const, ...pair }
            : { ok: false as const, reason: 'invalid' as const };
        })();
    if (!outcome.ok) {
      // A cookie that fails rotation is dead state — expire it so the
      // browser's next hydrate doesn't replay it forever.
      if (usedCookie) return clearRefreshCookie(fail(refreshFailureToAppError(outcome.reason)));
      throw refreshFailureToAppError(outcome.reason);
    }

    // ── Admin refresh refusal (2FA enforcement) ──────────────────────
    // Admins authenticate ONLY through the dedicated two-step flow and
    // hold a revocable, HTTP-only cookie session — never a long-lived
    // refresh chain. Any legacy admin refresh token (minted by the removed
    // password-only env-admin login branch) stops working here, so a
    // stolen refresh token cannot outlive the 2FA cutover.
    const claims = await auth.verifyAccessToken(outcome.access);
    if (claims?.role === 'admin') {
      if (usedCookie) clearRefreshCookie(new NextResponse());
      throw new AppError(
        'Refresh token is invalid, expired, or already used',
        'DEVICE_REFRESH_INVALID',
        401,
      );
    }

    const res = ok({ accessToken: outcome.access, refreshToken: outcome.refresh });
    // BE-001: rotation ALWAYS (re-)establishes the HttpOnly cookie —
    // including body-path rotations, which migrates legacy localStorage
    // sessions to cookie carriage on their first refresh after this
    // deploy. Native/non-browser clients ignore cookies harmlessly.
    setRefreshCookie(res, outcome.refresh);
    return res;
  } catch (cause) {
    return fail(toAppError(cause));
  }
}
