'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Copy, Check, ShieldCheck, Smartphone } from 'lucide-react';
import { AdminAuthScreen, AuthNotice, OtpInput } from '@/app/admin/login/admin-auth-screen';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  apiErrorDetail,
  apiErrorMessage,
  clearChallenge,
  loadChallenge,
  saveBackupCodes,
} from '@/app/admin/login/admin-auth-client';

/**
 * /admin/login/enroll — FIRST-TIME Microsoft Authenticator setup.
 *
 * Reached only with a valid enrollment challenge (password verified in
 * step 1, 2FA not yet active). Shows the QR code + manual secret for the
 * freshly generated TOTP secret, then requires a live six-digit code to
 * activate. On activation the server generates the backup codes and this
 * page forwards to the backup-codes screen — 2FA is mandatory, there is
 * no skip.
 */
export default function AdminEnrollPage() {
  const router = useRouter();
  const api = useApiClient();
  // Captured ONCE on mount (see verify/page.tsx) — clearing the challenge
  // right before navigating away must not re-trigger the redirect check.
  const [challenge] = useState(() =>
    typeof window === 'undefined' ? null : loadChallenge(),
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);

  const needsFailed =
    !challenge || challenge.mode !== 'enroll' || !challenge.provisioning;
  useEffect(() => {
    if (mounted && needsFailed) router.replace('/admin/login/failed');
  }, [mounted, needsFailed, router]);
  if (!mounted || needsFailed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Loader2 className="size-5 animate-spin text-slate-400" aria-hidden="true" />
      </div>
    );
  }

  const provisioning = challenge?.provisioning;

  async function copySecret() {
    if (!provisioning) return;
    try {
      await navigator.clipboard.writeText(provisioning.secret);
      setSecretCopied(true);
      setTimeout(() => setSecretCopied(false), 2000);
    } catch {
      /* clipboard blocked — manual selection still works */
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || !challenge) return;
    if (code.length !== 6) {
      setError('Enter the six-digit code currently shown in Microsoft Authenticator.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/admin-auth/enroll/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: challenge.challengeToken, code }),
      });

      if (res.status === 403) {
        const details = await apiErrorDetail(res);
        const retry = Math.max(1, Number(details.retryAfterSeconds ?? 900));
        clearChallenge();
        router.replace(`/admin/login/locked?retry=${retry}`);
        return;
      }

      if (!res.ok) {
        const message = await apiErrorMessage(res, 'Invalid or expired code.');
        if (message.includes('Too many incorrect attempts') || message.includes('sign in again')) {
          clearChallenge();
          router.replace('/admin/login/failed');
          return;
        }
        setError(`${message} Make sure you scan the QR code and use the CURRENT code (it refreshes every 30 seconds).`);
        setCode('');
        return;
      }

      const json = (await res.json()) as { data?: { backupCodes?: string[]; accessToken?: string } };
      const backupCodes = json.data?.backupCodes;
      if (!backupCodes?.length) {
        setError('Enrollment completed but backup codes were not returned. Please contact the operator.');
        return;
      }

      // 2FA activated + session issued — store the compatibility access
      // token for the console's legacy data layer, then show the one-time
      // backup codes.
      if (json.data?.accessToken) {
        api.setAuth(json.data.accessToken, '', 'admin', challenge.email);
      }
      clearChallenge();
      saveBackupCodes(backupCodes);
      router.replace('/admin/login/enroll/backup-codes');
    } catch {
      setError('Network error — check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AdminAuthScreen
      screen="enroll"
      title="Set up Microsoft Authenticator"
      subtitle="Two-factor authentication protects the admin console. Set it up once now — every future sign-in will ask for a code from the app."
      backHref="/admin/login"
      backLabel="Back to admin login"
    >
      <div className="flex flex-col gap-5">
        {error && <AuthNotice tone="error">{error}</AuthNotice>}

        <ol className="space-y-2 text-sm text-slate-600">
          <li className="flex items-start gap-2">
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">1</span>
            Install Microsoft Authenticator on your phone (iOS · Android).
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">2</span>
            In the app, tap <strong>Add account → Other account</strong> and scan this QR code.
          </li>
        </ol>

        {provisioning && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-5">
            
            <img
              src={provisioning.qrDataUrl}
              alt="QR code for Microsoft Authenticator — Printelyx admin account"
              width={200}
              height={200}
              className="rounded-lg border border-slate-200 bg-white p-2"
            />
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <Smartphone className="size-3.5" aria-hidden="true" />
              Scan with Microsoft Authenticator
            </p>
          </div>
        )}

        <details className="rounded-xl border border-slate-200 bg-white">
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-slate-700">
            Can&apos;t scan? Enter the code manually
          </summary>
          <div className="border-t border-slate-100 px-4 py-3">
            <p className="mb-2 text-xs leading-relaxed text-slate-500">
              In Microsoft Authenticator choose <strong>other account</strong>, then
              <strong> enter code manually</strong> and type this secret:
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 break-all rounded-lg bg-slate-50 px-3 py-2.5 text-sm font-semibold tracking-wide text-slate-800">
                {provisioning?.secret}
              </code>
              <button
                type="button"
                onClick={copySecret}
                aria-label="Copy secret to clipboard"
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-400"
              >
                {secretCopied ? <Check className="size-4 text-emerald-600" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </details>

        <form onSubmit={submit} className="flex flex-col gap-4 border-t border-slate-100 pt-5" noValidate>
          <label htmlFor="otp" className="block text-sm font-medium text-slate-700">
            3. Enter the six-digit code the app shows for this account
          </label>
          <OtpInput
            value={code}
            onChange={setCode}
            disabled={submitting}
            invalid={!!error}
            ariaLabel="Six-digit enrollment verification code"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl text-base font-semibold text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:opacity-70"
            style={{ background: '#334E68' }}
          >
            {submitting ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Activating…
              </>
            ) : (
              <>
                <ShieldCheck className="size-4" aria-hidden="true" />
                Activate and continue
              </>
            )}
          </button>
          <p className="text-center text-xs leading-relaxed text-slate-400">
            Two-factor authentication becomes mandatory for your account only after this
            code is verified.
          </p>
        </form>
      </div>
    </AdminAuthScreen>
  );
}
