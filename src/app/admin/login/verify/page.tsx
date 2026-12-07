'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShieldCheck, KeyRound } from 'lucide-react';
import { AdminAuthScreen, AuthNotice, OtpInput } from '@/app/admin/login/admin-auth-screen';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  apiErrorDetail,
  apiErrorMessage,
  clearChallenge,
  loadChallenge,
} from '@/app/admin/login/admin-auth-client';

/**
 * /admin/login/verify — STEP 2 (enrolled administrator).
 *
 * Six-digit code from Microsoft Authenticator, or a single-use backup
 * code. Requires the pending challenge created by a verified password
 * (step 1) — without it, the visitor is sent to the failed screen. The
 * admin session is issued ONLY by the server after a valid code.
 */
export default function AdminVerifyPage() {
  const router = useRouter();
  const api = useApiClient();
  // Captured ONCE on mount — later sessionStorage changes (e.g. clearing
  // the challenge right before navigating away) must not re-trigger the
  // redirect check on re-render.
  const [challenge] = useState(() =>
    typeof window === 'undefined' ? null : loadChallenge(),
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [code, setCode] = useState('');
  const [backupMode, setBackupMode] = useState(false);
  const [backupCode, setBackupCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);

  // No pending challenge (fresh visit, expired tab, consumed challenge) —
  // the generic failed screen explains and restarts. The redirect runs in
  // an EFFECT (never during render); the render shows a quiet placeholder
  // until the challenge is known.
  const missingChallenge = mounted && !challenge;
  useEffect(() => {
    if (missingChallenge) router.replace('/admin/login/failed');
  }, [missingChallenge, router]);

  if (!mounted || missingChallenge) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Loader2 className="size-5 animate-spin text-slate-400" aria-hidden="true" />
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !challenge) return;
    const cleaned = backupMode ? backupCode.trim() : code;
    if (backupMode ? cleaned.length < 6 : cleaned.length !== 6) {
      setError(
        backupMode
          ? 'Enter one of your backup codes (for example A3K7-P9QM).'
          : 'Enter the six-digit code from Microsoft Authenticator.',
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        backupMode ? '/api/v1/admin-auth/verify/backup' : '/api/v1/admin-auth/verify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeToken: challenge.challengeToken, code: cleaned }),
        },
      );

      if (res.status === 403) {
        const details = await apiErrorDetail(res);
        const retry = Math.max(1, Number(details.retryAfterSeconds ?? 900));
        clearChallenge();
        router.replace(`/admin/login/locked?retry=${retry}`);
        return;
      }

      if (!res.ok) {
        const message = await apiErrorMessage(res, 'Invalid or expired code.');
        const exhausted = message.includes('Too many incorrect attempts');
        if (exhausted) {
          clearChallenge();
          router.replace('/admin/login/failed');
          return;
        }
        setError(message);
        setCode('');
        if (!backupMode) {
          setAttemptsLeft((prev) => (prev === null ? 4 : Math.max(1, prev - 1)));
        }
        return;
      }

      // Fully authenticated — the server set the session cookie. Store the
      // short-lived compatibility access token for the console's legacy
      // data layer (no refresh token — the cookie is the durable credential).
      const body = await res.json();
      if (body?.data?.accessToken) {
        api.setAuth(body.data.accessToken, '', 'admin', challenge?.email ?? '');
      }
      clearChallenge();
      router.replace('/admin');
    } catch {
      setError('Network error — check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AdminAuthScreen
      screen="verify"
      title="Authenticator verification"
      subtitle={`Open Microsoft Authenticator on your phone and enter the current six-digit code for ${challenge?.email ?? 'your account'}. A fresh code is required every time you sign in.`}
      backHref="/admin/login"
      backLabel="Back to admin login"
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error && <AuthNotice tone="error">{error}</AuthNotice>}

        {backupMode ? (
          <div className="space-y-2">
            <label htmlFor="backup-code" className="block text-sm font-medium text-slate-700">
              Backup code
            </label>
            <input
              id="backup-code"
              type="text"
              autoComplete="off"
              value={backupCode}
              onChange={(e) => setBackupCode(e.target.value.toUpperCase())}
              placeholder="A3K7-P9QM"
              disabled={submitting}
              className="h-12 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-center text-lg font-semibold uppercase tracking-widest text-slate-900 placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 transition-colors focus:border-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:opacity-60"
            />
            <p className="text-xs leading-relaxed text-slate-400">
              Each backup code works exactly once. You saved these when you set up the
              authenticator.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <OtpInput
              value={code}
              onChange={setCode}
              disabled={submitting}
              invalid={!!error}
              ariaLabel="Six-digit verification code"
            />
            {attemptsLeft !== null && attemptsLeft <= 3 && !error && (
              <p className="text-xs text-amber-600">
                {attemptsLeft} attempt{attemptsLeft === 1 ? '' : 's'} left before the
                challenge restarts.
              </p>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl text-base font-semibold text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:opacity-70"
          style={{ background: '#334E68' }}
        >
          {submitting ? (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              Verifying…
            </>
          ) : (
            <>
              <ShieldCheck className="size-4" aria-hidden="true" />
              Verify and continue
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setBackupMode((m) => !m);
            setError(null);
          }}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
        >
          <KeyRound className="size-4" aria-hidden="true" />
          {backupMode ? 'Use an Authenticator code instead' : 'Use a backup code instead'}
        </button>

        <p className="text-center text-xs leading-relaxed text-slate-400">
          Codes refresh every 30 seconds. If yours is rejected, wait for the next one —
          used codes cannot be accepted twice.
        </p>
      </form>
    </AdminAuthScreen>
  );
}
