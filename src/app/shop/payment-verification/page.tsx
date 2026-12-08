'use client';

/**
 * /shop/payment-verification — shopkeeper payment setup.
 *
 * ONE page where the shopkeeper controls how customers pay and how payments
 * get verified. Three real sections, all wired to live APIs (no mock data):
 *
 *   1. How customers pay — acceptance mode (UPI QR / Cash / UPI+Cash /
 *      Razorpay) + the UPI ID the QR is built from. Saves via
 *      PATCH /api/v1/shops/me (paymentMethods, cashOnPickup, upiId).
 *   2. Razorpay gateway — connect (key id + secret), see masked status,
 *      disconnect. PUT/DELETE /api/v1/shops/me/payment-credentials
 *      (AES-256-GCM encrypted at rest; the API never returns secrets).
 *   3. Gmail payment reader — connect the shop's Google account so
 *      payment-confirmation emails are read automatically and UTRs are
 *      matched to orders (GET /gmail/status, GET /gmail/connect redirect,
 *      POST /gmail/disconnect).
 *
 * The verification EVENT FEED (PaymentEventAudit) intentionally lives only
 * on /shop/payments, next to the actual confirm/reject actions — this page
 * previously rendered a second copy of the same feed, which duplicated its
 * search/filters/pagination and split the audit trail across two places.
 * Verifying individual payments also happens on /shop/payments.
 *
 * Layout: desktop-first (mode selector full width, integrations side by
 * side at xl), single column on mobile. Shared Clear tokens + shop shell.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useApiClient } from '@/components/portal/use-api-client';
import { GoogleMark } from '@/components/clear/provider-marks';
import {
  Group,
  TintedButton,
  ShopPageHeader,
  SkeletonSecondary,
} from '@/components/clear';
import {
  QrCode,
  Banknote,
  Layers,
  Zap,
  Check,
  Loader2,
  Plug,
  Unplug,
  Mail,
  ShieldCheck,
  ExternalLink,
} from 'lucide-react';

interface ShopInfo {
  upiId: string;
  paymentMethods: 'upi' | 'cash' | 'both' | 'split';
  cashOnPickup: boolean;
}

type RazorpayStatus = {
  connected: boolean;
  keyId?: string | null;
  env?: string | null;
  webhookConfigured?: boolean;
  contactPhone?: string | null;
};

type CredentialsStatus = {
  providers?: { razorpay?: RazorpayStatus };
};

type GmailStatus = {
  connected: boolean;
  email?: string;
  status?: string;
  lastSyncAt?: string | null;
  syncError?: string | null;
  matchedCount?: number;
  pendingReviewCount?: number;
};

type PayMode = 'upi' | 'cash' | 'both' | 'razorpay';

/** Map the stored acceptance enum to the UI mode. The API also stores
 * 'split' (UPI now, cash balance at pickup — a legacy registration value
 * not offered in this UI); it displays as 'both' and is only rewritten
 * when the shopkeeper picks a different mode. */
function toUIMode(pm: ShopInfo['paymentMethods'] | undefined, rzpConnected: boolean): PayMode {
  if (rzpConnected && pm === 'upi') return 'razorpay';
  if (pm === 'cash') return 'cash';
  if (pm === 'upi') return 'upi';
  return 'both'; // 'both' | 'split' | undefined
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-group)] border border-[var(--hairline)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)] sm:p-5">
      <h2 className="text-[16px] font-bold leading-tight text-[var(--label)]">{title}</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-[var(--label-2)]">{description}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function InlineNote({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'error' | 'success';
  children: React.ReactNode;
}) {
  const cls =
    tone === 'error'
      ? 'border-[var(--danger)]/30 bg-[var(--danger-tint)] text-[var(--danger)]'
      : tone === 'success'
        ? 'border-[var(--success)]/30 bg-[var(--success-tint)] text-[var(--success-text)]'
        : 'border-[var(--hairline)] bg-[var(--fill)] text-[var(--label-2)]';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-[10px] border px-3 py-2 text-[13px] leading-relaxed ${cls}`}>
      {children}
    </div>
  );
}

const INPUT_CLASS =
  'h-11 w-full rounded-[10px] border border-[var(--hairline)] bg-[var(--surface)] px-3 text-[14px] text-[var(--label)] placeholder:text-[var(--label-3)] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-tint)] disabled:opacity-60';

const LABEL_CLASS = 'text-[13px] font-semibold text-[var(--label-2)]';

export default function PaymentVerificationPage() {
  const api = useApiClient();

  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [mode, setMode] = useState<PayMode>('both');
  const [upiId, setUpiId] = useState('');
  const [upiIdDraft, setUpiIdDraft] = useState('');
  const [savingMode, setSavingMode] = useState(false);
  const [savingUpi, setSavingUpi] = useState(false);
  const [modeError, setModeError] = useState<string | null>(null);
  const [modeSaved, setModeSaved] = useState(false);

  const [rzp, setRzp] = useState<RazorpayStatus | null>(null);
  const [rzpFormOpen, setRzpFormOpen] = useState(false);
  const [rzpKeyId, setRzpKeyId] = useState('');
  const [rzpKeySecret, setRzpKeySecret] = useState('');
  const [rzpWebhookSecret, setRzpWebhookSecret] = useState('');
  const [rzpEnv, setRzpEnv] = useState<'test' | 'live'>('test');
  const [rzpSaving, setRzpSaving] = useState(false);
  const [rzpError, setRzpError] = useState<string | null>(null);

  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailError, setGmailError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [shopR, credsR, gmailR] = await Promise.all([
        api.request<{ data?: ShopInfo }>('GET', '/api/v1/shops/me'),
        api.request<{ data?: CredentialsStatus }>('GET', '/api/v1/shops/me/payment-credentials'),
        api.request<{ data?: GmailStatus }>('GET', '/api/v1/shops/me/gmail/status'),
      ]);
      if (shopR.status === 200 && shopR.data?.data) {
        const s = shopR.data.data;
        setShop(s);
        setUpiId(s.upiId ?? '');
        setUpiIdDraft(s.upiId ?? '');
        const rzpConnected = credsR.status === 200 && credsR.data?.data?.providers?.razorpay?.connected;
        setMode(toUIMode(s.paymentMethods, Boolean(rzpConnected)));
      } else if (shopR.status === 401) {
        setLoadError('Session expired — sign in again.');
      } else {
        setLoadError(`Could not load your shop settings (server responded ${shopR.status}).`);
      }
      if (credsR.status === 200 && credsR.data?.data?.providers?.razorpay) {
        setRzp(credsR.data.data.providers.razorpay);
      }
      if (gmailR.status === 200 && gmailR.data?.data) {
        setGmail(gmailR.data.data);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api.token) return;
    void load();
  }, [api.token, load]);

  useEffect(() => {
    document.title = 'Payment verification · Printelyx';
  }, []);

  const saveMode = async (next: PayMode) => {
    if (!shop || savingMode) return;
    setMode(next);
    setModeError(null);
    setModeSaved(false);
    setSavingMode(true);
    try {
      const paymentMethods = next === 'razorpay' ? 'upi' : next;
      const cashOnPickup = next === 'cash' || next === 'both';
      const r = await api.request<{ data?: ShopInfo }>('PATCH', '/api/v1/shops/me', {
        body: { paymentMethods, cashOnPickup },
      });
      if (r.status !== 200) {
        setModeError((r.data as { error?: { message?: string } })?.error?.message ?? `Could not save (server responded ${r.status}).`);
        // Revert the UI selection to the last-known server state.
        setMode(toUIMode(shop.paymentMethods, rzp?.connected === true));
        return;
      }
      setShop((s) => (s ? { ...s, paymentMethods, cashOnPickup } : s));
      setModeSaved(true);
      window.setTimeout(() => setModeSaved(false), 2500);
    } catch (err) {
      setModeError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setSavingMode(false);
    }
  };

  const saveUpiId = async () => {
    if (!shop || savingUpi) return;
    setSavingUpi(true);
    setModeError(null);
    try {
      const r = await api.request<{ data?: ShopInfo }>('PATCH', '/api/v1/shops/me', {
        body: { upiId: upiIdDraft.trim() },
      });
      if (r.status !== 200) {
        setModeError((r.data as { error?: { message?: string } })?.error?.message ?? `Could not save the UPI ID (server responded ${r.status}).`);
        setUpiIdDraft(upiId);
        return;
      }
      setUpiId(upiIdDraft.trim());
      setShop((s) => (s ? { ...s, upiId: upiIdDraft.trim() } : s));
    } catch (err) {
      setModeError(err instanceof Error ? err.message : 'Network error');
      setUpiIdDraft(upiId);
    } finally {
      setSavingUpi(false);
    }
  };

  const connectRazorpay = async () => {
    if (rzpSaving) return;
    setRzpError(null);
    if (!/^rzp_(test|live)_/.test(rzpKeyId.trim())) {
      setRzpError('Key ID must start with rzp_test_ or rzp_live_.');
      return;
    }
    if (rzpKeySecret.trim().length < 8) {
      setRzpError('Enter the key secret from your Razorpay dashboard.');
      return;
    }
    setRzpSaving(true);
    try {
      const r = await api.request<{ data?: CredentialsStatus }>('PUT', '/api/v1/shops/me/payment-credentials', {
        body: {
          provider: 'razorpay',
          authVersion: 'razorpay',
          keyId: rzpKeyId.trim(),
          keySecret: rzpKeySecret.trim(),
          ...(rzpWebhookSecret.trim() ? { webhookSecret: rzpWebhookSecret.trim() } : {}),
          env: rzpEnv,
        },
      });
      if (r.status !== 200) {
        setRzpError((r.data as { error?: { message?: string } })?.error?.message ?? `Could not save Razorpay keys (server responded ${r.status}).`);
        return;
      }
      setRzp(r.data?.data?.providers?.razorpay ?? { connected: true });
      setRzpFormOpen(false);
      setRzpKeyId('');
      setRzpKeySecret('');
      setRzpWebhookSecret('');
    } catch (err) {
      setRzpError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setRzpSaving(false);
    }
  };

  const disconnectRazorpay = async () => {
    if (rzpSaving) return;
    setRzpSaving(true);
    setRzpError(null);
    try {
      const r = await api.request('DELETE', '/api/v1/shops/me/payment-credentials?provider=razorpay');
      if (r.status !== 200) {
        setRzpError((r.data as { error?: { message?: string } })?.error?.message ?? `Could not disconnect (server responded ${r.status}).`);
        return;
      }
      setRzp({ connected: false });
      if (mode === 'razorpay') setMode('upi');
    } catch (err) {
      setRzpError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setRzpSaving(false);
    }
  };

  const disconnectGmail = async () => {
    if (gmailBusy) return;
    setGmailBusy(true);
    setGmailError(null);
    try {
      const r = await api.request('POST', '/api/v1/shops/me/gmail/disconnect', { body: {} });
      if (r.status !== 200) {
        setGmailError((r.data as { error?: { message?: string } })?.error?.message ?? `Could not disconnect (server responded ${r.status}).`);
        return;
      }
      setGmail({ connected: false });
    } catch (err) {
      setGmailError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setGmailBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-4" role="status">
        <ShopPageHeader title="Payment verification" description="Choose how customers pay, connect gateways, and let Gmail verify payments for you." />
        <Group>
          <SkeletonSecondary lines={2} />
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <SkeletonSecondary lines={3} />
            <div className="hidden sm:block"><SkeletonSecondary lines={3} /></div>
            <div className="hidden xl:block"><SkeletonSecondary lines={3} /></div>
            <div className="hidden xl:block"><SkeletonSecondary lines={3} /></div>
          </div>
        </Group>
        <Group>
          <SkeletonSecondary lines={4} />
        </Group>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-col gap-4">
        <ShopPageHeader title="Payment verification" description="Choose how customers pay, connect gateways, and let Gmail verify payments for you." />
        <InlineNote tone="error">{loadError}</InlineNote>
        {/* FIX: the error state was a dead end — a retry now recovers
            without a full page reload. */}
        <div>
          <TintedButton onClick={() => void load()}>Try again</TintedButton>
        </div>
      </div>
    );
  }

  const MODES: { id: PayMode; label: string; description: string; icon: typeof QrCode }[] = [
    {
      id: 'upi',
      label: 'UPI QR',
      description: 'Customers scan your QR and pay by UPI. You verify each payment from the Payments tab.',
      icon: QrCode,
    },
    {
      id: 'cash',
      label: 'Cash only',
      description: 'Pay at pickup — no online payment. Orders go straight to the queue.',
      icon: Banknote,
    },
    {
      id: 'both',
      label: 'UPI + Cash',
      description: 'Customer chooses at checkout: scan the QR or pay cash at pickup.',
      icon: Layers,
    },
    {
      id: 'razorpay',
      label: 'Razorpay gateway',
      description: 'Card / UPI / wallet checkout with automatic verification. Connect keys below.',
      icon: Zap,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <ShopPageHeader
        title="Payment verification"
        description="Choose how customers pay, connect gateways, and let Gmail verify payments for you."
        actions={
          <Link
            href="/shop/payments"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-input)] border border-[var(--hairline)] bg-[var(--surface)] px-4 text-[13px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill)]"
          >
            Verify pending payments
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </Link>
        }
      />

      <SectionCard
        title="How customers pay you"
        description="Pick the checkout experience. You can change this at any time — existing orders keep the method they were placed with."
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MODES.map((m) => {
            const selected = mode === m.id;
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => void saveMode(m.id)}
                aria-pressed={selected}
                disabled={savingMode}
                className={`flex min-h-[44px] flex-col items-start gap-2 rounded-[14px] border p-4 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-60 ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-tint)] shadow-[var(--shadow-accent-active)]'
                    : 'border-[var(--hairline)] bg-[var(--surface)] hover:border-[var(--accent)]/50 hover:bg-[var(--fill)]'
                }`}
              >
                <span className="flex w-full items-center justify-between">
                  <Icon className={`size-5 ${selected ? 'text-[var(--accent)]' : 'text-[var(--label-3)]'}`} aria-hidden="true" />
                  {selected && (
                    <span className="flex size-5 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                      {savingMode ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Check className="size-3" aria-hidden="true" />
                      )}
                    </span>
                  )}
                </span>
                <span className="text-[14px] font-bold text-[var(--label)]">{m.label}</span>
                <span className="text-[12px] leading-relaxed text-[var(--label-2)]">{m.description}</span>
              </button>
            );
          })}
        </div>

        {modeError && (
          <div className="mt-3">
            <InlineNote tone="error">{modeError}</InlineNote>
          </div>
        )}
        {modeSaved && (
          <div className="mt-3">
            <InlineNote tone="success">Saved — customers now see the new payment option.</InlineNote>
          </div>
        )}

        {(mode === 'upi' || mode === 'both' || mode === 'razorpay') && (
          <div className="mt-4 rounded-[12px] border border-[var(--hairline)] bg-[var(--fill)]/60 p-4">
            <label htmlFor="upi-id" className={LABEL_CLASS}>
              UPI ID (the QR customers scan)
            </label>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                id="upi-id"
                value={upiIdDraft}
                onChange={(e) => setUpiIdDraft(e.target.value)}
                placeholder="e.g. yourshop@okhdfcbank"
                disabled={savingUpi}
                className={INPUT_CLASS}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => void saveUpiId()}
                disabled={savingUpi || upiIdDraft.trim() === upiId || !upiIdDraft.trim()}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[10px] bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--on-accent)] transition-colors hover:bg-[var(--accent-press)] disabled:opacity-50"
              >
                {savingUpi && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {upiId && upiIdDraft.trim() === upiId ? 'Saved' : 'Save UPI ID'}
              </button>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--label-3)]">
              Payments go directly to your bank — Printelyx holds no money and takes 0% commission on orders. Shop subscription plans are separate and billed to you, never taken from customer payments.{' '}
              <Link href="/shop/qr-poster" className="font-semibold text-[var(--accent)] hover:underline">
                Print your QR poster →
              </Link>
            </p>
          </div>
        )}
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SectionCard
          title="Razorpay gateway"
          description="Automatic verification — card, UPI and wallet payments are confirmed by Razorpay webhooks with no manual checking."
        >
          {rzp?.connected ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-start gap-3 rounded-[12px] border border-[var(--success)]/30 bg-[var(--success-tint)] p-3">
                <ShieldCheck className="mt-0.5 size-5 shrink-0 text-[var(--success)]" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-[var(--success-text)]">Razorpay connected</p>
                  <dl className="mt-1 space-y-0.5 text-[12px] text-[var(--label-2)]">
                    <div className="flex gap-2">
                      <dt className="font-semibold">Key:</dt>
                      <dd className="truncate font-mono">{rzp.keyId ?? '—'}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="font-semibold">Mode:</dt>
                      <dd>{rzp.env === 'live' ? 'Live' : 'Test'}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="font-semibold">Webhook:</dt>
                      <dd>{rzp.webhookConfigured ? 'Configured' : 'Not set (optional)'}</dd>
                    </div>
                  </dl>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setRzpFormOpen((o) => !o)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-[var(--hairline)] bg-[var(--surface)] px-4 text-[13px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill)]"
                >
                  <Plug className="size-4" aria-hidden="true" />
                  {rzpFormOpen ? 'Close' : 'Replace keys'}
                </button>
                <button
                  type="button"
                  onClick={() => void disconnectRazorpay()}
                  disabled={rzpSaving}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-[var(--danger)]/30 bg-[var(--surface)] px-4 text-[13px] font-semibold text-[var(--danger)] transition-colors hover:bg-[var(--danger-tint)] disabled:opacity-50"
                >
                  {rzpSaving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Unplug className="size-4" aria-hidden="true" />}
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <InlineNote>
                Not connected. Customers pay by scanning your UPI QR and you verify manually — or connect
                Razorpay for automatic checkout and verification.
              </InlineNote>
              <button
                type="button"
                onClick={() => setRzpFormOpen((o) => !o)}
                className="inline-flex min-h-[44px] w-fit items-center gap-2 rounded-[10px] bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--on-accent)] transition-colors hover:bg-[var(--accent-press)]"
              >
                <Plug className="size-4" aria-hidden="true" />
                {rzpFormOpen ? 'Close' : 'Connect Razorpay'}
              </button>
            </div>
          )}

          {rzpFormOpen && (
            <form
              className="mt-4 flex flex-col gap-3 rounded-[12px] border border-[var(--hairline)] bg-[var(--fill)]/60 p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void connectRazorpay();
              }}
            >
              <div>
                <label htmlFor="rzp-key-id" className={LABEL_CLASS}>
                  Key ID
                </label>
                <input
                  id="rzp-key-id"
                  value={rzpKeyId}
                  onChange={(e) => setRzpKeyId(e.target.value)}
                  placeholder="rzp_test_… or rzp_live_…"
                  disabled={rzpSaving}
                  className={`mt-1.5 ${INPUT_CLASS} font-mono`}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div>
                <label htmlFor="rzp-key-secret" className={LABEL_CLASS}>
                  Key secret
                </label>
                <input
                  id="rzp-key-secret"
                  type="password"
                  value={rzpKeySecret}
                  onChange={(e) => setRzpKeySecret(e.target.value)}
                  placeholder="From Settings → API Keys in your Razorpay dashboard"
                  disabled={rzpSaving}
                  className={`mt-1.5 ${INPUT_CLASS}`}
                  autoComplete="off"
                />
              </div>
              <div>
                <label htmlFor="rzp-webhook-secret" className={LABEL_CLASS}>
                  Webhook secret <span className="font-normal text-[var(--label-3)]">(optional)</span>
                </label>
                <input
                  id="rzp-webhook-secret"
                  type="password"
                  value={rzpWebhookSecret}
                  onChange={(e) => setRzpWebhookSecret(e.target.value)}
                  placeholder="Only if you configured the Razorpay webhook"
                  disabled={rzpSaving}
                  className={`mt-1.5 ${INPUT_CLASS}`}
                  autoComplete="off"
                />
              </div>
              <div>
                <span className={LABEL_CLASS}>Mode</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {(['test', 'live'] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      onClick={() => setRzpEnv(env)}
                      aria-pressed={rzpEnv === env}
                      className={`flex min-h-[44px] items-center justify-center rounded-[10px] border text-[13px] font-semibold transition-colors ${
                        rzpEnv === env
                          ? 'border-[var(--accent)] bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'
                          : 'border-[var(--hairline)] bg-[var(--surface)] text-[var(--label-2)] hover:bg-[var(--fill)]'
                      }`}
                    >
                      {env === 'test' ? 'Test' : 'Live'}
                    </button>
                  ))}
                </div>
              </div>
              {rzpError && <InlineNote tone="error">{rzpError}</InlineNote>}
              <button
                type="submit"
                disabled={rzpSaving}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] bg-[var(--accent)] px-4 text-[13px] font-semibold text-[var(--on-accent)] transition-colors hover:bg-[var(--accent-press)] disabled:opacity-50"
              >
                {rzpSaving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                Save keys
              </button>
              <p className="text-[12px] leading-relaxed text-[var(--label-3)]">
                Keys are encrypted (AES-256-GCM) before storage and never displayed again — only a masked
                key ID is shown.
              </p>
            </form>
          )}
        </SectionCard>

        <SectionCard
          title="Gmail payment reader"
          description="Connect your shop's Google account and Printelyx automatically reads payment-confirmation emails, matches UTRs to orders, and verifies payments for you."
        >
          {gmail?.connected ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-start gap-3 rounded-[12px] border border-[var(--success)]/30 bg-[var(--success-tint)] p-3">
                <GoogleMark />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-[var(--success-text)]">Reading payments automatically</p>
                  <dl className="mt-1 space-y-0.5 text-[12px] text-[var(--label-2)]">
                    <div className="flex gap-2">
                      <dt className="font-semibold">Account:</dt>
                      <dd className="truncate" title={gmail.email ?? undefined}>{gmail.email ?? '—'}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="font-semibold">Matched:</dt>
                      <dd>{gmail.matchedCount ?? 0} payments verified</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="font-semibold">Needs review:</dt>
                      <dd>{gmail.pendingReviewCount ?? 0}</dd>
                    </div>
                    {gmail.lastSyncAt && (
                      <div className="flex gap-2">
                        <dt className="font-semibold">Last sync:</dt>
                        <dd>{new Date(gmail.lastSyncAt).toLocaleString('en-IN')}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              </div>
              {gmail.syncError && (
                <InlineNote tone="error">
                  Last sync problem: {gmail.syncError}. Check the account or reconnect below.
                </InlineNote>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void disconnectGmail()}
                  disabled={gmailBusy}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] border border-[var(--danger)]/30 bg-[var(--surface)] px-4 text-[13px] font-semibold text-[var(--danger)] transition-colors hover:bg-[var(--danger-tint)] disabled:opacity-50"
                >
                  {gmailBusy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Unplug className="size-4" aria-hidden="true" />}
                  Disconnect
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <InlineNote>
                Not connected. Without it you verify each UPI payment manually from the Payments tab
                (the customer's UTR vs your UPI app).
              </InlineNote>
              <a
                href="/api/v1/shops/me/gmail/connect"
                className="inline-flex min-h-[52px] w-fit items-center justify-center gap-2.5 rounded-full border border-[var(--hairline)] bg-[var(--surface)] px-6 text-[15px] font-semibold text-[var(--label)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              >
                <GoogleMark />
                Connect Google account
              </a>
              {gmailError && <InlineNote tone="error">{gmailError}</InlineNote>}
              <p className="text-[12px] leading-relaxed text-[var(--label-3)]">
                <Mail className="mr-1 inline size-3.5 align-[-2px]" aria-hidden="true" />
                Printelyx only reads payment-confirmation emails — it can never send mail or read anything
                else. You can revoke access at any time.
              </p>
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
