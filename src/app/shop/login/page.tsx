'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApiClient } from '@/components/portal/use-api-client';
import { GoogleMark } from '@/components/clear/provider-marks';
import { ClerkGoogleButton, ClerkSessionSync } from './clerk-signin';
import {
  AuthShell, AuthHeader, AuthTextField, PasswordField, PrimaryAuthButton,
  AuthBanner, AuthDivider, ProviderButton,
} from '@/components/auth/auth-ui';
import { Store, Mail, UserPlus, ArrowRight, ShieldCheck } from 'lucide-react';

interface LoginResponse {
  accessToken?: string;
  refreshToken?: string;
  user?: { id: string; email: string; role: 'owner' | 'staff' | 'admin'; shopId: string | null };
}

const DEMO_ACCOUNTS: { email: string; label: string }[] = process.env.NODE_ENV === 'production' ? [] : [
  { email: 'owner@quickprint.demo', label: 'QuickPrint Demo Shop' },
  { email: 'owner@copycenter.demo', label: 'CopyCenter' },
  { email: 'owner@prinithub.demo', label: 'PrintHub Express' },
  { email: 'admin@printshop.demo', label: 'Platform Admin' },
];

/**
 * /shop/login — shopkeeper entry screen.
 *
 * v2: renders the platform's UNIFIED auth system (AuthShell, tone=shop)
 * — the same shell, inputs, buttons and split layout as the customer
 * and admin auth pages. The shopkeeper identity is kept through the
 * violet accent (#5B4BC4) and the shopkeeper brand panel.
 *
 * Logic is unchanged: Google (real Clerk OAuth when configured, else an
 * honest "Soon" button), email (real POST /api/v1/auth/login → JWT,
 * role-based redirect), and the dev-only demo account quick-fill. All
 * auth is real — nothing is mocked.
 */
export default function ShopLoginPage() {
  const api = useApiClient();
  // Clerk (Google OAuth) lights up only when its publishable key is set.
  const clerkEnabled = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [unavailableNote, setUnavailableNote] = useState<'google' | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const r = await api.request<{ success?: boolean; data?: LoginResponse; error?: { message?: string } }>(
        'POST',
        '/api/v1/auth/login',
        { body: { email, password } },
      );
      const inner = r.data?.data;
      if (r.status !== 200 || !inner?.accessToken) {
        const msg = r.data?.error?.message ?? 'Login failed — check your email and password.';
        setError(msg);
        return;
      }
      const accessToken = inner.accessToken;
      const refreshToken = inner.refreshToken ?? '';
      const role = inner.user?.role ?? 'owner';
      const emailVal = inner.user?.email ?? email;
      api.setAuth(accessToken, refreshToken, role, emailVal);

      // Route by role: admins go to the platform admin portal; owners stay here.
      if (role === 'admin') {
        window.location.href = '/admin';
      } else {
        window.location.href = '/shop/dashboard';
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demo: { email: string }) => {
    setEmail(demo.email);
    setPassword('');
    setError(null);
    setEmailOpen(true);
  };

  const openEmail = () => {
    setEmailOpen(true);
    setUnavailableNote(null);
  };

  return (
    <AuthShell
      tone="shop"
      portal="For print shops"
      panel={{
        eyebrow: 'For print shops',
        headline: 'Run your print shop from one place.',
        highlights: [
          { icon: Store, text: 'Orders, print jobs and UPI payments in one queue' },
          { icon: ShieldCheck, text: '0% commission on orders — customers pay you directly (shop plans may apply)' },
          { icon: ArrowRight, text: 'Live in four quick steps, no credit card' },
        ],
        copyright: 'For print shops',
      }}
    >
      <AuthHeader
        icon={<Store />}
        title="Sign in to your shop"
        subtitle="Manage orders, print jobs and payments."
      />

      {/* Error banner — top of the form area. */}
      {error && (
        <div className="au-form">
          <AuthBanner kind="error">{error}</AuthBanner>
        </div>
      )}

      {/* Honest note for the not-yet-available provider. */}
      {unavailableNote && (
        <div className="au-form">
          <AuthBanner kind="info">
            Google sign-in isn&apos;t available yet — Printelyx signs shops in with email
            for now. Use{' '}
            <button
              type="button"
              onClick={openEmail}
              className="au-link"
              style={{ display: 'inline', padding: 0 }}
            >
              Continue with email
            </button>{' '}
            below.
          </AuthBanner>
        </div>
      )}

      {/* Provider entry points — stacked full-width rows */}
      <div className="au-form" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {clerkEnabled ? (
          <ClerkGoogleButton />
        ) : (
          <ProviderButton
            icon={<GoogleMark />}
            badge="Soon"
            onClick={() => setUnavailableNote('google')}
          >
            Continue with Google
          </ProviderButton>
        )}
        {clerkEnabled && <ClerkSessionSync />}
        <ProviderButton
          icon={<Mail className="size-5" aria-hidden="true" />}
          onClick={openEmail}
          aria-expanded={emailOpen}
        >
          Continue with email
        </ProviderButton>
      </div>

      {/* Real email sign-in form — expands in place. */}
      {emailOpen && (
        <form onSubmit={submit} className="au-form" style={{ paddingTop: 4 }} noValidate={false}>
          <AuthTextField
            label="Email"
            icon="mail"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            disabled={submitting}
          />
          <PasswordField
            label="Password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            disabled={submitting}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Link href="/shop/forgot-password" className="au-link">Forgot password?</Link>
          </div>
          <PrimaryAuthButton loading={submitting} style={{ marginTop: 4 }}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </PrimaryAuthButton>
        </form>
      )}

      {/* Create Shop Account CTA */}
      <div className="au-form" style={{ paddingTop: 14 }}>
        <AuthDivider label="Don't have a shop account?" />
        <Link href="/shop/register" className="au-btn au-btn-light" style={{ textDecoration: 'none' }}>
          <UserPlus className="size-4" aria-hidden="true" />
          Create Shop Account
        </Link>
        <p className="au-hint" style={{ textAlign: 'center' }}>
          Set up your print shop in minutes — 0% commission on orders (a shop subscription may apply)
          directly via UPI.
        </p>
      </div>

      {/* Demo accounts — only visible in development (not production) */}
      {process.env.NODE_ENV !== 'production' && DEMO_ACCOUNTS.length > 0 && (
        <div className="au-demo" style={{ marginTop: 18 }}>
          <p className="au-demo-title">
            <ShieldCheck aria-hidden="true" />
            Demo accounts (dev only)
          </p>
          <p className="au-hint" style={{ marginTop: 6, lineHeight: 1.5 }}>
            Tap any account to fill the email. Type the demo password manually — it&apos;s in the
            project README.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => fillDemo(acc)}
                className="au-demo-row"
              >
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span className="l1">{acc.label}</span>
                  <span className="l2">{acc.email}</span>
                </span>
                <ArrowRight aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="au-footer">
        Customer?{' '}
        <Link href="/" className="au-link">Open the customer app</Link>
        <br />
        Platform admin?{' '}
        <Link href="/admin/login" className="au-link">Admin login</Link>
        <br />
        <span style={{ fontSize: 12 }}>
          <Link href="/privacy" className="au-link">Privacy</Link>
          {' · '}
          <Link href="/terms" className="au-link">Terms</Link>
        </span>
      </div>
    </AuthShell>
  );
}
