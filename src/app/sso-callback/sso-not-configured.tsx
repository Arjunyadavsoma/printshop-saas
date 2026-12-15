'use client';

import Link from 'next/link';
import { AuthShell, AuthHeader } from '@/components/auth/auth-ui';
import { KeyRound, Mail, ShieldCheck, Package } from 'lucide-react';

/**
 * "Google sign-in not configured" state of /sso-callback.
 *
 * Client component because the shared AuthShell panel carries icon
 * component references — server components cannot pass functions to
 * client components. The server page gates on isClerkEnabled() (the
 * secret key is server-only) and renders this when Clerk is unset.
 *
 * Both flows can land here (shopkeeper default, customer via ?for=customer
 * — a half-configured deploy has the publishable key set but the secret
 * missing, so the Google button rendered but the callback cannot complete
 * the handshake). The component reads the intent from the URL so a
 * CUSTOMER gets the customer panel + customer sign-in link, never the
 * shopkeeper portal.
 */
export function SsoNotConfigured() {
  const isCustomer =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('for') === 'customer';

  return (
    <AuthShell
      tone={isCustomer ? 'consumer' : 'shop'}
      portal="Google sign-in"
      panel={
        isCustomer
          ? {
              eyebrow: 'Customer app',
              headline: 'Secure Google sign-in for Printelyx.',
              highlights: [
                { icon: Package, text: 'One tap with the Google account you already use' },
                { icon: ShieldCheck, text: 'No new passwords to remember' },
              ],
              copyright: 'Secure sign-in',
            }
          : {
              eyebrow: 'For print shops',
              headline: 'Secure Google sign-in for Printelyx.',
              highlights: [
                { icon: Mail, text: 'One tap with the Google account you already use' },
                { icon: ShieldCheck, text: 'No new passwords to remember' },
              ],
              copyright: 'Secure sign-in',
            }
      }
    >
      <AuthHeader
        icon={<KeyRound />}
        title="Google sign-in isn't set up yet"
        subtitle={
          isCustomer
            ? 'Printelyx signs customers in with email for now. Use the email sign-in on the login page instead.'
            : 'Printelyx signs shops in with email for now. Use the email sign-in on the login page instead.'
        }
      />
      <div className="au-form">
        <Link href={isCustomer ? '/auth/login' : '/shop/login'} className="au-btn" style={{ textDecoration: 'none' }}>
          Back to sign in
        </Link>
      </div>
      <div className="au-pane-foot">Printelyx · Secure sign-in</div>
    </AuthShell>
  );
}
