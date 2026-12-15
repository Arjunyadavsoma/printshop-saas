'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { KeyRound, ArrowLeft, ShieldCheck } from 'lucide-react';
import {
  AuthShell, AuthHeader, PasswordField, PrimaryAuthButton, AuthBanner, AuthStrengthMeter,
} from '@/components/auth/auth-ui';

/**
 * /auth/reset-password?token=... — the CUSTOMER new-password step of the
 * reset flow.
 *
 * AUTH-1 fix (platform-completion audit): the consumer twin of
 * /shop/reset-password. The user arrives here from the link in the reset
 * email (which contains the plaintext single-use token in the query
 * string), enters a new password, and we POST { token, newPassword } to
 * /api/v1/auth/customer/reset-password — which validates against the
 * CustomerResetToken table and updates CustomerAccount.passwordHash only
 * (never a shopkeeper User row).
 *
 * On success, we DON'T auto-login — we redirect to /auth/login so the
 * customer signs in with their new password (the reset endpoint issues no
 * tokens, by design — it's a password mutation, not an auth event).
 */
function CustomerResetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cleared on unmount — the success redirect timer must never fire after
  // the component is gone (same leak the shop page fixed).
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (redirectTimer.current) clearTimeout(redirectTimer.current);
    },
    [],
  );

  // Password strength — visual guidance only (the server enforces min 8).
  const strength = (() => {
    let score = 0;
    if (newPassword.length >= 10) score++;
    if (newPassword.length >= 12) score++;
    if (/[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword)) score++;
    if (/\d/.test(newPassword)) score++;
    if (/[^a-zA-Z0-9]/.test(newPassword)) score++;
    return score; // 0..5
  })();
  const strengthLabel = ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'][strength];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError("The passwords don't match.");
      return;
    }
    // Mirrors the server policy (BE-002): 10+ chars, 2+ character classes.
    if (newPassword.length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    const classes =
      (/[a-z]/.test(newPassword) ? 1 : 0) +
      (/[A-Z]/.test(newPassword) ? 1 : 0) +
      (/[0-9]/.test(newPassword) ? 1 : 0) +
      (/[^A-Za-z0-9]/.test(newPassword) ? 1 : 0);
    if (classes < 2) {
      setError('Password must mix letters with numbers or symbols.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/customer/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const json = (await res.json()) as { success?: boolean; error?: { message?: string } };
      if (!res.ok || !json.success) {
        setError(json.error?.message ?? 'Reset failed — the link may be invalid or expired.');
        return;
      }
      setSuccess(true);
      redirectTimer.current = setTimeout(() => router.push('/auth/login'), 2000);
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
        title="Choose a new password"
        subtitle="Enter a new password for your Printelyx account. This link can only be used once and expires 15 minutes after it was sent."
      />

      {!token ? (
        <div className="au-form">
          <AuthBanner kind="error">
            <strong>Invalid reset link.</strong> The reset link is missing its token.
            Use the link from your reset email, or request a new one. Links expire 15
            minutes after they are sent and can only be used once.
          </AuthBanner>
          <Link href="/auth/forgot-password" className="au-btn au-btn-light" style={{ textDecoration: 'none' }}>
            Request a new link
          </Link>
        </div>
      ) : success ? (
        <div className="au-form">
          <AuthBanner kind="success">
            <strong>Password updated.</strong> Your password has been changed.
            Redirecting you to sign in…
          </AuthBanner>
        </div>
      ) : (
        <form onSubmit={submit} className="au-form" noValidate={false}>
          {error && <AuthBanner kind="error">{error}</AuthBanner>}

          <div className="au-field">
            <PasswordField
              label="New password"
              autoComplete="new-password"
              placeholder="At least 10 characters, with numbers or symbols"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              disabled={submitting}
              autoFocus
            />
            {newPassword.length > 0 && (
              <AuthStrengthMeter score={strength} label={`Password strength: ${strengthLabel}`} />
            )}
          </div>

          <PasswordField
            label="Confirm new password"
            autoComplete="new-password"
            placeholder="Re-enter the new password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            disabled={submitting}
          />

          <PrimaryAuthButton loading={submitting} style={{ marginTop: 4 }}>
            {submitting ? 'Updating…' : 'Update password'}
          </PrimaryAuthButton>

          <p className="au-hint" style={{ textAlign: 'center' }}>
            <ShieldCheck className="inline size-3" aria-hidden="true" /> Signing you out of other
            devices for safety.
          </p>
        </form>
      )}

      <div className="au-footer">
        <Link href="/auth/login" className="au-link">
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

/**
 * useSearchParams() must sit under a Suspense boundary or static
 * prerendering of this route fails (same constraint as the shop page).
 */
export default function CustomerResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <CustomerResetPasswordInner />
    </Suspense>
  );
}
