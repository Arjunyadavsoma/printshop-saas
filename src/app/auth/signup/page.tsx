'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AuthShell, AuthHeader, AuthPanelPreviewMobile, AuthTextField, PasswordField, PrimaryAuthButton, AuthBanner, AuthDivider, AuthLegalLinks, AuthPasswordChecklist } from '@/components/auth/auth-ui';
import { CustomerGoogleButton } from '@/app/profile/clerk-customer-signin';
import { UserPlus } from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';

/**
 * SCREEN 6 — Get Started / Sign Up (reference image 6).
 *
 * Printelyx has TWO real account flows (both preserved exactly):
 *
 *   1. CUSTOMERS sign up with Google (Clerk) — "Google sign-in IS the
 *      signup" (see /profile/clerk-customer-signin.tsx). This screen
 *      surfaces that existing flow first, restyled to the reference.
 *
 *   2. SHOPKEEPERS register via the existing /shop/register wizard
 *      (POST /api/v1/auth/register creates User + Shop). The form below
 *      validates account fields with the wizard's own rules, then hands
 *      off via sessionStorage prefill — the wizard is unchanged.
 *
 * Customers who want neither can continue without an account (guest
 * ordering via token links — untouched).
 */

/** Same validation rules as the existing /shop/register wizard (step 1). */
function validate(email: string, phone: string, password: string, name: string) {
  const e: Record<string, string> = {};
  if (!name.trim()) e.name = 'Your full name is required';
  if (!email.trim()) e.email = 'Email is required';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) e.email = 'Enter a valid email';
  if (!phone.trim()) e.phone = 'Phone number is required';
  else if (!/^(\+91)?[6-9]\d{9}$/.test(phone.replace(/[\s-]/g, ''))) e.phone = 'Enter a valid Indian mobile (e.g. 98765 43210)';
  if (!password) e.password = 'Password is required';
  else if (password.length < 10) e.password = 'Password must be at least 10 characters';
  else {
    const classes =
      (/[a-z]/.test(password) ? 1 : 0) +
      (/[A-Z]/.test(password) ? 1 : 0) +
      (/[0-9]/.test(password) ? 1 : 0) +
      (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
    if (classes < 2) e.password = 'Password must mix letters with numbers or symbols';
  }
  return e;
}

export default function AuthSignupPage() {
  const router = useRouter();
  const api = useApiClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [terms, setTerms] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Clerk gate, hydration-safe edition — see the login page for the full
  // rationale (publishable-key check only; matches the layout provider).
  const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

  const errors = validate(email, phone, password, name);
  const hasErrors = Object.keys(errors).length > 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShowErrors(true);
    setError(null);
    if (hasErrors) return;
    if (!terms) {
      setError('Please accept the Terms and Conditions to continue.');
      return;
    }
    if (submitting) return;

    setSubmitting(true);
    try {
      // CUSTOMER signup (account separation, 2026-12-07): the dedicated
      // consumer endpoint creates a CustomerAccount row (never a
      // shopkeeper User row), hashes the password server-side, and
      // returns a customer JWT pair so signup completes directly into a
      // signed-in session. Previously this form prefilled the SHOPKEEPER
      // wizard (/shop/register) — combining the two account types.
      const r = await api.request<{
        success?: boolean;
        data?: { accessToken?: string; refreshToken?: string; user?: { id: string; email: string; name: string | null } };
        error?: { message?: string };
      }>(
        'POST',
        '/api/v1/auth/customer/register',
        {
          body: {
            name: name.trim(),
            email: email.trim().toLowerCase(),
            phone: phone.replace(/[\s-]/g, ''),
            password,
          },
        },
      );
      const inner = r.data?.data;
      if ((r.status !== 200 && r.status !== 201) || !inner?.accessToken) {
        const msg = r.data?.error?.message ?? 'Could not create your account — please try again.';
        setError(msg);
        return;
      }
      api.setAuth(inner.accessToken, inner.refreshToken ?? '', 'customer', inner.user?.email ?? email.trim());
      router.replace(`/auth/success?email=${encodeURIComponent(inner.user?.email ?? email.trim())}&role=customer&next=${encodeURIComponent('/')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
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
        // Sprint 3 (plan §5.6): real product surface replaces the AI-3D PNG.
        preview: 'order-tracking',
        copyright: 'Print anything, pick it up nearby',
      }}
    >
      {/* Sprint 3: the mobile brand banner shows the real tracking surface. */}
      <AuthPanelPreviewMobile kind="order-tracking" />
      <AuthHeader icon={<UserPlus />} title="Get Started" subtitle="Create your customer account to order prints and track them in one place." />

      <form className="au-form" onSubmit={submit} noValidate>
        {error && <AuthBanner kind="error">{error}</AuthBanner>}

        {/* Customer signup — REAL Google OAuth (Clerk `signIn.sso`), not a
            navigation link. Defect-9/10 fix (Feature 6): same as the login
            page — this used to be a dead <a href="/profile?signin=1">
            anchor. CustomerGoogleButton starts oauth_google immediately with
            a "Connecting…" state. Google sign-in IS the customer signup —
            Clerk creates the account on first sign-in. */}
        {clerkEnabled && (
          <>
            <CustomerGoogleButton
              className="au-provider-btn"
              alertClassName="au-banner error"
              label="Sign up with Google"
            />
            <AuthDivider label="or sign up with email" />
          </>
        )}

        <AuthTextField
          label="Full name"
          icon="user"
          autoComplete="name"
          placeholder="Your name"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={showErrors ? errors.name ?? null : null}
        />

        <AuthTextField
          label="Email"
          icon="mail"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={showErrors ? errors.email ?? null : null}
        />

        <AuthTextField
          label="Phone number"
          icon="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="98765 43210"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          error={showErrors ? errors.phone ?? null : null}
          hint="Indian mobile — used for order updates"
        />

        <PasswordField
          label="Password"
          autoComplete="new-password"
          placeholder="At least 10 characters, with numbers or symbols"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={showErrors ? errors.password ?? null : null}
        />
        {password.length > 0 && <AuthPasswordChecklist password={password} />}

        <label className="au-check">
          <input
            type="checkbox"
            checked={terms}
            onChange={(e) => setTerms(e.target.checked)}
          />
          <span>
            I agree to the{' '}
            <Link href="/terms" className="au-link">Terms and Conditions</Link>
            {' '}and{' '}
            <Link href="/privacy" className="au-link">Privacy Policy</Link>
          </span>
        </label>

        <PrimaryAuthButton loading={submitting}>
          {submitting ? 'Creating account…' : 'Create customer account'}
        </PrimaryAuthButton>

        <p className="au-hint" style={{ textAlign: 'center', padding: '2px 8px' }}>
          No account needed to print — guest ordering works from any shop QR.
          An account keeps your order history and details handy.
        </p>

        {/* The shopkeeper path — clearly separated from the customer
            signup above. This form previously prefilled /shop/register,
            which combined the two account types into one funnel. */}
        <AuthDivider label="own a print shop?" />
        <Link href="/shop/register" className="au-btn au-btn-light" style={{ textDecoration: 'none' }}>
          Register your print shop (shopkeeper)
        </Link>
      </form>

      <div className="au-footer">
        Already have an account?{' '}
        <Link href="/auth/login" className="au-link">Sign in</Link>
        <br />
        <Link href="/" className="au-link" style={{ fontSize: 13 }}>Continue without an account</Link>
      </div>

      {/* Same legal row every other auth surface carries. */}
      <AuthLegalLinks />
    </AuthShell>
  );
}
