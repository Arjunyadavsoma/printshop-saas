'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { KeyRound, ArrowLeft, ShieldCheck } from 'lucide-react';
import {
  AuthShell, AuthHeader, PasswordField, PrimaryAuthButton, AuthBanner, AuthStrengthMeter,
} from '@/components/auth/auth-ui';

/**
 * /shop/reset-password?token=... — the new-password step of the reset flow.
 *
 * v2: renders the platform's UNIFIED auth system (AuthShell, tone=shop).
 * Logic is unchanged (see the original flow notes):
 *
 * The user arrives here by clicking the link in the reset email (which
 * contains the plaintext single-use token in the query string). They enter
 * a new password, we POST { token, newPassword } to
 * /api/v1/auth/reset-password, and the server validates the token +
 * updates the passwordHash.
 *
 * On success, we DON'T auto-login — we redirect to /shop/login so the user
 * signs in with their new password (the reset endpoint issues no tokens,
 * by design — it's a password mutation, not an auth event).
 */
function ResetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Cleared on unmount — the success redirect timer previously leaked and
  // fired router.push after the component was gone.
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
    if (newPassword.length >= 8) score++;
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
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/reset-password', {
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
      // Redirect to login after a short delay so the user sees the success state.
      redirectTimer.current = setTimeout(() => router.push('/shop/login'), 2000);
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
        headline: 'Choose a fresh password.',
        highlights: [
          { icon: ShieldCheck, text: 'Each reset link works exactly once' },
          { icon: KeyRound, text: 'Your new password takes effect immediately' },
        ],
        copyright: 'For print shops',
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
          <Link href="/shop/forgot-password" className="au-btn au-btn-light" style={{ textDecoration: 'none' }}>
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
              placeholder="At least 8 characters"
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

/**
 * useSearchParams() must sit under a Suspense boundary or static
 * prerendering of this route fails ("useSearchParams() should be wrapped
 * in a suspense boundary") — the classic "hard load errors, in-app
 * navigation works" defect. The wrapper keeps the inner page identical.
 */
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetPasswordInner />
    </Suspense>
  );
}
