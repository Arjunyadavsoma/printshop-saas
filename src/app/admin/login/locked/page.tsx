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
      <div className="flex flex-col items-center gap-5 text-center">
        <div
          className="flex size-16 items-center justify-center rounded-2xl"
          style={{ background: 'rgba(220, 38, 38, 0.08)' }}
          aria-hidden="true"
        >
          <Lock className="size-7 text-red-600" />
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 px-5 py-4">
          <p className="flex items-center justify-center gap-2 text-sm font-medium text-slate-500">
            <Clock className="size-4" aria-hidden="true" />
            Try again in
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900" aria-live="polite">
            {display}
          </p>
        </div>

        <button
          type="button"
          onClick={() => router.replace('/admin/login')}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 text-base font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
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
        <div className="flex min-h-screen items-center justify-center bg-white">
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Lock className="size-4 animate-pulse" aria-hidden="true" />
            Loading…
          </div>
        </div>
      }
    >
      <LockedContent />
    </Suspense>
  );
}
