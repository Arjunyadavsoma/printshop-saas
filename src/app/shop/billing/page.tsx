'use client';

/**
 * /shop/billing — the Phase-I subscription experience (Deliverable 7 §2,
 * rebuilt from the read-only card that "deliberately refused to invent a
 * price").
 *
 * ── The one rule this page obeys ────────────────────────────────────────
 * EVERY money number and every eligibility decision is computed
 * SERVER-SIDE; this page only renders what the APIs return:
 *   - current status  GET /api/v1/shops/me/subscription
 *   - plan catalogue  GET /api/v1/shops/me/subscription/plans   (Phase I.1)
 *   - price quote     GET /api/v1/shops/me/subscription/quote   (Phase F)
 *   - checkout        POST /api/v1/shops/me/subscription/checkout (Phase G)
 *   - cancel/resume   POST …/cancel | …/resume                  (Phase G)
 *   - offers          GET  …/offers                             (Phase F)
 *   - invoices        GET  …/invoices                           (Phase G)
 *   - dev simulate    POST …/dev/simulate                       (test only)
 * All prices arrive as INTEGER PAISE and are formatted for display with
 * formatINRFromPaise only. No client-side math, ever.
 *
 * ── Honesty bars ────────────────────────────────────────────────────────
 *   - Activation is NEVER trusted from the client: after checkout the page
 *     shows "processing" and POLLS the status endpoint until the provider
 *     event (webhook / simulator / admin confirm) lands — up to 2 minutes.
 *   - Invalid coupons surface the server's own (enumeration-safe) message.
 *   - Empty states are real (no invoices = "no invoices", not fake rows).
 *   - A provider that is not configured is not offered.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatINRFromPaise } from '@platform/utils';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  Group,
  TintedButton,
  PrimaryButton,
  DestructiveButton,
  EmptyState,
  SegmentedControl,
  Input,
  RadioRowGroup,
  ShopPageHeader,
  SkeletonSecondary,
} from '@/components/clear';
import {
  Receipt,
  CreditCard,
  BadgeCheck,
  Tag,
  Clock,
  AlertCircle,
  CheckCircle2,
  FlaskConical,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  loadRazorpayCheckout,
  type RazorpayCheckoutInstance,
} from '@/components/billing/load-razorpay';

// ── API payload types (the exact wire shapes the Phase E–G routes return) ──

interface SubscriptionSummaryPayload {
  tier: string;
  planName: string | null;
  planId: string | null;
  status: string; // active | grace | expired | suspended | canceled (legacy vocabulary)
  effectiveTier: string;
  expiresAt: string | null;
  renewsAt: string | null;
  entitlements: string[];
  entitlementsRev: number;
  graceEndsAt: string | null;
  renewalHint: 'renew' | 'upgrade' | null;
}

interface SubscriptionRowPayload {
  id: string;
  planKey: string;
  planVersionId: string;
  billingPeriod: string;
  status: string; // paused | trialing | active | past_due | grace | canceled | expired
  occupying: boolean;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  provider: string; // razorpay | prepaid | manual | simulator
  providerSubscriptionId: string | null;
  amountPaise: number;
  currency: string;
  startedAt: string;
  endedAt: string | null;
  payments?: { total: number; captured: number } | null;
}

interface PlanCardPrice {
  billingPeriod: string;
  currency: string;
  amountPaise: number;
  saleAmountPaise: number | null;
  regionCode: string | null;
}

interface PlanCardPayload {
  id: string;
  key: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isCurrent: boolean;
  version: { id: string; version: number; publishedAt: string | null };
  entitlements: {
    features: string[];
    featureLabels: string[];
    quotas: { maxDevices: number | null; maxPrinters: number | null; maxStaffUsers: number | null };
  };
  prices: PlanCardPrice[];
}

interface PlansResponse {
  plans: PlanCardPayload[];
  total: number;
  regionCode: string | null;
  currentPlanKey: string;
  checkoutProviders: { razorpay: boolean; prepaid: boolean; simulator: boolean };
}

interface QuotePayload {
  snapshotId: string;
  expiresAt: string;
  planKey: string;
  billingPeriod: string;
  currency: string;
  regionCode: string | null;
  listPaise: number;
  discountPaise: number;
  finalPaise: number;
  applied: 'contract' | 'campaign' | 'coupon' | 'none';
  couponId: string | null;
  campaignId: string | null;
  contractId: string | null;
  breakdown: string[];
}

interface CheckoutPayload {
  status: 'pending';
  subscription: SubscriptionRowPayload;
  paymentId: string;
  checkout:
    | { kind: 'razorpay'; keyId: string; subscriptionId: string }
    | { kind: 'simulator'; devSimulateUrl: string }
    | { kind: 'prepaid'; instructions: string };
  endedPreviousSubscriptionId: string | null;
}

interface CampaignOffer {
  id: string;
  name: string;
  description: string | null;
  discountType: string;
  discountValue: number;
  endsAt: string | null;
  appliesToNewSubscribersOnly: boolean;
}

interface CouponOffer {
  id: string;
  description: string | null;
  discountType: string;
  discountValue: number;
  requiresCode: true;
  validUntil: string | null;
  minAmountPaise: number | null;
}

interface OffersResponse {
  automaticCampaigns: CampaignOffer[];
  couponOffers: CouponOffer[];
  contract: {
    id: string;
    planKey: string;
    billingPeriod: string;
    customPricePaise: number;
    currency: string;
    startsAt: string | null;
    endsAt: string | null;
  } | null;
}

interface InvoicePayload {
  id: string;
  invoiceNumber: string;
  planKey: string | null;
  amountPaise: number;
  currency: string;
  issuedAt: string;
  status: string;
  pdfStorageKey: string | null;
}

interface InvoicesResponse {
  invoices: InvoicePayload[];
  total: number;
}

/** The envelope every API answers with: { success, data?, error? }. */
interface Envelope<T> {
  success?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

// ── Local constants + helpers ─────────────────────────────────────────────

const PERIOD_LABELS: Record<string, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};

/** Activation polling: every 4s for at most 2 minutes (the provider event
 *  normally lands within seconds; 2 min covers webhook retries). */
const POLL_INTERVAL_MS = 4000;
const POLL_MAX_MS = 120000;

function periodLabel(period: string): string {
  return PERIOD_LABELS[period] ?? period;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function providerLabel(provider: string): string {
  switch (provider) {
    case 'razorpay':
      return 'Razorpay (UPI AutoPay / card mandate)';
    case 'prepaid':
      return 'Prepaid term (bank/UPI transfer)';
    case 'simulator':
      return 'Test mode (simulator)';
    case 'manual':
      return 'Manual (platform-assisted)';
    default:
      return provider;
  }
}

/** Honest discount label for an offer card (display copy only — the quote
 *  endpoint stays the only price surface). */
function offerDiscountLabel(type: string, value: number): string {
  if (type === 'percent') return `${value}% off`;
  if (type === 'flat_paise') return formatINRFromPaise(value) + ' off';
  return 'Special offer';
}

// ── Status badge (icon + text — never colour-only, Deliverable 7 §7) ─────

interface StatusBadgeSpec {
  label: string;
  /** Clear tint tokens — distinct honest colours per state. */
  cls: string;
}

function subscriptionStatusSpec(summary: SubscriptionSummaryPayload, sub: SubscriptionRowPayload | null): StatusBadgeSpec {
  // The Phase-G billing row is authoritative while it occupies the slot.
  if (sub && sub.occupying) {
    switch (sub.status) {
      case 'active':
        return { label: 'Active', cls: 'bg-[var(--success-tint)] text-[var(--success-text)]' };
      case 'trialing':
        return { label: 'Trial', cls: 'bg-[var(--success-tint)] text-[var(--success-text)]' };
      case 'grace':
        return { label: 'Grace period', cls: 'bg-[var(--warning-tint)] text-[var(--warning-text)]' };
      case 'past_due':
        return { label: 'Payment failed', cls: 'bg-[var(--danger-tint)] text-[var(--danger-text)]' };
      case 'paused':
        return { label: 'Awaiting payment', cls: 'bg-[var(--warning-tint)] text-[var(--warning-text)]' };
      default:
        return { label: sub.status, cls: 'bg-[var(--fill)] text-[var(--label-2)]' };
    }
  }
  switch (summary.status) {
    case 'active':
      return { label: 'Active', cls: 'bg-[var(--success-tint)] text-[var(--success-text)]' };
    case 'grace':
      return { label: 'Grace period', cls: 'bg-[var(--warning-tint)] text-[var(--warning-text)]' };
    case 'past_due':
      return { label: 'Payment failed', cls: 'bg-[var(--danger-tint)] text-[var(--danger-text)]' };
    case 'suspended':
      return { label: 'Suspended', cls: 'bg-[var(--danger-tint)] text-[var(--danger-text)]' };
    case 'expired':
      return { label: 'Expired', cls: 'bg-[var(--fill)] text-[var(--label-2)]' };
    case 'canceled':
      return { label: 'Cancelled', cls: 'bg-[var(--fill)] text-[var(--label-2)]' };
    default:
      return { label: summary.status, cls: 'bg-[var(--fill)] text-[var(--label-2)]' };
  }
}

function SubscriptionStatusBadge({
  summary,
  sub,
}: {
  summary: SubscriptionSummaryPayload;
  sub: SubscriptionRowPayload | null;
}) {
  const spec = subscriptionStatusSpec(summary, sub);
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${spec.cls}`}
    >
      {spec.label === 'Active' || spec.label === 'Trial' ? (
        <CheckCircle2 className="size-3.5" aria-hidden="true" />
      ) : (
        <AlertCircle className="size-3.5" aria-hidden="true" />
      )}
      {spec.label}
    </span>
  );
}

// ── Checkout flow state ──────────────────────────────────────────────────

type CheckoutStage =
  | { kind: 'idle' }
  | { kind: 'opening' }
  | { kind: 'razorpay-open' }
  | { kind: 'pending'; provider: string }
  | { kind: 'success' }
  | { kind: 'dismissed' }
  | { kind: 'timed-out'; provider: string }
  | { kind: 'error'; message: string };

// ── The page ─────────────────────────────────────────────────────────────

export default function ShopBillingPage() {
  const api = useApiClient();

  // ── Loaded data (all server-computed) ──
  const [summary, setSummary] = useState<SubscriptionSummaryPayload | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionRowPayload | null>(null);
  const [plansData, setPlansData] = useState<PlansResponse | null>(null);
  const [offers, setOffers] = useState<OffersResponse | null>(null);
  const [invoices, setInvoices] = useState<InvoicesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalogueDisabled, setCatalogueDisabled] = useState(false);

  // ── Plan selection + quote flow ──
  const [period, setPeriod] = useState<string>('monthly');
  const [selectedPlan, setSelectedPlan] = useState<PlanCardPayload | null>(null);
  const [quote, setQuote] = useState<QuotePayload | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const couponFieldRef = useRef<HTMLInputElement | null>(null);
  const plansSectionRef = useRef<HTMLDivElement | null>(null);

  // ── Checkout flow ──
  const [checkoutProvider, setCheckoutProvider] = useState<string>('prepaid');
  const [checkoutStage, setCheckoutStage] = useState<CheckoutStage>({ kind: 'idle' });
  /** Prepaid instructions from the checkout response — rendered inside the
   *  checkout panel (honest "awaiting payment confirmation" copy). */
  const [prepaidInstructions, setPrepaidInstructions] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Lifecycle action state (cancel/resume) ──
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Billing · Printelyx';
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  // ── Data loading ──
  const loadAll = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = opts?.silent ?? false;
      if (!silent) setLoading(true);
      setLoadError(null);
      try {
        const [statusR, plansR, offersR, invoicesR] = await Promise.all([
          api.request<Envelope<{ summary: SubscriptionSummaryPayload; subscription: SubscriptionRowPayload | null }>>(
            'GET',
            '/api/v1/shops/me/subscription',
          ),
          api.request<Envelope<PlansResponse>>('GET', '/api/v1/shops/me/subscription/plans'),
          api.request<Envelope<OffersResponse>>('GET', '/api/v1/shops/me/subscription/offers'),
          api.request<Envelope<InvoicesResponse>>('GET', '/api/v1/shops/me/subscription/invoices'),
        ]);

        if (statusR.status === 503 || plansR.status === 503) {
          // SUBSCRIPTIONS_DISABLED — the Phase-E rollback switch is off.
          setCatalogueDisabled(true);
          setSummary(null);
          setSubscription(null);
          return;
        }
        setCatalogueDisabled(false);

        if (statusR.status === 200 && statusR.data?.data) {
          setSummary(statusR.data.data.summary);
          setSubscription(statusR.data.data.subscription);
        } else if (statusR.status === 401) {
          setLoadError('Session expired. Please log in again.');
          return;
        } else if (!silent) {
          setLoadError(`Could not load your subscription status (server responded ${statusR.status}).`);
        }

        if (plansR.status === 200 && plansR.data?.data) setPlansData(plansR.data.data);
        if (offersR.status === 200 && offersR.data?.data) setOffers(offersR.data.data);
        if (invoicesR.status === 200 && invoicesR.data?.data) setInvoices(invoicesR.data.data);
      } catch (err) {
        if (!silent) setLoadError(err instanceof Error ? err.message : 'Network error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (!api.token) return;
    void loadAll();
  }, [api.token, loadAll]);

  // Default the checkout provider to Razorpay when it is configured.
  useEffect(() => {
    if (plansData?.checkoutProviders.razorpay) setCheckoutProvider('razorpay');
    else if (plansData) setCheckoutProvider('prepaid');
  }, [plansData]);

  // ── Derived values ──
  const periods = useMemo(() => {
    if (!plansData) return ['monthly'];
    const set = new Set<string>();
    for (const p of plansData.plans) for (const price of p.prices) set.add(price.billingPeriod);
    // Deterministic order: the canonical catalogue order.
    const order = ['monthly', 'quarterly', 'half_yearly', 'yearly'];
    const present = order.filter((p) => set.has(p));
    return present.length > 0 ? present : ['monthly'];
  }, [plansData]);

  // Keep the selected period valid when the catalogue loads/changes.
  useEffect(() => {
    if (periods.length > 0 && !periods.includes(period)) setPeriod(periods[0]);
  }, [periods, period]);

  const currentPlanCard = useMemo(
    () => plansData?.plans.find((p) => p.isCurrent) ?? null,
    [plansData],
  );

  /** The plan the shop is effectively on (billing row first, legacy tier second). */
  const effectivePlanKey = subscription?.occupying
    ? subscription.planKey
    : (summary?.effectiveTier ?? summary?.tier ?? 'free');

  const isFreeTier = effectivePlanKey === 'free';

  /** A lapsed/past-due subscription needs a renewal CTA (renewalHint or the
   *  billing row's own state machine) — the exact Deliverable 7 §1 matrix. */
  const needsRenewal =
    summary?.renewalHint === 'renew' ||
    (subscription?.occupying && ['past_due', 'grace', 'expired'].includes(subscription.status));

  const scrollToPlans = useCallback(() => {
    plansSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // Move focus to the section so keyboard users land there too.
    plansSectionRef.current?.focus?.();
  }, []);

  // ── Quote flow ──
  const fetchQuote = useCallback(
    async (planKey: string, billingPeriod: string, coupon: string | null) => {
      setQuoteLoading(true);
      setQuoteError(null);
      try {
        const qs = new URLSearchParams({ plan: planKey, period: billingPeriod });
        if (coupon) qs.set('coupon', coupon);
        const r = await api.request<Envelope<QuotePayload>>(
          'GET',
          `/api/v1/shops/me/subscription/quote?${qs.toString()}`,
        );
        if (r.status === 200 && r.data?.data) {
          setQuote(r.data.data);
          setQuoteError(null);
        } else {
          // The server's own message verbatim — coupon errors are
          // enumeration-safe and eligibility-specific by design.
          setQuote(null);
          setQuoteError(
            r.data?.error?.message ?? `The quote could not be computed (server responded ${r.status}).`,
          );
        }
      } catch (err) {
        setQuote(null);
        setQuoteError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setQuoteLoading(false);
      }
    },
    [api],
  );

  const selectPlan = useCallback(
    (plan: PlanCardPayload) => {
      setSelectedPlan(plan);
      setQuote(null);
      setQuoteError(null);
      setAppliedCoupon(null);
      setCouponInput('');
      setCheckoutStage({ kind: 'idle' });
      void fetchQuote(plan.key, period, null);
    },
    [fetchQuote, period],
  );

  const applyCoupon = useCallback(() => {
    if (!selectedPlan) return;
    const code = couponInput.trim();
    if (!code) return;
    setAppliedCoupon(code.toUpperCase());
    void fetchQuote(selectedPlan.key, period, code);
  }, [couponInput, fetchQuote, period, selectedPlan]);

  const clearCoupon = useCallback(() => {
    if (!selectedPlan) return;
    setCouponInput('');
    setAppliedCoupon(null);
    void fetchQuote(selectedPlan.key, period, null);
  }, [fetchQuote, period, selectedPlan]);

  // Re-quote when the period toggle changes while a plan is selected.
  // Deliberately keyed on `period` only: selectPlan/clearCoupon own the
  // plan+coupon transitions; this effect handles just the toggle.
  useEffect(() => {
    if (selectedPlan) void fetchQuote(selectedPlan.key, period, appliedCoupon);
  }, [period]);

  // ── Activation polling (the honest "processing" state) ──
  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPolling = useCallback(
    (provider: string) => {
      stopPolling();
      setCheckoutStage({ kind: 'pending', provider });
      const startedAt = Date.now();
      pollTimerRef.current = setInterval(async () => {
        if (Date.now() - startedAt >= POLL_MAX_MS) {
          stopPolling();
          // Honest timeout: still processing, NOT failed. The webhook may
          // still land; a reload reflects it.
          setCheckoutStage({ kind: 'timed-out', provider });
          return;
        }
        try {
          const r = await api.request<
            Envelope<{ summary: SubscriptionSummaryPayload; subscription: SubscriptionRowPayload | null }>
          >('GET', '/api/v1/shops/me/subscription');
          const sub = r.status === 200 ? (r.data?.data?.subscription ?? null) : null;
          if (sub && sub.occupying && (sub.status === 'active' || sub.status === 'trialing')) {
            stopPolling();
            setCheckoutStage({ kind: 'success' });
            void loadAll({ silent: true });
          }
        } catch {
          // transient network hiccup — keep polling until the window closes
        }
      }, POLL_INTERVAL_MS);
    },
    [api, loadAll, stopPolling],
  );

  // ── Checkout ──
  const startCheckout = useCallback(async () => {
    if (!quote || !selectedPlan) return;
    setCheckoutStage({ kind: 'opening' });
    try {
      const r = await api.request<Envelope<CheckoutPayload>>(
        'POST',
        '/api/v1/shops/me/subscription/checkout',
        { body: { quoteSnapshotId: quote.snapshotId, provider: checkoutProvider } },
      );
      if (r.status !== 200 && r.status !== 201) {
        setCheckoutStage({
          kind: 'error',
          message: r.data?.error?.message ?? `Checkout could not be started (server responded ${r.status}).`,
        });
        return;
      }
      const payload = r.data?.data;
      if (!payload) {
        setCheckoutStage({ kind: 'error', message: 'Checkout response was empty — try again.' });
        return;
      }

      if (payload.checkout.kind === 'razorpay') {
        // Load the standard checkout script LAZILY (only now) and open the
        // Razorpay modal with the server-provided key + subscription id.
        try {
          await loadRazorpayCheckout();
        } catch (err) {
          setCheckoutStage({
            kind: 'error',
            message: err instanceof Error ? err.message : 'Could not open Razorpay Checkout.',
          });
          return;
        }
        const RazorpayCtor = (window as unknown as { Razorpay?: new (o: Record<string, unknown>) => RazorpayCheckoutInstance })
          .Razorpay;
        if (!RazorpayCtor) {
          setCheckoutStage({ kind: 'error', message: 'Razorpay Checkout is unavailable in this browser.' });
          return;
        }
        setCheckoutStage({ kind: 'razorpay-open' });
        const rzp = new RazorpayCtor({
          key: payload.checkout.keyId,
          subscription_id: payload.checkout.subscriptionId,
          name: 'Printelyx',
          description: `${selectedPlan.name} — ${periodLabel(quote.billingPeriod)} subscription`,
          // Printelyx violet — the checkout modal carries the shop identity.
          theme: { color: '#5B4BC4' },
          // The handler response is NEVER trusted for activation — it only
          // starts the poll; the ACTIVE state arrives via the provider
          // event (webhook) processed server-side.
          handler: () => startPolling('razorpay'),
          modal: {
            ondismiss: () => setCheckoutStage({ kind: 'dismissed' }),
          },
        });
        rzp.open();
      } else if (payload.checkout.kind === 'prepaid') {
        // No mandate: the shop pays by transfer and the platform confirms.
        // Honest pending state — no fake success.
        setPrepaidInstructions(payload.checkout.instructions);
        startPolling('prepaid');
      } else {
        // simulator (test mode) — activation happens through the dev panel.
        startPolling('simulator');
      }
    } catch (err) {
      setCheckoutStage({ kind: 'error', message: err instanceof Error ? err.message : 'Network error' });
    }
  }, [api, checkoutProvider, quote, selectedPlan, startPolling]);

  // ── Cancel / resume (Phase G lifecycle, owner actions) ──
  const cancelAtPeriodEnd = useCallback(async () => {
    setActionBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const r = await api.request<Envelope<{ cancelAtPeriodEnd: boolean; message?: string }>>(
        'POST',
        '/api/v1/shops/me/subscription/cancel',
      );
      if (r.status === 200) {
        setActionNotice(
          'Cancellation scheduled — your plan stays active until the end of the paid period.',
        );
        setConfirmingCancel(false);
        await loadAll({ silent: true });
      } else {
        setActionError(r.data?.error?.message ?? `Could not cancel (server responded ${r.status}).`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setActionBusy(false);
    }
  }, [api, loadAll]);

  const resumeSubscription = useCallback(async () => {
    setActionBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const r = await api.request<Envelope<{ cancelAtPeriodEnd: boolean; message?: string }>>(
        'POST',
        '/api/v1/shops/me/subscription/resume',
      );
      if (r.status === 200) {
        setActionNotice('Subscription resumed — automatic renewal continues as before.');
        await loadAll({ silent: true });
      } else {
        setActionError(r.data?.error?.message ?? `Could not resume (server responded ${r.status}).`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setActionBusy(false);
    }
  }, [api, loadAll]);

  // ── Dev simulator events (test mode only — see DevSimulatorPanel) ──
  const fireSimulatorEvent = useCallback(
    async (event: 'charged' | 'failed' | 'cancelled') => {
      setActionBusy(true);
      setActionError(null);
      try {
        const r = await api.request<Envelope<unknown>>(
          'POST',
          '/api/v1/shops/me/subscription/dev/simulate',
          { body: { event } },
        );
        if (r.status === 200) {
          await loadAll({ silent: true });
        } else {
          setActionError(r.data?.error?.message ?? `Simulation failed (server responded ${r.status}).`);
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setActionBusy(false);
      }
    },
    [api, loadAll],
  );

  // ── Render ─────────────────────────────────────────────────────────────

  const providerOptions = useMemo(() => {
    if (!plansData) return [];
    const opts: {
      value: string;
      label: string;
      subtitle: string;
      valueLabel?: string;
      disabled?: boolean;
    }[] = [];
    if (plansData.checkoutProviders.razorpay) {
      opts.push({
        value: 'razorpay',
        label: 'Pay online — Razorpay',
        subtitle: 'UPI AutoPay mandate or card. Opens Razorpay Checkout.',
      });
    }
    opts.push({
      value: 'prepaid',
      label: 'Prepaid term — bank/UPI transfer',
      subtitle: 'No mandate needed. Our team confirms your payment manually.',
    });
    if (plansData.checkoutProviders.simulator) {
      opts.push({
        value: 'simulator',
        label: 'Test mode — simulator',
        subtitle: 'No real payment. Activation happens through the test panel below.',
      });
    }
    return opts;
  }, [plansData]);

  return (
    <div className="flex flex-col gap-4">
      {/* ── Header ── */}
      <ShopPageHeader
        title="Billing"
        description="Your plan, invoices and offers. Every price on this page is computed by the platform — never in your browser."
      />

      {loadError ? (
        <Group>
          <p className="text-sm text-[var(--danger-text)]" role="alert">{loadError}</p>
          <div className="mt-3">
            <TintedButton onClick={() => void loadAll()}>Try again</TintedButton>
          </div>
        </Group>
      ) : null}

      {catalogueDisabled ? (
        <Group>
          <EmptyState
            icon={<CreditCard className="size-7" />}
            title="Billing is currently unavailable"
            description="The subscription catalogue is switched off on this platform. Nothing about your shop or orders changes — please check back later."
          />
        </Group>
      ) : loading ? (
        <>
          <Group title="Current plan">
            <SkeletonSecondary lines={3} />
          </Group>
          <Group title="Available plans">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <div className="rounded-[var(--radius-group)] border border-[var(--hairline)] p-4"><SkeletonSecondary lines={4} /></div>
              <div className="hidden rounded-[var(--radius-group)] border border-[var(--hairline)] p-4 md:block"><SkeletonSecondary lines={4} /></div>
              <div className="hidden rounded-[var(--radius-group)] border border-[var(--hairline)] p-4 xl:block"><SkeletonSecondary lines={4} /></div>
            </div>
          </Group>
          <Group title="Payment history">
            <SkeletonSecondary lines={4} />
          </Group>
        </>
      ) : (
        <>
          {/* ── 1. Current plan ── */}
          <Group title="Current plan">
            {summary ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-semibold text-[var(--label)]">
                      {subscription?.occupying
                        ? (currentPlanCard?.name ?? subscription.planKey)
                        : (summary.planName ?? (isFreeTier ? 'Free plan' : summary.tier))}
                    </p>
                    <p className="text-xs text-[var(--label-2)]">
                      {isFreeTier
                        ? 'The base Printelyx plan — pay nothing, upgrade any time.'
                        : `Billed ${periodLabel(subscription?.billingPeriod ?? 'monthly')} · manage below.`}
                    </p>
                  </div>
                  <SubscriptionStatusBadge summary={summary} sub={subscription} />
                </div>

                <dl className="flex flex-col gap-2 text-[15px]">
                  {subscription?.occupying ? (
                    <>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Amount (this period)</dt>
                        <dd className="tabular-nums font-semibold text-[var(--label)]">
                          {formatINRFromPaise(subscription.amountPaise)}
                          <span className="ml-1 text-xs font-normal text-[var(--label-2)]">
                            / {periodLabel(subscription.billingPeriod)}
                          </span>
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Current period ends</dt>
                        <dd className="tabular-nums text-[var(--label)]">
                          {formatDate(subscription.currentPeriodEnd)}
                        </dd>
                      </div>
                      {subscription.cancelAtPeriodEnd ? (
                        <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                          <dt className="text-[var(--label-2)]">Scheduled to end</dt>
                          <dd className="text-[var(--warning-text)]">
                            {formatDate(subscription.currentPeriodEnd)} — renewal is off
                          </dd>
                        </div>
                      ) : summary.renewsAt ? (
                        <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                          <dt className="text-[var(--label-2)]">Renews automatically on</dt>
                          <dd className="tabular-nums text-[var(--label)]">{formatDate(summary.renewsAt)}</dd>
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Payment method</dt>
                        <dd className="text-[var(--label)]">{providerLabel(subscription.provider)}</dd>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Valid until</dt>
                        <dd className="tabular-nums text-[var(--label)]">{formatDate(summary.expiresAt)}</dd>
                      </div>
                      {subscription && !subscription.occupying ? (
                        <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                          <dt className="text-[var(--label-2)]">Last subscription</dt>
                          <dd className="text-[var(--label)]">
                            Ended {formatDate(subscription.endedAt)} · {providerLabel(subscription.provider)}
                          </dd>
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Amount</dt>
                        {/* Honest: no ACTIVE online billing record exists for
                            this plan — never an invented number. */}
                        <dd className="text-[var(--label-2)]">No active billing record</dd>
                      </div>
                    </>
                  )}
                  {summary.graceEndsAt ? (
                    <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                      <dt className="text-[var(--label-2)]">Grace period ends</dt>
                      <dd className="tabular-nums text-[var(--warning-text)]">{formatDate(summary.graceEndsAt)}</dd>
                    </div>
                  ) : null}
                </dl>

                {/* renewalHint-driven CTA (Deliverable 7 §1 matrix): a
                    lapsed/past-due subscription points at the plans list. */}
                {needsRenewal ? (
                  <div
                    role="alert"
                    className="flex flex-col gap-2 rounded-xl border border-[var(--danger-tint)] bg-[var(--danger-tint)] p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 size-4 shrink-0 text-[var(--danger-text)]" aria-hidden="true" />
                      <p className="text-sm text-[var(--label)]">
                        Your subscription needs attention — renew to restore paid features. Your
                        shop data is intact and the core order flow keeps working.
                      </p>
                    </div>
                    <PrimaryButton size="compact" onClick={scrollToPlans}>
                      Renew plan
                    </PrimaryButton>
                  </div>
                ) : null}

                {/* Cancel / resume — cancelAtPeriodEnd semantics, worded
                    honestly ("stays active until <date>"). */}
                {subscription?.occupying && !['canceled', 'expired'].includes(subscription.status) ? (
                  <div className="flex flex-col gap-2 border-t border-[var(--hairline)] pt-3">
                    {subscription.cancelAtPeriodEnd ? (
                      <>
                        <p className="text-sm text-[var(--label-2)]">
                          Cancellation is scheduled. Your plan stays active until{' '}
                          <strong className="text-[var(--label)]">
                            {formatDate(subscription.currentPeriodEnd)}
                          </strong>{' '}
                          — you keep everything you paid for.
                        </p>
                        <div>
                          <TintedButton loading={actionBusy} onClick={() => void resumeSubscription()}>
                            Resume automatic renewal
                          </TintedButton>
                        </div>
                      </>
                    ) : confirmingCancel ? (
                      <>
                        <p className="text-sm text-[var(--label)]">
                          Cancel at period end? Your plan stays active until{' '}
                          <strong>{formatDate(subscription.currentPeriodEnd)}</strong> and nothing
                          is removed before then. After that date the paid features stop.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <DestructiveButton
                            size="compact"
                            loading={actionBusy}
                            onClick={() => void cancelAtPeriodEnd()}
                          >
                            Cancel at period end
                          </DestructiveButton>
                          <TintedButton size="compact" onClick={() => setConfirmingCancel(false)}>
                            Keep my plan
                          </TintedButton>
                        </div>
                      </>
                    ) : (
                      <div>
                        <DestructiveButton size="compact" onClick={() => setConfirmingCancel(true)}>
                          Cancel subscription
                        </DestructiveButton>
                      </div>
                    )}
                  </div>
                ) : null}

                {actionNotice ? (
                  <p role="status" className="flex items-start gap-2 text-sm text-[var(--success-text)]">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {actionNotice}
                  </p>
                ) : null}
                {actionError ? (
                  <p role="alert" className="text-sm text-[var(--danger-text)]">
                    {actionError}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-[var(--label-2)]">No subscription record yet.</p>
            )}
          </Group>

          {/* ── 2. Available plans ── */}
          <div ref={plansSectionRef} tabIndex={-1} className="focus:outline-none">
            <Group title="Available plans">
              {plansData ? (
                plansData.plans.length === 0 ? (
                  <EmptyState
                    icon={<CreditCard className="size-7" />}
                    title="No plans published yet"
                    description="The platform has not published any subscription plans. Nothing to choose from right now."
                  />
                ) : (
                  <div className="flex flex-col gap-4">
                    {periods.length > 1 ? (
                      <SegmentedControl
                        ariaLabel="Billing period"
                        value={period}
                        onChange={setPeriod}
                        options={periods.map((p) => ({ value: p, label: periodLabel(p) }))}
                      />
                    ) : null}
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {plansData.plans.map((plan) => {
                        const price = plan.prices.find((p) => p.billingPeriod === period) ?? null;
                        const isCurrent = plan.isCurrent;
                        return (
                          <div
                            key={plan.id}
                            className={[
                              'flex flex-col gap-3 rounded-[var(--radius-group)] border bg-[var(--surface)] p-4',
                              isCurrent ? 'border-[var(--accent)]' : 'border-[var(--hairline)]',
                              selectedPlan?.id === plan.id ? 'ring-2 ring-[var(--accent)]' : '',
                            ].join(' ')}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-base font-semibold text-[var(--label)]">{plan.name}</p>
                                <p className="text-xs text-[var(--label-2)]">{plan.description ?? ''}</p>
                              </div>
                              {isCurrent ? (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-tint)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-tint-text)]">
                                  <BadgeCheck className="size-3.5" aria-hidden="true" />
                                  Current plan
                                </span>
                              ) : null}
                            </div>

                            {/* Price: the server's price-book row for the
                                selected period. Sale price shown as the
                                advertised price with the list struck
                                through — same convention the resolver
                                uses ("list = sale ?? amount"). */}
                            <div aria-live="polite">
                              {price ? (
                                <p className="text-2xl font-bold tabular-nums text-[var(--label)]">
                                  {price.saleAmountPaise !== null ? (
                                    <>
                                      <span className="mr-1.5 align-middle text-sm font-normal text-[var(--label-2)] line-through">
                                        {formatINRFromPaise(price.amountPaise)}
                                      </span>
                                      {formatINRFromPaise(price.saleAmountPaise)}
                                    </>
                                  ) : (
                                    formatINRFromPaise(price.amountPaise)
                                  )}
                                  <span className="ml-1 text-xs font-normal text-[var(--label-2)]">
                                    / {periodLabel(period)}
                                  </span>
                                </p>
                              ) : (
                                <p className="text-sm text-[var(--label-2)]">
                                  Not offered {periodLabel(period).toLowerCase()}
                                </p>
                              )}
                              {price?.regionCode ? (
                                <p className="text-xs text-[var(--label-2)]">
                                  Regional price for {price.regionCode}
                                </p>
                              ) : null}
                            </div>

                            {/* Entitlements — registry labels, parsed
                                server-side (never raw keys). */}
                            <ul className="flex flex-col gap-1.5" aria-label={`Included in ${plan.name}`}>
                              {plan.entitlements.featureLabels.map((label) => (
                                <li key={label} className="flex items-start gap-2 text-sm text-[var(--label)]">
                                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--success-text)]" aria-hidden="true" />
                                  {label}
                                </li>
                              ))}
                              <li className="text-xs text-[var(--label-2)]">
                                Up to {plan.entitlements.quotas.maxDevices ?? '∞'} devices ·{' '}
                                {plan.entitlements.quotas.maxPrinters ?? '∞'} printers ·{' '}
                                {plan.entitlements.quotas.maxStaffUsers ?? '∞'} staff
                              </li>
                            </ul>

                            <div className="mt-auto">
                              <PrimaryButton
                                size="compact"
                                disabled={!price}
                                aria-label={`Choose ${plan.name} (${periodLabel(period)})`}
                                onClick={() => selectPlan(plan)}
                              >
                                {isCurrent ? 'Renew / change period' : 'Choose plan'}
                              </PrimaryButton>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--label-2)]">
                      Card prices are the platform&apos;s list prices. Your exact payable amount —
                      including any running campaign, coupon or negotiated contract — is computed
                      by the server when you choose a plan.
                    </p>
                  </div>
                )
              ) : (
                <p className="text-sm text-[var(--label-2)]">
                  Plans are unavailable right now. You can reload the page to try again.
                </p>
              )}
            </Group>
          </div>

          {/* ── 3. Quote + coupon (the server-computed breakdown) ── */}
          {selectedPlan ? (
            <Group title="Your quote">
              <div className="flex flex-col gap-3">
                <p className="text-sm text-[var(--label)]">
                  {selectedPlan.name} · {periodLabel(period)}
                  {appliedCoupon ? (
                    <>
                      {' '}
                      · coupon <span className="font-mono font-semibold">{appliedCoupon}</span>
                    </>
                  ) : null}
                </p>

                {/* Coupon input — validated SERVER-SIDE at quote time; the
                    server's (enumeration-safe) error is shown verbatim. */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
                  <div className="flex-1">
                    <Input
                      ref={couponFieldRef}
                      label="Coupon code (optional)"
                      value={couponInput}
                      onChange={(v) => setCouponInput(v.toUpperCase())}
                      placeholder="ENTER CODE"
                      autoComplete="off"
                      hint="Codes come from our marketing messages. The server checks validity, region and eligibility."
                      error={quoteError ?? undefined}
                    />
                  </div>
                  <div className="flex gap-2 sm:pt-6">
                    <TintedButton size="compact" onClick={applyCoupon} loading={quoteLoading}>
                      Apply coupon
                    </TintedButton>
                    {appliedCoupon ? (
                      <TintedButton size="compact" onClick={clearCoupon}>
                        Remove
                      </TintedButton>
                    ) : null}
                  </div>
                </div>

                {quoteLoading && !quote ? (
                  <p className="text-sm text-[var(--label-2)]" role="status">
                    Computing your price…
                  </p>
                ) : quote ? (
                  <>
                    {/* The server's breakdown lines, rendered VERBATIM —
                        the auditable trace of every pricing decision. */}
                    <ul
                      className="flex flex-col gap-1 rounded-xl bg-[var(--fill)] p-3"
                      aria-label="How this price was computed"
                    >
                      {quote.breakdown.map((line, i) => (
                        <li key={i} className="text-xs leading-relaxed text-[var(--label-2)]">
                          {line}
                        </li>
                      ))}
                    </ul>
                    <dl className="flex flex-col gap-2 text-[15px]">
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">List price</dt>
                        <dd className="tabular-nums text-[var(--label)]">{formatINRFromPaise(quote.listPaise)}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Discount</dt>
                        <dd className="tabular-nums text-[var(--label)]">
                          {/* Signed, server-computed: positive = discount,
                              negative = a premium contract (surcharge) —
                              rendered with its true sign, never flipped. */}
                          {quote.discountPaise === 0
                            ? '—'
                            : quote.discountPaise > 0
                              ? `− ${formatINRFromPaise(quote.discountPaise)}`
                              : `+ ${formatINRFromPaise(Math.abs(quote.discountPaise))}`}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="text-[var(--label-2)]">Applied offer</dt>
                        <dd className="text-[var(--label)]">
                          {quote.applied === 'none'
                            ? 'None'
                            : quote.applied === 'coupon'
                              ? 'Coupon'
                              : quote.applied === 'campaign'
                                ? 'Automatic campaign'
                                : 'Negotiated contract'}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3 border-t border-[var(--hairline)] pt-2">
                        <dt className="font-semibold text-[var(--label)]">Final payable</dt>
                        <dd className="tabular-nums text-lg font-bold text-[var(--label)]">
                          {formatINRFromPaise(quote.finalPaise)}
                        </dd>
                      </div>
                    </dl>
                    <p className="text-xs text-[var(--label-2)]">
                      This quote is valid until {formatDate(quote.expiresAt)}.
                    </p>
                  </>
                ) : null}

                {/* ── 4. Checkout ── */}
                {quote ? (
                  <div className="flex flex-col gap-3 border-t border-[var(--hairline)] pt-3">
                    <p className="text-sm font-semibold text-[var(--label)]">Payment</p>
                    {providerOptions.length > 0 ? (
                      <RadioRowGroup
                        ariaLabel="Payment method"
                        value={providerOptions.some((o) => o.value === checkoutProvider) ? checkoutProvider : providerOptions[0].value}
                        onChange={setCheckoutProvider}
                        options={providerOptions}
                      />
                    ) : null}

                    <div>
                      <PrimaryButton
                        onClick={() => void startCheckout()}
                        loading={checkoutStage.kind === 'opening'}
                      >
                        <ShieldCheck className="size-4" aria-hidden="true" />
                        Pay {formatINRFromPaise(quote.finalPaise)}
                      </PrimaryButton>
                    </div>

                    {/* Checkout status — every state honest. The ACTIVE
                        subscription only appears after the provider event
                        lands; until then: "processing". */}
                    <div aria-live="polite">
                      {checkoutStage.kind === 'razorpay-open' ? (
                        <p className="flex items-start gap-2 text-sm text-[var(--label-2)]">
                          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          Razorpay Checkout is open — complete the payment in the window.
                        </p>
                      ) : null}
                      {checkoutStage.kind === 'pending' ? (
                        <div
                          role="status"
                          className="flex items-start gap-2 rounded-xl bg-[var(--accent-tint)] p-3 text-sm text-[var(--accent-tint-text)]"
                        >
                          <span
                            className="mt-1 size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
                            aria-hidden="true"
                          />
                          <span>
                            Processing — this may take a minute. Your subscription activates when
                            the payment is confirmed by the payment provider; this page updates
                            automatically. Do not pay again.
                          </span>
                        </div>
                      ) : null}
                      {checkoutStage.kind === 'timed-out' ? (
                        <div
                          role="status"
                          className="flex items-start gap-2 rounded-xl bg-[var(--warning-tint)] p-3 text-sm text-[var(--warning-text)]"
                        >
                          <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          Still processing — the payment confirmation has not arrived yet. If you
                          completed the payment, nothing is lost: reload this page in a few
                            minutes and the subscription will appear once the provider confirms.
                        </div>
                      ) : null}
                      {checkoutStage.kind === 'success' ? (
                        <div
                          role="status"
                          className="flex items-start gap-2 rounded-xl bg-[var(--success-tint)] p-3 text-sm text-[var(--success-text)]"
                        >
                          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          Payment confirmed — your subscription is active. Enjoy your plan!
                        </div>
                      ) : null}
                      {checkoutStage.kind === 'dismissed' ? (
                        <p className="text-sm text-[var(--label-2)]">
                          Payment not completed — the checkout window was closed. Your quote is
                          still valid; press Pay to try again.
                        </p>
                      ) : null}
                      {checkoutStage.kind === 'error' ? (
                        <p role="alert" className="text-sm text-[var(--danger-text)]">
                          {checkoutStage.message}
                        </p>
                      ) : null}
                    </div>

                    {/* Prepaid: honest "awaiting payment confirmation" — the
                        server's own instructions, rendered verbatim. */}
                    {checkoutStage.kind === 'pending' && checkoutStage.provider === 'prepaid' ? (
                      <div className="rounded-xl bg-[var(--fill)] p-3 text-sm text-[var(--label)]">
                        <p className="font-semibold">Awaiting payment confirmation</p>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--label-2)]">
                          {prepaidInstructions ??
                            'Pay the quoted amount as instructed by the platform. Your subscription activates when our team confirms the payment.'}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Group>
          ) : null}

          {/* ── 5. Offers (server-computed eligibility) ── */}
          <Group title="Offers for you">
            {offers ? (
              offers.automaticCampaigns.length === 0 &&
              offers.couponOffers.length === 0 &&
              !offers.contract ? (
                <EmptyState
                  icon={<Sparkles className="size-7" />}
                  title="No offers right now"
                  description="When the platform runs a campaign or you hold a coupon, it will appear here."
                />
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {offers.automaticCampaigns.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-col gap-2 rounded-xl border border-[var(--hairline)] p-3"
                    >
                      <p className="flex items-center gap-2 text-sm font-semibold text-[var(--label)]">
                        <Sparkles className="size-4 text-[var(--accent)]" aria-hidden="true" />
                        {c.name}
                        <span className="rounded-full bg-[var(--accent-tint)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-tint-text)]">
                          {offerDiscountLabel(c.discountType, c.discountValue)}
                        </span>
                      </p>
                      <p className="text-xs leading-relaxed text-[var(--label-2)]">
                        {c.description ?? ''}
                        {c.appliesToNewSubscribersOnly ? ' New subscribers only.' : ''}
                        {c.endsAt ? ` Ends ${formatDate(c.endsAt)}.` : ''}
                      </p>
                      <p className="mt-auto text-xs text-[var(--label-2)]">
                        Applied automatically at quote time — no code needed.
                      </p>
                    </div>
                  ))}
                  {offers.couponOffers.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-col gap-2 rounded-xl border border-[var(--hairline)] p-3"
                    >
                      <p className="flex items-center gap-2 text-sm font-semibold text-[var(--label)]">
                        <Tag className="size-4 text-[var(--accent)]" aria-hidden="true" />
                        Coupon offer
                        <span className="rounded-full bg-[var(--accent-tint)] px-2 py-0.5 text-xs font-semibold text-[var(--accent-tint-text)]">
                          {offerDiscountLabel(c.discountType, c.discountValue)}
                        </span>
                      </p>
                      <p className="text-xs leading-relaxed text-[var(--label-2)]">
                        {c.description ?? 'A coupon you can apply to a plan quote.'}
                        {c.minAmountPaise != null && c.minAmountPaise > 0
                          ? ` Minimum order ${formatINRFromPaise(c.minAmountPaise)}.`
                          : ''}
                        {c.validUntil ? ` Valid until ${formatDate(c.validUntil)}.` : ''}
                      </p>
                      {/* Coupon codes are NEVER enumerated by the server
                          (enumeration-safe by design) — "Use coupon" opens
                          the quote flow and focuses the code field for the
                          shopkeeper to type the code they hold. */}
                      <div className="mt-auto">
                        <TintedButton
                          size="compact"
                          onClick={() => {
                            if (!selectedPlan) {
                              scrollToPlans();
                            } else {
                              couponFieldRef.current?.focus();
                              couponFieldRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }
                          }}
                        >
                          Use coupon
                        </TintedButton>
                      </div>
                    </div>
                  ))}
                  {offers.contract ? (
                    <div className="flex flex-col gap-2 rounded-xl border border-[var(--accent)] p-3">
                      <p className="flex items-center gap-2 text-sm font-semibold text-[var(--label)]">
                        <ShieldCheck className="size-4 text-[var(--accent)]" aria-hidden="true" />
                        Your negotiated contract
                      </p>
                      <p className="text-xs leading-relaxed text-[var(--label-2)]">
                        Custom price of {formatINRFromPaise(offers.contract.customPricePaise)} for
                        the {offers.contract.planKey} plan ({periodLabel(offers.contract.billingPeriod)}
                        ). Contracts always take precedence — coupons do not stack on top.
                      </p>
                    </div>
                  ) : null}
                </div>
              )
            ) : (
              <p className="text-sm text-[var(--label-2)]">Offers are unavailable right now.</p>
            )}
          </Group>

          {/* ── 6. Payment history ── */}
          <Group title="Payment history">
            {invoices ? (
              invoices.invoices.length === 0 ? (
                <EmptyState
                  icon={<Receipt className="size-7" />}
                  title="No invoices yet"
                  description="Invoices appear here after your first confirmed subscription payment."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left">
                    <thead>
                      <tr className="text-xs text-[var(--label-2)]">
                        <th className="py-2 pr-2 font-medium">Invoice</th>
                        <th className="py-2 pr-2 font-medium">Plan</th>
                        <th className="py-2 pr-2 font-medium">Amount</th>
                        <th className="py-2 pr-2 font-medium">Date</th>
                        <th className="py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.invoices.map((inv) => (
                        <tr key={inv.id} className="border-t border-[var(--hairline)]">
                          <td className="py-3 pr-2 font-mono text-sm text-[var(--label)]">
                            {inv.invoiceNumber}
                          </td>
                          <td className="py-3 pr-2 text-sm text-[var(--label)]">{inv.planKey ?? '—'}</td>
                          <td className="py-3 pr-2 tabular-nums text-sm text-[var(--label)]">
                            {formatINRFromPaise(inv.amountPaise)}
                          </td>
                          <td className="py-3 pr-2 text-sm text-[var(--label)]">{formatDate(inv.issuedAt)}</td>
                          <td className="py-3 text-sm">
                            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-xs font-semibold text-[var(--label-2)]">
                              {inv.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="pt-2 text-xs text-[var(--label-2)]">
                    PDF downloads arrive in a later release — the invoice number, amount and date
                    above are the issued record.
                  </p>
                </div>
              )
            ) : (
              <p className="text-sm text-[var(--label-2)]">Payment history is unavailable right now.</p>
            )}
          </Group>

          {/* ── 7. Dev simulator panel (test mode ONLY — Phase I.3) ──
              Renders ONLY for a live simulator subscription (paused/
              active/past_due/grace — the demoable journey). Razorpay and
              prepaid subscriptions never show it, and a terminal
              (canceled/expired) simulator row has nothing left to drive. */}
          {subscription?.provider === 'simulator' &&
          !['canceled', 'expired'].includes(subscription.status) ? (
            <Group>
              <div className="flex flex-col gap-3">
                <p className="flex items-center gap-2 text-sm font-semibold text-[var(--label)]">
                  <FlaskConical className="size-4 text-[var(--accent)]" aria-hidden="true" />
                  Test mode — payment simulator
                </p>
                <p className="text-xs leading-relaxed text-[var(--label-2)]">
                  This subscription uses the test-mode simulator provider (no real money). The
                  buttons below fire the same lifecycle events the production webhook path runs —
                  use them to walk the whole journey: checkout above, then “Simulate successful
                  payment”.
                </p>
                <div className="flex flex-wrap gap-2">
                  <PrimaryButton
                    size="compact"
                    loading={actionBusy}
                    onClick={() => void fireSimulatorEvent('charged')}
                  >
                    Simulate successful payment
                  </PrimaryButton>
                  <DestructiveButton
                    size="compact"
                    loading={actionBusy}
                    onClick={() => void fireSimulatorEvent('failed')}
                  >
                    Simulate payment failure
                  </DestructiveButton>
                  <DestructiveButton
                    size="compact"
                    loading={actionBusy}
                    onClick={() => void fireSimulatorEvent('cancelled')}
                  >
                    Simulate cancellation
                  </DestructiveButton>
                </div>
              </div>
            </Group>
          ) : null}

          <Group>
            <div className="flex items-start gap-3 text-sm text-[var(--label-2)]">
              <CreditCard className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Payments are collected by the platform (Razorpay when configured, or prepaid
                transfer). If a payment fails, the status card at the top is what changes first —
                this page never guesses.
              </span>
            </div>
          </Group>
        </>
      )}
    </div>
  );
}
