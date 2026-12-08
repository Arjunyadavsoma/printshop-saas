'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Lock, Clock, ArrowLeft } from 'lucide-react';
import { AdminAuthScreen } from '@/app/admin/login/admin-auth-screen';

/**
 * /admin/login/locked — Account Temporarily Locked screen.
 *
 * Shown after repeated failed sign-in attempts (wrong passwords or wrong
 * codes). The lock lifts automatically after the window shown here; there
 * is nothing to reset and no action an attacker can take to shorten it.
 */
function LockedContent() {
  const router = useRouter();
  const params = useSearchParams();
  const retrySeconds = Math.min(Math.max(1, Number(params.get('retry') ?? 900) || 900), 24 * 3600);
  const [remaining, setRemaining] = useState(retrySeconds);

  useEffect(() => {
    const timer = setInterval(() => {
      setRemaining((r) => (r > 0 ? r - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  const display =
    minutes >= 1
      ? `${minutes} minute${minutes === 1 ? '' : 's'}`
      : `${seconds} second${seconds === 1 ? '' : 's'}`;

  return (
    <AdminAuthScreen
      screen="locked"
      title="Account temporarily locked"
      subtitle="For your security, the admin account is locked after repeated failed attempts. The lock lifts automatically — no reset is needed."
      footer={
        <p className="px-4">
          The lock protects against automated password and code guessing. Every attempt
          is recorded in the audit log.
        </p>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, textAlign: 'center' }}>
        <div
          style={{ width: 64, height: 64, borderRadius: 18, background: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          aria-hidden="true"
        >
          <Lock className="size-7 text-red-600" />
        </div>

        <div className="au-review">
          <p className="au-hint" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 6 }}>
            <Clock className="size-4" aria-hidden="true" />
            Try again in
          </p>
          <p style={{ margin: 0, font: '700 26px var(--au-font)', fontVariantNumeric: 'tabular-nums', color: 'var(--au-ink)' }} aria-live="polite">
            {display}
          </p>
        </div>

        <button
          type="button"
          onClick={() => router.replace('/admin/login')}
          className="au-provider-btn"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to admin login
        </button>
      </div>
    </AdminAuthScreen>
  );
}

export default function AdminLockedPage() {
  return (
    <Suspense
      fallback={
        <div data-auth data-tone="admin" className="flex min-h-dvh items-center justify-center bg-white">
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Lock className="size-4 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
            Loading…
          </div>
        </div>
      }
    >
      <LockedContent />
    </Suspense>
  );
}
