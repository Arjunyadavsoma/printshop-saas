'use client';

import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck, Smartphone, KeyRound, Lock } from 'lucide-react';

/**
 * Shared premium shell for all six admin authentication screens.
 *
 * Design language: the admin console's steel identity — deep slate brand
 * panel (desktop) with the secure-session highlights, white content pane
 * with the form card. Mobile collapses to a single column with a compact
 * brand header. All touch targets ≥ 44px, visible focus states, semantic
 * landmarks, and the footer pinned to the bottom on short content.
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

const HIGHLIGHTS: Record<AdminAuthScreenProps['screen'], { icon: typeof ShieldCheck; text: string }[]> = {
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
  const highlights = HIGHLIGHTS[screen];

  return (
    <div className="flex min-h-screen flex-col bg-white">
      <div className="flex flex-1 flex-col lg:flex-row">
        {/* ── Brand panel (desktop) ─────────────────────────────── */}
        <aside
          className="relative hidden w-[42%] max-w-xl flex-col justify-between overflow-hidden p-10 lg:flex"
          style={{ background: 'linear-gradient(160deg, #0F172A 0%, #1E293B 55%, #334E68 100%)' }}
          aria-hidden="true"
        >
          <div className="flex items-center gap-3">
            <span
              className="flex size-11 items-center justify-center rounded-xl text-lg font-bold text-white"
              style={{ background: '#5B4BC4' }}
            >
              P
            </span>
            <div>
              <p className="text-lg font-semibold text-white">Printelyx</p>
              <p className="text-xs font-medium tracking-wide text-slate-400">Platform Administration</p>
            </div>
          </div>

          <div className="space-y-5">
            <h2 className="max-w-sm text-2xl font-semibold leading-snug text-white">
              The admin console is protected by defense in depth.
            </h2>
            <ul className="space-y-4">
              {highlights.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/10">
                    <Icon className="size-4 text-slate-200" />
                  </span>
                  <span className="text-sm leading-relaxed text-slate-300">{text}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-slate-500">
            © {new Date().getFullYear()} Printelyx · Admin access is restricted to the authorized administrator.
          </p>
        </aside>

        {/* ── Content pane ───────────────────────────────────────── */}
        <main className="flex flex-1 flex-col">
          {/* Mobile brand header */}
          <div className="flex items-center gap-3 px-6 pt-6 lg:hidden">
            <span
              className="flex size-9 items-center justify-center rounded-lg text-base font-bold text-white"
              style={{ background: '#5B4BC4' }}
            >
              P
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">Printelyx Admin</p>
              <p className="text-[11px] font-medium text-slate-500">Platform Administration</p>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center px-5 py-8 sm:px-8">
            <div className="w-full max-w-md">
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
                <div
                  className="mb-5 flex size-12 items-center justify-center rounded-xl"
                  style={{ background: 'rgba(91, 75, 196, 0.08)' }}
                >
                  <ShieldCheck className="size-6" style={{ color: '#5B4BC4' }} aria-hidden="true" />
                </div>
                <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
                {subtitle && (
                  <p className="mt-2 text-sm leading-relaxed text-slate-500">{subtitle}</p>
                )}
                <div className="mt-6">{children}</div>
              </div>

              {footer && <div className="mt-5 text-center text-sm text-slate-500">{footer}</div>}

              {backHref && (
                <div className="mt-5 text-center">
                  <Link
                    href={backHref}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-3 text-sm font-medium text-slate-500 transition-colors hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
                  >
                    <ArrowLeft className="size-4" aria-hidden="true" />
                    {backLabel ?? 'Back to admin login'}
                  </Link>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      <footer className="mt-auto border-t border-slate-100 bg-slate-50/60 px-6 py-3">
        <p className="text-center text-[11px] text-slate-400">
          Printelyx · Admin authentication · All sign-in attempts are audited
        </p>
      </footer>
    </div>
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
  const tones = {
    error: 'border-red-200 bg-red-50 text-red-700',
    info: 'border-slate-200 bg-slate-50 text-slate-600',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  } as const;
  return (
    <div
      role="alert"
      className={`rounded-lg border px-3.5 py-3 text-sm leading-relaxed ${tones[tone]}`}
    >
      {children}
    </div>
  );
}

/**
 * Six-digit OTP input — auto-advance, backspace, full-code paste,
 * numeric keyboard on mobile, accessible label per box.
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
      className="flex justify-between gap-2 sm:gap-3"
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
          className={`h-14 w-full max-w-[64px] rounded-xl border text-center text-xl font-semibold tabular-nums text-slate-900 transition-colors focus:outline-none focus:ring-2 disabled:opacity-60 ${
            invalid
              ? 'border-red-300 focus:border-red-400 focus:ring-red-200'
              : 'border-slate-300 bg-slate-50 focus:border-slate-500 focus:ring-slate-200'
          }`}
        />
      ))}
    </div>
  );
}
