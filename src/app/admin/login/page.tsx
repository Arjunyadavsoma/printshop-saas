'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Loader2, Eye, EyeOff, LogIn } from 'lucide-react';
import { AdminAuthScreen, AuthNotice } from '@/app/admin/login/admin-auth-screen';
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
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const identifierTrimmed = identifier.trim();
  const identifierInvalid =
    identifierTrimmed.length > 0 && identifierTrimmed.length < 3;
  const passwordInvalid = password.length > 0 && password.length < 1;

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
            className="font-medium text-slate-700 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-400"
          >
            Customer login
          </Link>{' '}
          ·{' '}
          <Link
            href="/shop/login"
            className="font-medium text-slate-700 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-400"
          >
            Shopkeeper login
          </Link>
        </p>
      }
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {error && <AuthNotice tone="error">{error}</AuthNotice>}

        <div className="space-y-2">
          <label htmlFor="identifier" className="block text-sm font-medium text-slate-700">
            Username or email
          </label>
          <input
            id="identifier"
            type="text"
            autoComplete="username"
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="admin@example.com"
            disabled={submitting}
            aria-invalid={identifierInvalid || undefined}
            className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-base text-slate-900 placeholder:text-slate-400 transition-colors focus:border-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:opacity-60"
          />
          {identifierInvalid && (
            <p className="text-xs text-red-600">Enter at least 3 characters.</p>
          )}
        </div>

        <div className="space-y-2">
          <label htmlFor="password" className="block text-sm font-medium text-slate-700">
            Password
          </label>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
              disabled={submitting}
              aria-invalid={passwordInvalid || undefined}
              className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 pr-12 text-base text-slate-900 placeholder:text-slate-400 transition-colors focus:border-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-controls="password"
              className="absolute right-1.5 top-1/2 inline-flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-400"
            >
              {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl text-base font-semibold text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:opacity-70"
          style={{ background: '#334E68' }}
        >
          {submitting ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Checking password…
            </>
          ) : (
            <>
              <LogIn className="size-4" aria-hidden="true" />
              Continue
            </>
          )}
        </button>

        <p className="text-center text-xs leading-relaxed text-slate-400">
          Step 1 of 2 — after your password is verified you&apos;ll be asked for a
          six-digit code from Microsoft Authenticator.
        </p>
      </form>
    </AdminAuthScreen>
  );
}
