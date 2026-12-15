'use client';

import { useState } from 'react';
import Link from 'next/link';
import { MailCheck, KeyRound, ArrowLeft } from 'lucide-react';
import {
  AuthShell, AuthHeader, AuthTextField, PrimaryAuthButton, AuthBanner,
} from '@/components/auth/auth-ui';

/**
 * /auth/forgot-password — the CUSTOMER email-entry step of the password
 * reset flow.
 *
 * AUTH-1 fix (platform-completion audit): this page's twin at
 * /shop/forgot-password only resets SHOKEEPER (User-table) passwords, but
 * the consumer login page linked "Forgot password?" to it — a customer
 * with an email+password account (created via /auth/signup) could never
 * actually reset. This page posts to the dedicated customer endpoint
 * (/api/v1/auth/customer/forgot-password), which reads CustomerAccount and
 * mints CustomerResetToken rows (never User / PasswordResetToken).
 *
 * The page ALWAYS shows the "if your email exists, a reset link has been
 * sent" success message after submit — matching the server's
 * anti-enumeration behaviour exactly (see the route for the contract).
 */
export default function CustomerForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      // The endpoint always returns 200 (anti-enumeration) for 4xx-class
      // outcomes, so the success UI is shown unconditionally for those.
      // Transport/server (5xx) failures are NOT a "sent" state — show the
      // error banner instead so a broken backend can't masquerade as
      // "check your inbox".
      const res = await fetch('/api/v1/auth/customer/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.status >= 500) {
        setError('We could not process the request right now. Please try again in a moment.');
        return;
      }
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error — please try again.');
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
        preview: 'order-tracking',
        copyright: 'Print anything, pick it up nearby',
      }}
    >
      <AuthHeader
        icon={<KeyRound />}
        title="Reset your password"
        subtitle="Enter the email you signed up with and we'll send you a reset link."
      />

      {submitted ? (
        <div className="au-form">
          <AuthBanner kind="success">
            <strong>Check your inbox.</strong> If an account exists for{' '}
            <span className="font-semibold">{email}</span>, a reset link is on its way. The link
            expires in 15 minutes and can only be used once.
          </AuthBanner>
          <Link href="/auth/login" className="au-btn au-btn-light" style={{ textDecoration: 'none' }}>
            <MailCheck className="size-4" aria-hidden="true" />
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} className="au-form" >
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
        <Link href="/auth/login" className="au-link">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ArrowLeft className="size-3" aria-hidden="true" /> Back to sign in
          </span>
        </Link>
      </div>
    </AuthShell>
  );
}
