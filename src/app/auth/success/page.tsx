'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AuthShell, AuthHeader, AuthPanelPreviewMobile, PrimaryAuthButton } from '@/components/auth/auth-ui';
import { CheckCircle2 } from 'lucide-react';

/**
 * SCREEN 8 — Welcome Home / Success (reference image 8).
 *
 * Shown ONLY after a backend-confirmed authentication success (the login
 * screen forwards the REAL user email + role from the API response after
 * setAuth succeeded). Displays the actual identity, then redirects to
 * the `next` destination the caller passed (customer flows pass `/`).
 * There is no fabricated success state — no
 * token means this screen bounces to /auth/login.
 *
 * v3: renders the platform's UNIFIED auth system (AuthShell, tone=consumer
 * + customer brand panel) — the same shell, geometry and component family
 * as every other authentication screen. All logic (no-email bounce,
 * countdown, destination redirect) is unchanged.
 */

function SuccessInner() {
  const router = useRouter();
  const params = useSearchParams();
  const email = params.get('email');
  const role = params.get('role');
  const next = params.get('next');
  const [count, setCount] = useState(3);

  // Consumer surface: the default destination is the customer home —
  // NEVER the shopkeeper portal (this page is tone=consumer).
  const destination = next ?? '/';

  useEffect(() => {
    // No confirmed identity → this screen was reached directly; do not
    // fake a success state. Send to the real login.
    if (!email) {
      router.replace('/auth/login');
      return;
    }
    const tick = setInterval(() => setCount(c => Math.max(0, c - 1)), 1000);
    const go = setTimeout(() => { router.replace(destination); }, 3000);
    return () => { clearInterval(tick); clearTimeout(go); };
  }, [email, destination, router]);

  if (!email) return null;

  return (
    <AuthShell
      tone="consumer"
      portal="Customer app"
      panel={{
        eyebrow: 'Customer app',
        preview: 'order-tracking',
        copyright: 'Print anything, pick it up nearby',
      }}
    >
      <AuthPanelPreviewMobile kind="order-tracking" />
      <AuthHeader
        icon={<CheckCircle2 />}
        title="Welcome to Printelyx"
        subtitle="Your smarter printing experience starts here."
      />

      <div
        className="au-success-id"
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          gap: 8, flexWrap: 'wrap', marginTop: 4, marginBottom: 8,
          font: '600 15px var(--au-font)', color: 'var(--au-ink)', wordBreak: 'break-all',
        }}
      >
        {email}
        {role && (
          <span
            style={{
              display: 'inline-block', fontSize: 11, fontWeight: 700, letterSpacing: '0.04em',
              textTransform: 'uppercase', color: 'var(--au-accent-deep)', background: 'var(--au-accent-soft)',
              borderRadius: 999, padding: '3px 10px', verticalAlign: 'middle',
            }}
          >
            {role}
          </span>
        )}
      </div>

      <div className="au-form">
        <PrimaryAuthButton onClick={() => router.replace(destination)}>
          Continue{count > 0 ? ` (${count})` : ''}
        </PrimaryAuthButton>
        <div style={{ textAlign: 'center', padding: '2px 0' }}>
          <Link href="/" className="au-link" style={{ fontSize: 13 }}>
            Browse print shops first
          </Link>
        </div>
      </div>

      <div className="au-pane-foot">Printelyx · Signed in successfully</div>
    </AuthShell>
  );
}

export default function AuthSuccessPage() {
  return (
    <Suspense fallback={null}>
      <SuccessInner />
    </Suspense>
  );
}
