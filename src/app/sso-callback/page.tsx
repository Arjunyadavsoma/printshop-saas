import Link from 'next/link';
import { isClerkEnabled } from '@/lib/clerk';
import { SsoCallbackClient } from './sso-callback-client';

/**
 * /sso-callback — intermediate route for Clerk's custom OAuth flow.
 *
 * The sign-in page's Google button calls `signIn.sso()` with
 * `redirectCallbackUrl: '/sso-callback'`; Clerk redirects here after
 * Google, the handshake completes, and Clerk then sends the user to
 * `redirectUrl` (`/shop/login?clerk=1`), where <ClerkSessionSync />
 * exchanges the Clerk session for the app JWT.
 *
 * Two guards, both load-bearing:
 *
 * 1. `dynamic = 'force-dynamic'` — this page must never be statically
 *    prerendered at build time. The callback reads the live OAuth
 *    redirect (search params + Clerk session), so prerendering it has
 *    nothing to render and fails the build.
 *
 * 2. Clerk-enabled check — the callback calls Clerk hooks that throw
 *    without a <ClerkProvider> mounted. The root layout mounts the
 *    provider only when Clerk keys are set, so with keys unset (e.g. a
 *    fresh deploy before the Clerk account exists) this page renders
 *    an honest "not set up yet" message instead of crashing.
 *
 * The callback itself is <SsoCallbackClient /> (not the stock
 * <AuthenticateWithRedirectCallback />): the stock component renders
 * nothing and swallows handshake errors, which left users on a
 * permanent white screen here (seen live 2026-11-26). The client
 * component shows a loading state, passes explicit redirect URLs,
 * and shows an error with a way back if the handshake fails or times
 * out.
 */
export const dynamic = 'force-dynamic';

export default function SsoCallbackPage() {
  if (!isClerkEnabled()) {
    return (
      <div data-auth data-tone="shop" className="au-screen safe">
        <div className="au-form-pane au-pane-solo">
          <div className="au-col" style={{ justifyContent: 'center', textAlign: 'center' }}>
            <div className="au-brand" style={{ justifyContent: 'center', paddingTop: 0 }}>
              <span className="au-brand-mark" aria-hidden="true">P</span>
              <div>
                <p className="au-brand-name">Printelyx</p>
                <p className="au-brand-portal">Google sign-in</p>
              </div>
            </div>
            <div className="au-header" style={{ paddingTop: 24 }}>
              <h1>Google sign-in isn&rsquo;t set up yet</h1>
              <p>
                Printelyx signs shops in with email for now. Use the email sign-in on
                the login page instead.
              </p>
            </div>
            <div className="au-form" style={{ paddingTop: 28 }}>
              <Link href="/shop/login" className="au-btn" style={{ textDecoration: 'none' }}>
                Back to sign in
              </Link>
            </div>
            <div className="au-pane-foot">Printelyx · Secure sign-in</div>
          </div>
        </div>
      </div>
    );
  }
  return <SsoCallbackClient />;
}
