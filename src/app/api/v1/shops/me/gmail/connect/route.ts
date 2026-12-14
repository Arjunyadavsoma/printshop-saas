import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { isGmailOAuthConfigured, buildAuthUrl, generateState } from '@/lib/payments/gmail-oauth';
import { cookies } from 'next/headers';

/**
 * GET /api/v1/shops/me/gmail/connect — redirects to Google OAuth consent.
 * The shopkeeper is redirected to Google's consent screen. After consent,
 * Google redirects back to /gmail/callback with the authorization code.
 *
 * State validation: a random nonce is stored in a short-lived cookie and
 * embedded in the state parameter. The callback validates both to prevent CSRF.
 */
export const GET = withAuth(async (_req, _ctx, principal) => {
  if (!isGmailOAuthConfigured()) {
    return NextResponse.json(
      { error: 'Google OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.' },
      { status: 503 },
    );
  }
  const shop = await repos.shops.getByOwner(principal.userId);
  const nonce = generateState();
  // S-8 fix (Phase 3 audit): the cookie stores the FULL state value
  // (`shopId:nonce`) — not just the nonce — so the callback can verify the
  // shopId in the returned state against the shop this authenticated owner
  // initiated the flow for. With a nonce-only cookie, an attacker who holds a
  // valid OAuth code for their own Google account could invoke the callback
  // directly with state=`<other-shopId>:<their-nonce>` and write their
  // (attacker-controlled) Gmail credentials into another shop's connection —
  // cross-tenant config poisoning. The exact-match check below makes that
  // replay fail because the cookie's shopId half cannot be swapped.
  const state = `${shop.id}:${nonce}`;
  // buildAuthUrl prepends the shopId itself (`${shopId}:${state}`), so the
  // nonce alone is passed here; the resulting URL state equals `shopId:nonce`
  // which is exactly what the cookie stores.
  const authUrl = buildAuthUrl(nonce, shop.id);
  // Store the state in a short-lived cookie (10 min) for CSRF protection.
  const cookieStore = await cookies();
  cookieStore.set('gmail_oauth_state', state, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  });
  return NextResponse.redirect(authUrl);
}, ['owner']);
