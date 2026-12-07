'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, HelpCircle, ReceiptText } from 'lucide-react';
import { extractOrderToken } from '@/lib/scan-tokens';
import { AppScreen } from '@/components/clear/app-screen';
import { AppCard, ChevronRow, IconTile } from '@/components/clear/app-ui';

/**
 * /track — order lookup by tracking link, tracking token, or order number
 * (Dec 2026 app-screen redesign; the entry point to the Track-order screen).
 *
 * Defect-11 fix (Feature 6): the copy always claimed "or your order
 * number", but the handler only accepted /o/<token> URLs and 32+ hex
 * tokens — a pasted 4-digit order number was rejected with "That does
 * not look like a valid tracking link." Now:
 *
 *   - Tracking link (https://…/o/<token>) → navigate directly.
 *   - Raw 32+ hex token → navigate directly.
 *   - 3–6 digit order number → reveal a phone field; the customer enters
 *     the 10-digit mobile number used at checkout, and POST
 *     /api/v1/o/lookup resolves (orderNumber, phone) → tracking token.
 *     Phone verification is REQUIRED because order numbers are only
 *     ~6 000 values — without it anyone could open other customers'
 *     orders. The token (128-bit) remains the real credential.
 */
export function TrackPageClient() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'link' | 'number'>('link');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);

  /** Detect what the customer pasted/typed and switch mode accordingly. */
  const handleValueChange = (v: string) => {
    setValue(v);
    setError(null);
    const trimmed = v.trim();
    const looksLikeOrderNumber = /^\d{3,6}$/.test(trimmed);
    setMode(looksLikeOrderNumber ? 'number' : 'link');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = value.trim();
    if (!trimmed) { setError('Enter your tracking link or order number.'); return; }

    // Existing behaviors, unchanged: tracking URL or raw token.
    if (trimmed.startsWith('http')) {
      try {
        const url = new URL(trimmed);
        const token = url.pathname.split('/o/')[1];
        if (token) { router.push(`/o/${token}`); return; }
      } catch { /* not a URL */ }
    }
    if (/^[a-f0-9]{32,}$/i.test(trimmed)) { router.push(`/o/${trimmed}`); return; }

    // NEW: order number (3–6 digits) → phone-verified lookup.
    if (/^\d{3,6}$/.test(trimmed)) {
      const digits = phone.replace(/\D/g, '');
      if (digits.length !== 10) {
        setError('Enter the 10-digit mobile number you used for this order — it verifies the order is yours.');
        return;
      }
      if (busy) return;
      setBusy(true);
      try {
        const res = await fetch('/api/v1/o/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderNumber: trimmed, phone: digits }),
        });
        const body = (await res.json()) as { data?: { token: string }; error?: { message?: string } };
        if (!res.ok || !body.data?.token) {
          setError(body.error?.message ?? 'No order found for that order number and phone. Check your receipt and try again.');
          return;
        }
        router.push(`/o/${body.data.token}`);
      } catch {
        setError('Network error — check your connection and try again.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // Bare token typed from a receipt (e.g. KJDNYN) — route it directly,
    // normalised (short tokens uppercase, hex lowercase). After the
    // order-number branch so a 6-digit number still goes to the
    // phone-verified lookup, not to /o/<number>.
    const bareToken = extractOrderToken(trimmed);
    if (bareToken) { router.push(`/o/${bareToken}`); return; }

    setError('That does not look like a tracking link or order number. Paste the link from your receipt, or type your 4-digit order number.');
  };

  return (
    <AppScreen
      title="Track order"
      subtitle="Paste your tracking link from your receipt, or enter your order number with the phone you used."
      desktopWidthClass="lg:max-w-[760px]"
    >
      <AppCard className="mt-5 p-4">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="track-input" className="block text-[13px] font-medium text-[var(--label-2)]">
              Tracking link or order number
            </label>
            <input
              id="track-input"
              type="text"
              value={value}
              onChange={(e) => handleValueChange(e.target.value)}
              placeholder="https://printelyx.cc.cd/o/…  or  4123"
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              className="h-11 w-full rounded-[14px] border border-transparent bg-[var(--fill)] px-4 text-[15px] text-[var(--label)] placeholder:text-[var(--label-3)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-tint)]"
            />
          </div>
          {mode === 'number' && (
            <div className="space-y-1.5">
              <label htmlFor="track-phone" className="block text-[13px] font-medium text-[var(--label-2)]">
                Your mobile number (verifies the order is yours)
              </label>
              <input
                id="track-phone"
                type="tel"
                value={phone}
                onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '').slice(0, 10)); setError(null); }}
                placeholder="98765 43210"
                inputMode="numeric"
                autoComplete="tel"
                aria-describedby="track-phone-hint"
                className="h-11 w-full rounded-[14px] border border-transparent bg-[var(--fill)] px-4 text-[15px] text-[var(--label)] placeholder:text-[var(--label-3)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-tint)]"
              />
              <p id="track-phone-hint" className="text-[12px] text-[var(--label-2)]">
                The 10-digit number you entered at checkout
              </p>
            </div>
          )}
          {error && (
            <p className="text-[13px] leading-relaxed text-[#C0392B]" role="alert">{error}</p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[16px] bg-[var(--accent)] text-[16px] font-bold text-white shadow-[0_8px_24px_-8px_rgb(22_101_224_/_0.5)] transition-all hover:bg-[var(--accent-hover)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-60"
          >
            {busy && <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />}
            {busy ? 'Looking up…' : mode === 'number' ? 'Find my order' : 'Track order'}
          </button>
        </form>
      </AppCard>

      <div className="mt-4 space-y-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:space-y-0">
        <AppCard>
          <ChevronRow
            href="/orders"
            tile={
              <IconTile tone="accent">
                <ReceiptText className="size-5" strokeWidth={2} />
              </IconTile>
            }
            title="My orders"
            subtitle="Orders placed on this device"
          />
        </AppCard>
        <AppCard>
          <ChevronRow
            href="/help"
            tile={
              <IconTile tone="gray">
                <HelpCircle className="size-5" strokeWidth={2} />
              </IconTile>
            }
            title="Help"
            subtitle="Order problems, payments and refunds"
          />
        </AppCard>
      </div>
    </AppScreen>
  );
}
