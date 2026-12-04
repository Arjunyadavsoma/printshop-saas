'use client';

/**
 * PRINTELYX operator console — sign-in gate.
 *
 * Renders while the console session is unauthenticated (Phase 2: every
 * /api/console/* endpoint now requires a server-verified JWT). Uses the
 * platform's real credential store via POST /api/v1/auth/login — the same
 * accounts as the main web app. No demo bypass.
 */

import { useState, type FormEvent } from 'react';
import { useAuth } from './auth';

export function LoginView() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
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
    <main className="login-wrap" aria-label="Sign in to the PRINTELYX operator console">
      <form className="login-card" onSubmit={onSubmit}>
        <div className="login-brand" aria-hidden="true">PX</div>
        <h1>PRINTELYX Console</h1>
        <p className="login-sub">Sign in with your shopkeeper account.</p>

        <label htmlFor="login-email" className="login-label">Email</label>
        <input
          id="login-email"
          type="email"
          autoComplete="username"
          className="login-input"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
          disabled={busy}
        />

        <label htmlFor="login-password" className="login-label">Password</label>
        <input
          id="login-password"
          type="password"
          autoComplete="current-password"
          className="login-input"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          disabled={busy}
        />

        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="login-submit" disabled={busy || !email || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>

        <p className="login-note">
          Access is restricted to shop owners, operators and staff. All actions are audited.
        </p>
      </form>
    </main>
  );
}
