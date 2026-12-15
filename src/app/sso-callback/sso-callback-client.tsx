'use client';

import { useEffect, useState } from 'react';
import { useClerk, useUser } from '@clerk/nextjs';
import { AuthShell, AuthHeader } from '@/components/auth/auth-ui';
import { AlertCircle, Clock, ShieldCheck } from 'lucide-react';

/**
 * Hardened OAuth callback.
 *
 * The stock <AuthenticateWithRedirectCallback /> renders nothing and
 * swallows handshake errors — a failed handshake left users on a
 * permanent white screen here (seen live 2026-11-26). This component
 * does the same handshake explicitly so every outcome is visible:
 *
 * - while waiting: a "Signing you in…" state, never a blank page;
 * - success: Clerk navigates to /shop/login?clerk=1 (or the already
 *   signed-in shortcut below fires first);
 * - failure or 15s timeout: an error with a way back to sign in.
 *
 * The redirect URLs are passed explicitly instead of relying on the
 * sign-in attempt's stored redirect — if that attempt is lost (e.g.
 * the browser dropped the attempt cookie on the way back from
 * Google), the callback still knows where to send the user.
 *
 * Two flows share this route: shopkeepers (default — back to
 * /shop/login) and customers (`?for=customer` — back to /profile).
 * The param is read from `window.location.search`, not Next's
 * `useSearchParams`, so no Suspense boundary is needed.
 */
const SHOPKEEPER_AFTER_OAUTH = '/shop/login?clerk=1';
const CUSTOMER_AFTER_OAUTH = '/profile?clerk=1';

export function SsoCallbackClient() {
  const clerk = useClerk();
  const { isSignedIn, isLoaded } = useUser();
  const [error, setError] = useState<string | null>(null);
  // Initialise from the URL ONCE (lazy state initializer — runs on the
  // first client render only) so the customer flow never paints the
  // shopkeeper destination for a frame. window access is guarded for SSR.
  const [afterOAuth, setAfterOAuth] = useState(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('for') === 'customer'
      ? CUSTOMER_AFTER_OAUTH
      : SHOPKEEPER_AFTER_OAUTH,
  );

  useEffect(() => {
    // Re-read on mount too (covers client-side navigations where the
    // lazy initializer already ran against a different URL).
    if (new URLSearchParams(window.location.search).get('for') === 'customer') {
      setAfterOAuth(CUSTOMER_AFTER_OAUTH);
    }
  }, []);

  // The OAuth step already established the session (Google accepted
  // the login) but the handshake stalled: skip it and go straight
  // back — <ClerkSessionSync /> on the login page (or
  // <CustomerSessionSync /> on the profile page) finishes the job.
  useEffect(() => {
    if (isLoaded && isSignedIn) {
      window.location.href = afterOAuth;
    }
  }, [isLoaded, isSignedIn, afterOAuth]);

  useEffect(() => {
    if (!isLoaded || isSignedIn) return;
    let done = false;
    const fail = (message: string) => {
      if (!done) {
        done = true;
        setError(message);
      }
    };
    const timer = window.setTimeout(() => {
      fail('Google sign-in timed out. Please try again.');
    }, 15000);
    void clerk
      .handleRedirectCallback({
        signInForceRedirectUrl: afterOAuth,
        signUpForceRedirectUrl: afterOAuth,
      })
      .catch(() => {
        fail('Google sign-in couldn’t be completed. Please try again.');
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [isLoaded, isSignedIn, clerk, afterOAuth]);

  // Unified auth styling: customer flows get the consumer tone, the
  // (default) shopkeeper flow gets the shop tone.
  const tone = afterOAuth === CUSTOMER_AFTER_OAUTH ? 'consumer' : 'shop';

  if (error) {
    return (
      <AuthShell
        tone={tone}
        portal="Google sign-in"
        panel={{
          eyebrow: tone === 'consumer' ? 'Customer app' : 'For print shops',
          headline: 'Secure Google sign-in for Printelyx.',
          highlights: [
            { icon: ShieldCheck, text: 'If Google keeps failing, email sign-in always works' },
            { icon: Clock, text: 'You can retry Google sign-in at any time' },
          ],
          copyright: 'Secure sign-in',
        }}
      >
        <AuthHeader
          icon={<AlertCircle />}
          title="Google sign-in didn't finish"
          subtitle={error}
        />
        <div className="au-form">
          <a
            href={afterOAuth === CUSTOMER_AFTER_OAUTH ? '/profile' : '/shop/login'}
            className="au-btn"
            style={{ textDecoration: 'none' }}
          >
            Back to sign in
          </a>
        </div>
        <div className="au-pane-foot">Printelyx · Secure Google sign-in</div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      tone={tone}
      portal="Google sign-in"
      panel={{
        eyebrow: tone === 'consumer' ? 'Customer app' : 'For print shops',
        headline: 'Secure Google sign-in for Printelyx.',
        highlights: [
          { icon: Clock, text: 'Finishing your Google sign-in — just a moment' },
          { icon: ShieldCheck, text: 'You will be returned to Printelyx automatically' },
        ],
        copyright: 'Secure sign-in',
      }}
    >
      <AuthHeader
        icon={<Clock />}
        title="Signing you in…"
        subtitle="Finishing your Google sign-in. This only takes a moment."
      />
      <div style={{ display: 'flex', justifyContent: 'center', padding: '20px 0' }} aria-hidden="true">
        <span className="au-spinner dark" />
      </div>
      <div className="au-pane-foot">Printelyx · Secure Google sign-in</div>
    </AuthShell>
  );
}
