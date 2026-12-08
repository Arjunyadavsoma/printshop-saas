'use client';

/**
 * PRINTELYX operator console — sign-in gate.
 *
 * v2: renders the platform's UNIFIED auth system (AuthShell, tone=shop)
 * — the same shell, inputs and buttons as the shopkeeper login page. The
 * legacy console.css login-* classes are retired for this view.
 *
 * Logic is unchanged (Phase 2: every /api/console/* endpoint requires a
 * server-verified JWT). Uses the platform's real credential store via
 * POST /api/v1/auth/login — the same accounts as the main web app. No
 * demo bypass.
 */

import { useState, type FormEvent } from 'react';
import { Terminal } from 'lucide-react';
import { useAuth } from './auth';
import {
  AuthShell, AuthHeader, AuthTextField, PasswordField, PrimaryAuthButton, AuthBanner,
} from '@/components/auth/auth-ui';

export function LoginView() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    // Same submit-time validation pattern as the other login screens
    // (admin/customer): the button is always active and an empty submit
    // shows an actionable banner instead of a pre-disabled button.
    if (!email.trim() || !password) {
      setError('Enter your email and password to continue.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await signIn(email.trim(), password);
      // AuthProvider flips status → the console mounts.
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      tone="shop"
      portal="Operator console"
      panel={{
        eyebrow: 'Operator console',
        headline: 'The print shop control room.',
        highlights: [
          { icon: Terminal, text: 'Live orders, queue and printers at a glance' },
          { icon: Terminal, text: 'Every action is audited' },
        ],
        copyright: 'Operator console',
      }}
    >
      <AuthHeader
        icon={<Terminal />}
        title="Sign in to the console"
        subtitle="Sign in with your shopkeeper account."
      />

      <form className="au-form" onSubmit={onSubmit}>
        {error && <AuthBanner kind="error">{error}</AuthBanner>}

        <AuthTextField
          label="Email"
          icon="mail"
          type="email"
          inputMode="email"
          autoComplete="username"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
          disabled={busy}
        />

        <PasswordField
          label="Password"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          disabled={busy}
        />

        <PrimaryAuthButton loading={busy} style={{ marginTop: 4 }}>
          {busy ? 'Signing in…' : 'Sign in'}
        </PrimaryAuthButton>

        <p className="au-hint" style={{ textAlign: 'center' }}>
          Access is restricted to shop owners, operators and staff. All actions are audited.
        </p>
      </form>

      <div className="au-pane-foot" style={{ marginTop: 'auto', paddingTop: 24 }}>
        Printelyx · Operator console
      </div>
    </AuthShell>
  );
}
