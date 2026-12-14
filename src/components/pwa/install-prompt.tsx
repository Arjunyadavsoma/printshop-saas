'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Download, X } from 'lucide-react';
import { onPromptAvailable, getDeferredPrompt, type BeforeInstallPromptEvent } from './pwa-register';

/**
 * InstallPrompt — Sprint 5 (plan §5.11): the PWA install prompt TIMED after
 * the first successful order, not on first visit.
 *
 * Gate (all must hold):
 *  1. Chrome/Edge/Android fired `beforeinstallprompt` (a native install is
 *     actually available — otherwise nothing renders; iOS keeps its manual
 *     "Share → Add to Home Screen" route, shown inside the confirmation
 *     step instead).
 *  2. The customer has completed at least one order on this device — the
 *     confirmation step sets `printelyx.completedOrder = 1`. The moment of
 *     proven value, not the moment of arrival.
 *  3. The current path is a CUSTOMER surface (never /shop, /admin or /auth
 *     chrome) and the banner was not dismissed in the last 7 days.
 *  4. Not already installed (appinstalled clears the deferred prompt).
 *
 * The click calls the captured event's own `.prompt()` — the browser's
 * native install UI, not a fake one.
 */

const ORDER_FLAG = 'printelyx.completedOrder';
const DISMISS_KEY = 'printelyx.installDismissedAt';
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
/** Small grace so the banner doesn't overlap the confirmation screen —
 * the customer should read their pickup code first. */
const SHOW_DELAY_MS = 4000;

export function InstallPrompt() {
  const pathname = usePathname() ?? '/';
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const stop = onPromptAvailable((e) => setPromptEvent(e));
    return stop;
  }, []);

  useEffect(() => {
    if (!promptEvent) return;

    // Customer surfaces only — portal/admin/auth never nag about install.
    const isCustomerSurface = !/^\/(shop|admin|auth|sso-callback|dev|console)/.test(pathname);
    if (!isCustomerSurface) return;

    // Timed after the FIRST SUCCESSFUL ORDER, not the first visit.
    const completedOrder = typeof window !== 'undefined' && window.localStorage.getItem(ORDER_FLAG) === '1';
    if (!completedOrder) return;

    // Dismissal cooldown (7 days).
    try {
      const dismissedAt = Number(window.localStorage.getItem(DISMISS_KEY) ?? '0');
      if (Number.isFinite(dismissedAt) && Date.now() - dismissedAt < DISMISS_COOLDOWN_MS) return;
    } catch { /* storage blocked — proceed */ }

    const t = window.setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [promptEvent, pathname]);

  const dismiss = () => {
    try { window.localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignore */ }
    setVisible(false);
  };

  const install = async () => {
    const e = getDeferredPrompt() ?? promptEvent;
    if (!e) return;
    dismiss();
    try { await e.prompt(); } catch { /* browser handles */ }
  };

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-label="Install Printelyx on your phone"
      className="fixed inset-x-0 bottom-[calc(80px+env(safe-area-inset-bottom))] z-40 mx-auto w-[min(420px,calc(100vw-2rem))] rounded-[16px] border border-[var(--hairline)] bg-[var(--ground)] p-4 shadow-[0_8px_32px_-12px_rgba(15,23,42,0.28)]"
    >
      <div className="flex items-center gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent)] font-display text-[20px] font-bold text-[var(--on-accent)]" aria-hidden="true">
          P
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-[var(--label)]">Add Printelyx to your home screen</p>
          <p className="text-[13px] text-[var(--label-2)]">Track your next order in one tap — no browser needed.</p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Not now"
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--label-2)] hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => void install()}
        className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[12px] bg-[var(--accent)] text-[14px] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
      >
        <Download className="size-4" aria-hidden="true" />
        Install app
      </button>
    </div>
  );
}
