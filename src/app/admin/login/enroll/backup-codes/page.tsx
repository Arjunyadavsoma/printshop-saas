'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Check, Download, ArrowRight, KeyRound } from 'lucide-react';
import { AdminAuthScreen, AuthNotice } from '@/app/admin/login/admin-auth-screen';
import { PrimaryAuthButton } from '@/components/auth/auth-ui';
import { clearBackupCodes, loadBackupCodes } from '@/app/admin/login/admin-auth-client';

/**
 * /admin/login/enroll/backup-codes — one-time backup code reveal.
 *
 * Shown exactly once, immediately after the Authenticator is activated.
 * The codes exist only in this page's sessionStorage payload and as
 * SHA-256 hashes on the server — after "Continue" they can never be
 * viewed again. The admin must confirm they saved them before the
 * dashboard opens.
 */
export default function AdminBackupCodesPage() {
  const router = useRouter();
  // Captured ONCE on mount — after "Continue" clears the codes and starts
  // the navigation, a re-render must NOT re-read (now-empty) sessionStorage
  // and hijack the navigation to /admin/login.
  const [codes] = useState<string[] | null>(() =>
    typeof window === 'undefined' ? null : loadBackupCodes(),
  );
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [touched, setTouched] = useState(false);

  // Direct visit / refresh after continuing — codes are gone by design.
  // Redirect via effect (never during render).
  useEffect(() => {
    if (mounted && !codes) router.replace('/admin/login');
  }, [mounted, codes, router]);
  if (!mounted || !codes) {
    return (
      <div data-auth data-tone="admin" className="flex min-h-dvh items-center justify-center bg-white">
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <KeyRound className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          Loading…
        </div>
      </div>
    );
  }

  async function copyAll() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the list remains selectable */
    }
  }

  function downloadTxt() {
    if (!codes) return;
    const blob = new Blob(
      [
        'Printelyx — Admin backup codes\n',
        `Generated: ${new Date().toLocaleString()}\n`,
        'Each code works exactly once. Store this file somewhere safe.\n\n',
        codes.map((c, i) => `${String(i + 1).padStart(2, '0')}. ${c}`).join('\n'),
        '\n',
      ],
      { type: 'text/plain' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'printelyx-admin-backup-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  function continueToDashboard() {
    setTouched(true);
    if (!saved) return;
    // The codes are consumed from storage — they can never be shown again.
    clearBackupCodes();
    router.replace('/admin');
  }

  return (
    <AdminAuthScreen
      screen="backup"
      title="Save your backup codes"
      subtitle="If you ever lose your phone, one of these single-use codes lets you sign in. They are shown only this once — the server keeps only secure hashes."
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <AuthNotice tone="info">
          Print these codes, save them in a password manager, or download the text
          file. Each code can be used exactly once.
        </AuthNotice>

        {codes && (
          <div
            className="au-review"
            style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}
            role="group"
            aria-label="Your ten backup codes"
          >
            {codes.map((code) => (
              <code
                key={code}
                className="select-all"
                style={{ background: 'var(--au-input-bg)', borderRadius: 10, padding: '10px 12px', textAlign: 'center', font: '600 13px ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.08em', color: 'var(--au-ink)' }}
              >
                {code}
              </code>
            ))}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <button type="button" onClick={copyAll} className="au-provider-btn">
            {copied ? (
              <Check className="size-4" style={{ color: 'var(--au-success)' }} aria-hidden="true" />
            ) : (
              <Copy className="size-4" aria-hidden="true" />
            )}
            {copied ? 'Copied' : 'Copy all'}
          </button>
          <button type="button" onClick={downloadTxt} className="au-provider-btn">
            <Download className="size-4" aria-hidden="true" />
            Download .txt
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: '1.5px solid var(--au-divider)', paddingTop: 16 }}>
          <label className="au-check" style={{ background: 'var(--au-input-bg)', borderRadius: 'var(--au-r-card)', padding: '14px 16px' }}>
            <input
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
              aria-invalid={touched && !saved ? true : undefined}
            />
            <span>
              I have saved these codes somewhere safe. I understand they cannot be
              shown again.
            </span>
          </label>

          {touched && !saved && (
            <p className="au-error-text" role="alert">
              Please confirm you saved the codes before continuing.
            </p>
          )}

          <PrimaryAuthButton onClick={continueToDashboard} disabled={!saved}>
            <KeyRound className="size-4" aria-hidden="true" />
            Continue to admin dashboard
            <ArrowRight className="size-4" aria-hidden="true" />
          </PrimaryAuthButton>
        </div>
      </div>
    </AdminAuthScreen>
  );
}
