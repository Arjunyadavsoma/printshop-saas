'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { ShieldCheck, Smartphone, KeyRound, Lock } from 'lucide-react';
import { AuthShell, AuthBanner, AuthHeader, type AuthPanelHighlight } from '@/components/auth/auth-ui';

/**
 * Shared shell for all six admin authentication screens.
 *
 * v2: renders the platform's UNIFIED auth system (AuthShell, tone=admin)
 * — identical geometry and component family to the customer and
 * shopkeeper auth pages. The admin identity is kept through the steel
 * accent (#334E68), the violet P mark and the dark slate brand panel.
 *
 * The public API (screen / title / subtitle / children / footer /
 * backHref / backLabel + AuthNotice + OtpInput) is unchanged — the six
 * admin screens keep working without import changes.
 */

interface AdminAuthScreenProps {
  /** Screen identity (renders the matching brand-panel highlight). */
  screen: 'login' | 'verify' | 'enroll' | 'backup' | 'failed' | 'locked';
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Optional back link rendered under the card. */
  backHref?: string;
  backLabel?: string;
}

const HIGHLIGHTS: Record<AdminAuthScreenProps['screen'], AuthPanelHighlight[]> = {
  login: [
    { icon: ShieldCheck, text: 'Protected by mandatory two-factor authentication' },
    { icon: Smartphone, text: 'Microsoft Authenticator — time-based one-time codes' },
    { icon: Lock, text: 'Single authorized administrator account' },
  ],
  verify: [
    { icon: Smartphone, text: 'Open Microsoft Authenticator on your phone' },
    { icon: ShieldCheck, text: 'A fresh code is required on every sign-in' },
    { icon: Lock, text: 'Codes are single-use — replay is blocked' },
  ],
  enroll: [
    { icon: Smartphone, text: 'Scan once with Microsoft Authenticator' },
    { icon: KeyRound, text: 'Backup codes for lockout recovery' },
    { icon: ShieldCheck, text: 'Activation requires a live code check' },
  ],
  backup: [
    { icon: KeyRound, text: 'Each backup code works exactly once' },
    { icon: Lock, text: 'Shown only now — stored only as hashes' },
    { icon: ShieldCheck, text: 'Use one to sign in without your phone' },
  ],
  failed: [
    { icon: ShieldCheck, text: 'Sessions and codes expire quickly by design' },
    { icon: Lock, text: 'Repeated attempts temporarily lock the account' },
  ],
  locked: [
    { icon: Lock, text: 'Temporary lock after repeated failed attempts' },
    { icon: ShieldCheck, text: 'The lock lifts automatically — nothing to reset' },
  ],
};

export function AdminAuthScreen({
  screen,
  title,
  subtitle,
  children,
  footer,
  backHref,
  backLabel,
}: AdminAuthScreenProps) {
  return (
    <AuthShell
      tone="admin"
      portal="Admin console"
      panel={{
        eyebrow: 'Platform Administration',
        headline: 'The admin console is protected by defense in depth.',
        highlights: HIGHLIGHTS[screen],
        copyright: 'Admin access is restricted to the authorized administrator',
      }}
      backHref={backHref}
      backLabel={backLabel ?? 'Back to admin login'}
      bottom="Printelyx · Admin authentication · All sign-in attempts are audited"
    >
      <AuthHeader
        icon={<ShieldCheck />}
        title={title}
        subtitle={subtitle}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 24 }}>
        {children}
        {footer && (
          <div style={{ margin: 0, textAlign: 'center', font: 'var(--au-tiny)', lineHeight: 1.6, color: 'var(--au-ink-3)' }}>
            {footer}
          </div>
        )}
      </div>
    </AuthShell>
  );
}

/** A labelled status callout used across the screens. */
export function AuthNotice({
  tone,
  children,
}: {
  tone: 'error' | 'info' | 'success';
  children: ReactNode;
}) {
  return <AuthBanner kind={tone}>{children}</AuthBanner>;
}

/**
 * Six-digit OTP input — auto-advance, backspace, full-code paste,
 * numeric keyboard on mobile, accessible label per box. Renders the
 * shared au-otp styling (identical boxes to the customer /verify page).
 */
export function OtpInput({
  value,
  onChange,
  disabled,
  invalid,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  ariaLabel: string;
}) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = value.padEnd(6, ' ').slice(0, 6).split('');

  const focusBox = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(5, index));
    refs.current[clamped]?.focus();
    refs.current[clamped]?.select();
  }, []);

  useEffect(() => {
    // Auto-focus the first empty box on mount.
    const firstEmpty = digits.findIndex((d) => d === ' ');
    focusBox(firstEmpty === -1 ? 5 : firstEmpty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);

  const setDigit = (index: number, digit: string) => {
    const chars = value.padEnd(6, ' ').split('');
    chars[index] = digit || ' ';
    const joined = chars.join('').replace(/ /g, '');
    onChange(joined.replace(/\D/g, '').slice(0, 6));
    if (digit) focusBox(index + 1);
  };

  return (
    <div
      className="au-otp"
      role="group"
      aria-label={ariaLabel}
      onKeyDown={(e) => {
        if (e.key === 'Backspace') {
          const active = refs.current.findIndex((r) => r === document.activeElement);
          if (active >= 0) {
            e.preventDefault();
            const chars = value.split('');
            if (chars[active]) {
              chars[active] = '';
              onChange(chars.join('').replace(/\D/g, '').slice(0, 6));
            } else {
              focusBox(active - 1);
              if (active > 0 && chars[active - 1]) {
                chars[active - 1] = '';
                onChange(chars.join('').replace(/\D/g, '').slice(0, 6));
              }
            }
          }
        }
      }}
    >
      {digits.map((digit, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          disabled={disabled}
          value={digit.trim()}
          aria-label={`Digit ${i + 1} of 6`}
          aria-invalid={invalid || undefined}
          className={invalid ? 'au-error' : digit.trim() ? 'au-filled' : undefined}
          onChange={(e) => setDigit(i, e.target.value.replace(/\D/g, '').slice(-1))}
          onPaste={(e) => {
            e.preventDefault();
            const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
            if (pasted) {
              onChange(pasted);
              focusBox(Math.min(pasted.length, 5));
            }
          }}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}
