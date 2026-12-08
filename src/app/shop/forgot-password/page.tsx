'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MailCheck, KeyRound, ArrowLeft } from 'lucide-react';
import {
  AuthShell, AuthHeader, AuthTextField, PrimaryAuthButton, AuthBanner,
} from '@/components/auth/auth-ui';

/**
 * /shop/forgot-password — the email-entry step of the password-reset flow.
 *
 * v2: renders the platform's UNIFIED auth system (AuthShell, tone=shop).
 * Logic is unchanged:
 *
 * The page ALWAYS shows the "if your email exists, a reset link has been
 * sent" success message after submit, regardless of whether the email
 * matched a real account. This matches the server's anti-enumeration
 * behaviour (see /api/v1/auth/forgot-password/route.ts) — we don't want to
 * leak which emails are registered.
 *
 * In dev, the StubEmailAdapter captures the email to memory (visible in the
 * server logs) rather than actually sending it. The reset URL is logged —
 * copy it into the browser to test the reset-password page. In production
 * with a real email adapter, the link arrives in the user's inbox.
 */
export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      // The endpoint always returns 200 (anti-enumeration). We don't need to
      // branch on the response — the success UI is shown unconditionally.
      await fetch('/api/v1/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error — please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      tone="shop"
      portal="For print shops"
      panel={{
        eyebrow: 'For print shops',
        headline: 'Secure password recovery.',
        highlights: [
          { icon: KeyRound, text: 'Reset links are single-use and expire in 15 minutes' },
          { icon: MailCheck, text: 'Works entirely over email — no phone or OTP needed' },
        ],
        copyright: 'For print shops',
      }}
    >
      <AuthHeader
        icon={<KeyRound />}
        title="Reset your password"
        subtitle="Enter your shop account email and we'll send you a link to choose a new password. The link lasts 15 minutes and can only be used once."
      />

      {submitted ? (
        <div className="au-form">
          <AuthBanner kind="success">
            <strong>Check your email.</strong> If an account exists for{' '}
            <strong>{email}</strong>, you&apos;ll receive a reset link within a few
            minutes. The link expires in 15 minutes.
          </AuthBanner>
          <p className="au-hint" style={{ lineHeight: 1.6 }}>
            Didn&apos;t get the email? Check your spam and promotions folders — the link
            expires 15 minutes after it is sent. If it still hasn&apos;t arrived after a
            few minutes, you can request a new one (up to 5 requests every 15 minutes), then{' '}
            <button
              type="button"
              onClick={() => setSubmitted(false)}
              className="au-link"
              style={{ display: 'inline', padding: 0 }}
            >
              try again
            </button>
            .
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="au-form" noValidate={false}>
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
            required
            disabled={submitting}
            autoFocus
          />

          <PrimaryAuthButton loading={submitting} style={{ marginTop: 4 }}>
            {submitting ? 'Sending…' : 'Send reset link'}
          </PrimaryAuthButton>
        </form>
      )}

      <div className="au-footer">
        <Link href="/shop/login" className="au-link">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ArrowLeft className="size-3" aria-hidden="true" /> Back to sign in
          </span>
        </Link>
        {' · '}
        <Link href="/" className="au-link">Back to Printelyx</Link>
      </div>
    </AuthShell>
  );
}
