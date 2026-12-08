'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Copy, Check, ShieldCheck, Smartphone } from 'lucide-react';
import { AdminAuthScreen, AuthNotice, OtpInput } from '@/app/admin/login/admin-auth-screen';
import { PrimaryAuthButton } from '@/components/auth/auth-ui';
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
      <div data-auth data-tone="admin" className="flex min-h-dvh items-center justify-center bg-white">
        <Loader2 className="size-5 animate-spin text-slate-400 motion-reduce:animate-none" aria-hidden="true" />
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
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {error && <AuthNotice tone="error">{error}</AuthNotice>}

        <ol className="au-panel-highlights" style={{ marginTop: 0, color: 'var(--au-ink-2)', gap: 10 }}>
          <li>
            <span className="au-panel-chip" style={{ background: 'var(--au-input-bg)', color: 'var(--au-ink-2)' }}>1</span>
            <span>Install Microsoft Authenticator on your phone (iOS · Android).</span>
          </li>
          <li>
            <span className="au-panel-chip" style={{ background: 'var(--au-input-bg)', color: 'var(--au-ink-2)' }}>2</span>
            <span>In the app, tap <strong>Add account → Other account</strong> and scan this QR code.</span>
          </li>
        </ol>

        {provisioning && (
          <div className="au-review" style={{ alignItems: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL QR */}
            <img
              src={provisioning.qrDataUrl}
              alt="QR code for Microsoft Authenticator — Printelyx admin account"
              width={200}
              height={200}
              style={{ borderRadius: 10, border: '1.5px solid var(--au-divider)', background: '#fff', padding: 8 }}
            />
            <p className="au-hint" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Smartphone className="size-3.5" aria-hidden="true" />
              Scan with Microsoft Authenticator
            </p>
          </div>
        )}

        <details className="au-review" style={{ padding: 0, overflow: 'hidden' }}>
          <summary style={{ cursor: 'pointer', userSelect: 'none', padding: '12px 16px', font: '600 14px var(--au-font)', color: 'var(--au-ink)' }}>
            Can&apos;t scan? Enter the code manually
          </summary>
          <div style={{ borderTop: '1.5px solid var(--au-divider)', padding: '12px 16px' }}>
            <p className="au-hint" style={{ marginBottom: 8, lineHeight: 1.6 }}>
              In Microsoft Authenticator choose <strong>other account</strong>, then
              <strong> enter code manually</strong> and type this secret:
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <code style={{ flex: 1, wordBreak: 'break-all', background: 'var(--au-input-bg)', borderRadius: 10, padding: '10px 12px', font: '600 13px var(--au-font)', letterSpacing: '0.04em', color: 'var(--au-ink)' }}>
                {provisioning?.secret}
              </code>
              <button
                type="button"
                onClick={copySecret}
                aria-label="Copy secret to clipboard"
                className="au-input-action"
                style={{ position: 'static', transform: 'none', width: 44, height: 44, border: '1.5px solid var(--au-divider)', borderRadius: 12, flex: 'none' }}
              >
                {secretCopied ? <Check className="size-4" style={{ color: 'var(--au-success)' }} aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </details>

        <form onSubmit={submit} className="au-form" style={{ gap: 16, paddingTop: 20, borderTop: '1.5px solid var(--au-divider)' }} noValidate>
          <label htmlFor="otp" className="au-label">
            3. Enter the six-digit code the app shows for this account
          </label>
          <OtpInput
            value={code}
            onChange={setCode}
            disabled={submitting}
            invalid={!!error}
            ariaLabel="Six-digit enrollment verification code"
          />
          <PrimaryAuthButton loading={submitting} style={{ marginTop: 4 }}>
            {submitting ? (
              <>
                <ShieldCheck className="size-4" aria-hidden="true" />
                Activating…
              </>
            ) : (
              <>
                <ShieldCheck className="size-4" aria-hidden="true" />
                Activate and continue
              </>
            )}
          </PrimaryAuthButton>
          <p className="au-hint" style={{ textAlign: 'center' }}>
            Two-factor authentication becomes mandatory for your account only after this
            code is verified.
          </p>
        </form>
      </div>
    </AdminAuthScreen>
  );
}
