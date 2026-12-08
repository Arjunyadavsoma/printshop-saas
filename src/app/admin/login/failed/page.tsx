'use client';

import { useRouter } from 'next/navigation';
import { ShieldAlert, RotateCcw } from 'lucide-react';
import { AdminAuthScreen } from '@/app/admin/login/admin-auth-screen';
import { PrimaryAuthButton } from '@/components/auth/auth-ui';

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
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, textAlign: 'center' }}>
        <div
          style={{ width: 64, height: 64, borderRadius: 18, background: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          aria-hidden="true"
        >
          <ShieldAlert className="size-7 text-red-600" />
        </div>

        <ul className="au-review" style={{ width: '100%', textAlign: 'left', listStyle: 'none', margin: 0, display: 'flex', flexDirection: 'column', gap: 8, font: 'var(--au-small)', color: 'var(--au-ink-2)', lineHeight: 1.6 }}>
          <li>· Start the sign-in again from the beginning.</li>
          <li>· Enter the code within 30 seconds of it appearing in the app.</li>
          <li>· Every code and verification session is single-use.</li>
        </ul>

        <PrimaryAuthButton onClick={() => router.replace('/admin/login')} type="button">
          <RotateCcw className="size-4" aria-hidden="true" />
          Start again
        </PrimaryAuthButton>
      </div>
    </AdminAuthScreen>
  );
}
