'use client';

import Link from 'next/link';
import { AuthShell, AuthHeader } from '@/components/auth/auth-ui';
import { KeyRound, Mail, ShieldCheck } from 'lucide-react';

/**
 * "Google sign-in not configured" state of /sso-callback.
 *
 * Client component because the shared AuthShell panel carries icon
 * component references — server components cannot pass functions to
 * client components. The server page gates on isClerkEnabled() (the
 * secret key is server-only) and renders this when Clerk is unset.
 */
export function SsoNotConfigured() {
  return (
    <AuthShell
      tone="shop"
      portal="Google sign-in"
      panel={{
        eyebrow: 'For print shops',
        headline: 'Secure Google sign-in for Printelyx.',
        highlights: [
          { icon: Mail, text: 'One tap with the Google account you already use' },
          { icon: ShieldCheck, text: 'No new passwords to remember' },
        ],
        copyright: 'Secure sign-in',
      }}
    >
      <AuthHeader
        icon={<KeyRound />}
        title="Google sign-in isn&rsquo;t set up yet"
        subtitle="Printelyx signs shops in with email for now. Use the email sign-in on the login page instead."
      />
      <div className="au-form">
        <Link href="/shop/login" className="au-btn" style={{ textDecoration: 'none' }}>
          Back to sign in
        </Link>
      </div>
      <div className="au-pane-foot">Printelyx · Secure sign-in</div>
    </AuthShell>
  );
}
