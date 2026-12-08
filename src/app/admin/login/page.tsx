'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { LogIn } from 'lucide-react';
import { AdminAuthScreen, AuthNotice } from '@/app/admin/login/admin-auth-screen';
import { AuthTextField, PasswordField, PrimaryAuthButton } from '@/components/auth/auth-ui';
import { apiErrorDetail, apiErrorMessage, saveChallenge, type AdminChallengeState } from '@/app/admin/login/admin-auth-client';

/**
 * /admin/login — STEP 1 of the admin authentication.
 *
 * Username/email + password for the single authorized administrator.
 * A successful submission NEVER signs the admin in — it only creates the
 * short-lived pending-2FA challenge and forwards to:
 *   - /admin/login/verify (Authenticator code) when 2FA is enrolled, or
 *   - /admin/login/enroll  (first-time Authenticator setup) when not.
 *
 * Reachable from the customer login (/auth/login) and the shopkeeper
 * login (/shop/login) "Admin login" entries. There is intentionally NO
 * admin registration — the account is provisioned from deployment secrets
 * only (see docs/admin-authentication-security.md).
 */
export default function AdminLoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const identifierTrimmed = identifier.trim();
  const identifierInvalid =
    identifierTrimmed.length > 0 && identifierTrimmed.length < 3;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (!identifierTrimmed || !password) {
      setError('Enter your username or email and your password to continue.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/admin-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifierTrimmed, password }),
      });

      if (res.status === 403) {
        // Account temporarily locked — forward to the locked screen with
        // the remaining window.
        const details = await apiErrorDetail(res);
        const retry = Math.max(1, Number(details.retryAfterSeconds ?? 900));
        router.replace(`/admin/login/locked?retry=${retry}`);
        return;
      }

      if (!res.ok) {
        setError(await apiErrorMessage(res, 'Invalid identifier or password.'));
        return;
      }

      const json = (await res.json()) as {
        data?: AdminChallengeState & { expiresIn?: number };
      };
      const data = json.data;
      if (!data?.challengeToken) {
        setError('Sign-in could not be started. Please try again.');
        return;
      }

      // Password verified — carry the pending challenge to step 2.
      saveChallenge({
        challengeToken: data.challengeToken,
        mode: data.mode,
        email: data.email,
        ...(data.provisioning ? { provisioning: data.provisioning } : {}),
      });
      router.replace(data.mode === 'enroll' ? '/admin/login/enroll' : '/admin/login/verify');
    } catch {
      setError('Network error — check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AdminAuthScreen
      screen="login"
      title="Admin sign-in"
      subtitle="Platform administration is restricted to the authorized administrator. Sign-in requires your password and a Microsoft Authenticator code."
      footer={
        <p>
          Not the platform admin?{' '}
          <Link
            href="/auth/login"
            className="font-semibold text-[var(--au-accent-deep)] underline-offset-2 hover:underline"
          >
            Customer login
          </Link>{' '}
          ·{' '}
          <Link
            href="/shop/login"
            className="font-semibold text-[var(--au-accent-deep)] underline-offset-2 hover:underline"
          >
            Shopkeeper login
          </Link>
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="au-form" noValidate>
        {error && <AuthNotice tone="error">{error}</AuthNotice>}

        <AuthTextField
          label="Username or email"
          icon="user"
          id="identifier"
          type="text"
          autoComplete="username"
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          placeholder="admin@example.com"
          disabled={submitting}
          aria-invalid={identifierInvalid || undefined}
          error={identifierInvalid ? 'Enter at least 3 characters.' : null}
        />

        <PasswordField
          label="Password"
          id="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Your password"
          disabled={submitting}
        />

        <PrimaryAuthButton loading={submitting} style={{ marginTop: 4 }}>
          {submitting ? (
            <>
              <LogIn className="size-4" aria-hidden="true" />
              Checking password…
            </>
          ) : (
            <>
              <LogIn className="size-4" aria-hidden="true" />
              Continue
            </>
          )}
        </PrimaryAuthButton>

        <p className="au-hint" style={{ textAlign: 'center' }}>
          Step 1 of 2 — after your password is verified you&apos;ll be asked for a
          six-digit code from Microsoft Authenticator.
        </p>
      </form>
    </AdminAuthScreen>
  );
}
