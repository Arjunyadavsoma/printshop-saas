'use client';

import { useRouter } from 'next/navigation';
import { ShieldAlert, RotateCcw } from 'lucide-react';
import { AdminAuthScreen } from '@/app/admin/login/admin-auth-screen';

/**
 * /admin/login/failed — generic Authentication Failed screen.
 *
 * Landing target when a step-2 screen is reached without a valid pending
 * challenge (expired 5-minute window, consumed challenge, direct URL,
 * exhausted attempts). It deliberately reveals nothing about WHY —
 * the message is identical for every cause.
 */
export default function AdminFailedPage() {
  const router = useRouter();

  return (
    <AdminAuthScreen
      screen="failed"
      title="Authentication failed"
      subtitle="Your sign-in session could not be completed. Verification sessions expire after five minutes and can only be used once."
      footer={
        <p>
          If this keeps happening, make sure your phone&apos;s clock is accurate —
          authenticator codes depend on it.
        </p>
      }
    >
      <div className="flex flex-col items-center gap-5 text-center">
        <div
          className="flex size-16 items-center justify-center rounded-2xl"
          style={{ background: 'rgba(220, 38, 38, 0.08)' }}
          aria-hidden="true"
        >
          <ShieldAlert className="size-7 text-red-600" />
        </div>

        <ul className="w-full space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-sm leading-relaxed text-slate-600">
          <li>· Start the sign-in again from the beginning.</li>
          <li>· Enter the code within 30 seconds of it appearing in the app.</li>
          <li>· Every code and verification session is single-use.</li>
        </ul>

        <button
          type="button"
          onClick={() => router.replace('/admin/login')}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl text-base font-semibold text-white shadow-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          style={{ background: '#334E68' }}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Start again
        </button>
      </div>
    </AdminAuthScreen>
  );
}
