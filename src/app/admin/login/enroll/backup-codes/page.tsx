'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Check, Download, ArrowRight, KeyRound } from 'lucide-react';
import { AdminAuthScreen, AuthNotice } from '@/app/admin/login/admin-auth-screen';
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
      <div className="flex min-h-screen items-center justify-center bg-white">
        <div className="flex items-center gap-2 text-sm text-slate-400">
          <KeyRound className="size-4 animate-pulse" aria-hidden="true" />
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
      <div className="flex flex-col gap-5">
        <AuthNotice tone="info">
          Print these codes, save them in a password manager, or download the text
          file. Each code can be used exactly once.
        </AuthNotice>

        {codes && (
          <div
            className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4"
            role="group"
            aria-label="Your ten backup codes"
          >
            {codes.map((code) => (
              <code
                key={code}
                className="select-all rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-center text-sm font-semibold tracking-wider text-slate-800"
              >
                {code}
              </code>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={copyAll}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
          >
            {copied ? (
              <Check className="size-4 text-emerald-600" aria-hidden="true" />
            ) : (
              <Copy className="size-4" aria-hidden="true" />
            )}
            {copied ? 'Copied' : 'Copy all'}
          </button>
          <button
            type="button"
            onClick={downloadTxt}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
          >
            <Download className="size-4" aria-hidden="true" />
            Download .txt
          </button>
        </div>

        <div className="space-y-3 border-t border-slate-100 pt-4">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-slate-50 p-3.5">
            <input
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
              className="mt-0.5 size-4 accent-slate-700"
              aria-invalid={touched && !saved ? true : undefined}
            />
            <span className="text-sm leading-relaxed text-slate-700">
              I have saved these codes somewhere safe. I understand they cannot be
              shown again.
            </span>
          </label>

          {touched && !saved && (
            <p className="text-sm text-red-600" role="alert">
              Please confirm you saved the codes before continuing.
            </p>
          )}

          <button
            type="button"
            onClick={continueToDashboard}
            disabled={!saved}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl text-base font-semibold text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:opacity-70"
            style={{ background: '#334E68' }}
          >
            <KeyRound className="size-4" aria-hidden="true" />
            Continue to admin dashboard
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </AdminAuthScreen>
  );
}
