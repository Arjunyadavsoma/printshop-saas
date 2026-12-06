'use client';

import { useEffect, useRef, useState } from 'react';
import { useSignIn, useUser } from '@clerk/nextjs';
import { useApiClient } from '@/components/portal/use-api-client';
import { GoogleMark } from '@/components/clear/provider-marks';

/**
 * Clerk sign-in pieces for the halo login page.
 *
 * These components are only rendered when Clerk is configured
 * (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` set) — the login page gates them.
 * They must live in their own module because `useSignIn` / `useUser`
 * throw when no `<ClerkProvider>` is mounted, and the provider itself
 * is only mounted when Clerk is configured (see `src/app/layout.tsx`).
 */

/* Sibling-provider buttons on the login card are 52px rounded-[10px]
 * bordered rows — this Google button matches them instead of the dark
 * halo pill it was designed for (halo styles fail contrast on white). */
const GOOGLE_PILL_CLASS =
  'flex h-[52px] w-full items-center justify-center gap-2.5 rounded-[10px] border border-[var(--shop-border)] bg-white text-[15px] font-semibold text-[var(--shop-ink)] transition-colors hover:bg-[var(--shop-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--shop-accent)]';

/** "Continue with Google" — real Google OAuth via Clerk (v7 signal API). */
export function ClerkGoogleButton() {
  const { signIn } = useSignIn();
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    if (!signIn) return;
    const { error: ssoError } = await signIn.sso({
      strategy: 'oauth_google',
      // After SSO completes, Clerk lands on /sso-callback, which
      // completes the handshake and sends the user back here, where
      // <ClerkSessionSync /> exchanges the session for the app JWT.
      redirectUrl: '/shop/login?clerk=1',
      // Intermediate callback route. NOTE: this SDK version types
      // `redirectCallbackUrl` as required for signIn.sso(), so the
      // callback page cannot be skipped — instead it is hardened
      // (loading + error states, explicit redirect URLs) so a failed
      // handshake never leaves a blank page.
      redirectCallbackUrl: '/sso-callback',
    });
    if (ssoError) {
      setError(ssoError.message ?? 'Google sign-in failed. Try email instead.');
    }
  };
  return (
    <>
      <button
        type="button"
        disabled={!signIn}
        onClick={() => void start()}
        className={GOOGLE_PILL_CLASS}
      >
        <GoogleMark />
        Continue with Google
      </button>
      {error && (
        <div role="alert" className="mt-4 rounded-[10px] border border-[var(--shop-danger)]/30 bg-[var(--shop-danger)]/5 px-4 py-3 text-[13px] text-[var(--shop-danger)]">
          {error}
        </div>
      )}
    </>
  );
}

/**
 * Completes a Clerk sign-in: after the Google OAuth redirect lands back
 * on `/shop/login`, the Clerk session is live — exchange it (server-side
 * verified) for the app's own JWT pair and redirect by role, exactly
 * like the email+password login does.
 *
 * Runs once per mount when the Clerk user is signed in. If the exchange
 * fails (e.g. the Clerk account has no email), it shows the error inline
 * instead of redirecting — the email form below still works.
 */
export function ClerkSessionSync() {
  const { isSignedIn, isLoaded } = useUser();
  const api = useApiClient();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const tried = useRef(false);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || tried.current) return;
    tried.current = true;
    void (async () => {
      try {
        const r = await api.request<{
          success?: boolean;
          data?: { accessToken: string; refreshToken: string; role: string; email: string; shopId?: string | null; hasShop?: boolean };
          error?: { message?: string };
        }>('POST', '/api/v1/auth/clerk-session', { body: {} });
        const inner = r.data?.data;
        if (r.status !== 200 || !inner?.accessToken) {
          setError(r.data?.error?.message ?? 'Could not finish signing in with Google.');
          return;
        }
        api.setAuth(inner.accessToken, inner.refreshToken ?? '', inner.role ?? 'owner', inner.email ?? '');
        // Route by role: admins go to the platform admin portal, customers
        // to the consumer app, shopkeepers stay on the shop dashboard.
        //
        // Google-sign-in UX fix (2026-12-05): a shopkeeper whose Google
        // account has NO shop yet (first-time Google sign-in — the exchange
        // creates an `owner` row with shopId=null) goes to the register
        // wizard in "finish setup" mode (account step skipped — they're
        // already signed in), NOT to /shop/dashboard. The dashboard calls
        // GET /shops/me which 404s for a shopless owner and used to render
        // a broken "Could not load orders (404)" screen.
        if (inner.role === 'admin') {
          window.location.href = '/admin';
        } else if (inner.role === 'customer') {
          window.location.href = '/';
        } else if (inner.hasShop === false) {
          window.location.href = '/shop/register?mode=finish';
        } else {
          window.location.href = '/shop/dashboard';
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Network error');
      }
    })();
  }, [isLoaded, isSignedIn, api]);

  // Google sent the user back (?clerk=1) but no Clerk session appeared:
  // the OAuth step did not establish a session. Say so plainly instead
  // of leaving the plain sign-in form with no explanation. The 3s delay
  // gives Clerk time to restore a session that is still loading, so a
  // slow (but working) return does not flash a false warning.
  useEffect(() => {
    if (!isLoaded || isSignedIn) return;
    if (!window.location.search.includes('clerk=1')) return;
    const t = window.setTimeout(() => {
      setNotice('Google sign-in didn’t finish — no Google session was found. Please try again.');
    }, 3000);
    return () => window.clearTimeout(t);
  }, [isLoaded, isSignedIn]);

  if (!error && !notice) return null;
  return (
    <div
      role="alert"
      className="mt-4 rounded-[10px] border border-[var(--shop-danger)]/30 bg-[var(--shop-danger)]/5 px-4 py-3 text-[13px] text-[var(--shop-danger)]"
    >
      {error ?? notice}
    </div>
  );
}
