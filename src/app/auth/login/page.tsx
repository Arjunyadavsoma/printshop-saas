'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AuthShell, AuthHeader, AuthIllustration, AuthTextField, PasswordField, PrimaryAuthButton, AuthBanner, AuthDivider, AuthLegalLinks } from '@/components/auth/auth-ui';
import { useApiClient } from '@/components/portal/use-api-client';
import { CustomerGoogleButton } from '@/app/profile/clerk-customer-signin';
import { LogIn } from 'lucide-react';

/**
 * SCREEN 5 — Welcome Back / Login (reference image 5).
 *
 * Fully functional against the EXISTING authentication backend:
 *   POST /api/v1/auth/login  { email, password }
 *   → { data: { accessToken, refreshToken, user: { role, email, ... } } }
 *
 * The submit handler is a direct port of the proven /shop/login logic:
 *   - identical request contract,
 *   - identical error surfacing (r.data.error.message),
 *   - identical token persistence via api.setAuth (access + refresh),
 *   - identical role-aware redirect (admin → /admin, owner → /shop/dashboard).
 *
 * Google sign-in: the project's EXISTING customer Google OAuth (Clerk,
 * `CustomerGoogleButton` pattern from /profile) is preserved and restyled
 * to the reference's round social-button look. It only renders when Clerk
 * is configured — no invented providers. Because `useSignIn` requires the
 * mounted <ClerkProvider>, the button is imported dynamically from the
 * profile module and gated the same way the profile page gates it.
 *
 * The success screen (/auth/success) is shown for a moment of delight
 * before the role-based redirect fires — it displays the REAL user email
 * from the API response, never a fabricated state.
 */

interface LoginResponse {
  accessToken?: string;
  refreshToken?: string;
  user?: { id: string; email: string; role: 'owner' | 'staff' | 'admin' | 'customer'; shopId: string | null };
}

export default function AuthLoginPage() {
  const router = useRouter();
  const api = useApiClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showError, setShowError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Clerk gate, hydration-safe edition. `isClerkEnabled()` reads
  // CLERK_SECRET_KEY, which Next never inlines into the client bundle —
  // so on Clerk-configured deploys the server rendered true (Google
  // button present) while the client hydrated false (button removed):
  // a hydration mismatch that a refresh "fixed". The publishable key IS
  // inlined at build time, so checking it here gives the same value on
  // server and client. The provider in layout.tsx mounts on the same
  // publishable-key check, so `useSignIn` inside CustomerGoogleButton
  // always finds a provider.
  const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

  const fieldErrors = (() => {
    const e: { email?: string; password?: string } = {};
    if (showError && !email.trim()) e.email = 'Email is required';
    else if (showError && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) e.email = 'Enter a valid email';
    if (showError && !password) e.password = 'Password is required';
    return e;
  })();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowError(true);
    if (!email.trim() || !password || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return;
    if (submitting) return; // prevent duplicate submissions

    setSubmitting(true);
    setError(null);
    try {
      // ACCOUNT SEPARATION (2026-12-07): this page signs in CUSTOMERS ONLY,
      // via the dedicated customer endpoint. The old form posted to
      // /api/v1/auth/login — the SHOKEEPER endpoint — so a shopkeeper
      // signing in here landed in the shopkeeper portal straight from the
      // consumer app (the "combined accounts" problem). The customer
      // endpoint reads only the CustomerAccount table: shopkeeper
      // credentials simply fail with "Invalid email or password" here, and
      // customer credentials can never open the shopkeeper portal.
      const r = await api.request<{ success?: boolean; data?: LoginResponse; error?: { message?: string } }>(
        'POST',
        '/api/v1/auth/customer/login',
        { body: { email: email.trim(), password } },
      );
      const inner = r.data?.data;
      if (r.status !== 200 || !inner?.accessToken) {
        const msg = r.data?.error?.message ?? 'Login failed — check your email and password.';
        setError(msg);
        return;
      }
      const role = inner.user?.role ?? 'customer';
      api.setAuth(inner.accessToken, inner.refreshToken ?? '', role, inner.user?.email ?? email.trim());

      // Customers land on the consumer home. The consumer page NEVER
      // redirects to /shop/dashboard or /admin — see the separation note
      // above.
      router.replace(`/auth/success?email=${encodeURIComponent(inner.user?.email ?? email.trim())}&role=${role}&next=${encodeURIComponent('/')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error — check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      tone="consumer"
      portal="Customer app"
      panel={{
        eyebrow: 'Customer app',
        illustration: '/auth/login-hero.png',
        illustrationAlt: 'A smartphone surrounded by floating documents and location pins',
        copyright: 'Print anything, pick it up nearby',
      }}
    >
      <AuthIllustration src="/auth/login-hero.png" alt="A smartphone surrounded by floating documents" hideOnDesktop />
      <AuthHeader icon={<LogIn />} title="Welcome Back" subtitle="Sign in to continue with Printelyx." />

      <form className="au-form" onSubmit={submit} noValidate>
        {error && <AuthBanner kind="error">{error}</AuthBanner>}

        <AuthTextField
          label="Email"
          icon="mail"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email ?? null}
        />

        <PasswordField
          label="Password"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldErrors.password ?? null}
        />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12, padding: '2px 0' }}>
          {/* The "Remember me" checkbox was removed: its state was never
              read by submit() — a non-functional control is a UI lie.
              Sessions persist via the stored refresh token either way. */}
          {/* AUTH-1 fix: consumers reset via the CUSTOMER flow
              (/auth/forgot-password → CustomerAccount + CustomerResetToken).
              The old link pointed at /shop/forgot-password, which only
              resets shopkeeper (User-table) passwords — a customer's email
              never matched there, and the anti-enumeration response meant
              the UI claimed a link was sent while nothing ever arrived. */}
          <Link href="/auth/forgot-password" className="au-link">Forgot password?</Link>
        </div>

        <PrimaryAuthButton loading={submitting}>
          {submitting ? 'Signing in…' : 'Sign In'}
        </PrimaryAuthButton>

        {/* Divider only when a social provider actually follows it —
            with Clerk unconfigured it would otherwise dangle. */}
        {clerkEnabled && <AuthDivider label="or continue with" />}

        {/* Google customer sign-in — REAL OAuth (Clerk `signIn.sso`), not a
            navigation link. Defect-9 fix (Feature 6): this used to be a plain
            <a href="/profile?signin=1"> anchor that never started OAuth — the
            customer landed on /profile and had to click Google AGAIN (or saw
            no button at all if a shopkeeper JWT was present).
            CustomerGoogleButton starts `oauth_google` immediately, shows a
            "Connecting…" state while the redirect resolves (Defect-10), and
            surfaces OAuth errors inline. After SSO completes, Clerk lands on
            /profile?clerk=1 where CustomerSessionSync exchanges the session
            for the app's customer JWT. */}
        {clerkEnabled && (
          <CustomerGoogleButton
            className="au-provider-btn"
            alertClassName="au-banner error"
            label="Continue with Google"
          />
        )}

        {/* Dedicated portal entries — compact secondary links (existing
            pages, unchanged). Deliberately lightweight so they never
            compete with the primary Sign In action. */}
        <div className="au-portal-links" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexWrap: 'wrap', padding: '2px 0' }}>
          <span className="au-hint" style={{ padding: 0 }}>Also on Printelyx:</span>
          <Link href="/shop/login" className="au-link">Shopkeeper portal</Link>
          <span className="au-hint" style={{ padding: 0 }} aria-hidden="true">·</span>
          <Link href="/admin/login" className="au-link">Admin login</Link>
        </div>
      </form>

      <div className="au-footer">
        Don&apos;t have an account?{' '}
        <Link href="/auth/signup" className="au-link">Sign up</Link>
      </div>

      {/* Same legal row every other auth surface carries (shop/admin). */}
      <AuthLegalLinks />
    </AuthShell>
  );
}
