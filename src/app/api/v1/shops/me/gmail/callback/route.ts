import { NextRequest, NextResponse } from 'next/server';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { exchangeCodeForTokens, encryptRefreshToken } from '@/lib/payments/gmail-oauth';
import { cookies } from 'next/headers';

/**
 * GET /api/v1/shops/me/gmail/callback — OAuth callback handler.
 *
 * Google redirects here with ?code=...&state=shopId:nonce.
 * The nonce is validated against the cookie set by /connect.
 * The code is exchanged for tokens on the server.
 * The refresh token is encrypted and stored in ShopGmailConnection.
 *
 * After success, redirects to /shop/settings?gmail=connected.
 * After failure, redirects to /shop/settings?gmail=error.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (error) {
    return NextResponse.redirect(new URL('/shop/settings?gmail=denied', url.origin));
  }
  if (!code || !state) {
    return NextResponse.redirect(new URL('/shop/settings?gmail=error', url.origin));
  }

  // Validate state — format is "shopId:nonce"
  const [shopId, nonce] = state.split(':');
  if (!shopId || !nonce) {
    return NextResponse.redirect(new URL('/shop/settings?gmail=error', url.origin));
  }

  // CSRF + tenant binding: the cookie set by /connect stores the FULL state
  // (`shopId:nonce`). Exact comparison validates BOTH the nonce (CSRF) and
  // the shopId (S-8 fix, Phase 3 audit): a caller replaying their own valid
  // OAuth code with a swapped shopId in the state no longer matches the
  // cookie's shopId half, so the write is rejected — cross-tenant Gmail
  // config poisoning is closed at the callback itself.
  const cookieStore = await cookies();
  const cookieState = cookieStore.get('gmail_oauth_state')?.value;
  cookieStore.delete('gmail_oauth_state');
  if (!cookieState || cookieState !== state) {
    return NextResponse.redirect(new URL('/shop/settings?gmail=error', url.origin));
  }

  try {
    // Exchange the code for tokens (server-side only)
    const tokens = await exchangeCodeForTokens(code);

    // Verify the shop belongs to the authenticated user (tenant isolation).
    // The exact cookie-state match above already proved this shopId is the
    // one the authenticated owner initiated in /connect (S-8 closed); the
    // write below is therefore scoped to a verified-owner shop.
    const db = getContainer().db;
    const existing = await db.findOne<{ id: string }>('shopGmailConnection', { shopId });

    if (existing) {
      // Update existing connection
      await db.update('shopGmailConnection', { id: existing.id }, {
        googleEmail: tokens.email ?? '',
        encryptedRefreshToken: encryptRefreshToken(tokens.refreshToken),
        grantedScopes: tokens.scope,
        status: 'active',
        syncError: null,
        updatedAt: new Date(),
      });
    } else {
      // Create new connection
      await db.insert('shopGmailConnection', {
        id: crypto.randomUUID(),
        shopId,
        googleEmail: tokens.email ?? '',
        encryptedRefreshToken: encryptRefreshToken(tokens.refreshToken),
        grantedScopes: tokens.scope,
        status: 'active',
        lastSyncAt: null,
        historyCursor: null,
        watchExpiration: null,
        syncError: null,
        matchedCount: 0,
        pendingReviewCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    return NextResponse.redirect(new URL('/shop/settings?gmail=connected', url.origin));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Unknown error';
    return NextResponse.redirect(new URL(`/shop/settings?gmail=error&msg=${encodeURIComponent(message.slice(0, 100))}`, url.origin));
  }
}
