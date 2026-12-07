'use client';

/**
 * Subscription status strip (Phase I.4) — a compact, always-honest strip
 * for the shop dashboard header area: current plan + status as a single
 * linked pill to /shop/billing.
 *
 * Server-state-driven (GET /api/v1/shops/me/subscription — the Phase-B/G
 * summary block; identical numbers to what devices see). All degradation
 * is honest:
 *   - free tier → "Free plan — upgrade" (an invitation, never a fake tier);
 *   - catalogue rolled back (503 SUBSCRIPTIONS_DISABLED) or network error
 *     → renders NOTHING (billing is not part of the shop's working surface
 *     in that state — a dead strip would be noise, a fabricated one a lie);
 *   - no session → nothing.
 *
 * Status chips never rely on colour alone (icon + text, per Deliverable 7
 * §7) and use the same state vocabulary as /shop/billing.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CreditCard } from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import { tierDisplayName } from '@/components/billing/tier-display';

interface SummaryPayload {
  tier: string;
  planName: string | null;
  status: string; // active | grace | expired | suspended | canceled
  effectiveTier: string;
  expiresAt: string | null;
  graceEndsAt: string | null;
  renewalHint: 'renew' | 'upgrade' | null;
}

interface SubscriptionRowPayload {
  planKey: string;
  status: string; // paused | trialing | active | past_due | grace | canceled | expired
  occupying: boolean;
  cancelAtPeriodEnd: boolean;
  provider: string;
}

/** The status label shown on the strip — the same honest vocabulary as the
 *  billing page (active/grace/past_due/…), never "OK"/"—". */
function statusLabel(summary: SummaryPayload, sub: SubscriptionRowPayload | null): string {
  if (sub && sub.occupying) {
    switch (sub.status) {
      case 'active':
        return sub.cancelAtPeriodEnd ? 'Active — ends at period end' : 'Active';
      case 'trialing':
        return 'Trial';
      case 'past_due':
        return 'Payment failed';
      case 'grace':
        return 'Grace period';
      default:
        return sub.status;
    }
  }
  switch (summary.status) {
    case 'active':
      return 'Active';
    case 'grace':
      return 'Grace period';
    case 'expired':
      return 'Expired';
    case 'suspended':
      return 'Suspended';
    case 'canceled':
      return 'Cancelled';
    default:
      return summary.status;
  }
}

/** Tone for the status dot — success only when genuinely healthy. */
function toneFor(summary: SummaryPayload, sub: SubscriptionRowPayload | null): string {
  const status = sub && sub.occupying ? sub.status : summary.status;
  const lapsed = summary.renewalHint === 'renew';
  if (lapsed || status === 'past_due' || status === 'suspended') return 'var(--danger-text)';
  if (status === 'grace' || status === 'paused') return 'var(--warning-text)';
  return 'var(--success-text)';
}

export function SubscriptionStrip() {
  const api = useApiClient();
  const [state, setState] = useState<{
    summary: SummaryPayload;
    sub: SubscriptionRowPayload | null;
  } | null>(null);

  useEffect(() => {
    if (!api.token) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await api.request<{
          data?: { summary?: SummaryPayload; subscription?: SubscriptionRowPayload | null };
        }>('GET', '/api/v1/shops/me/subscription');
        // 503 (catalogue rolled back) / 401 / 5xx → no strip. Only a real
        // 200 with a summary renders — honest degradation, no fabrication.
        if (cancelled || r.status !== 200 || !r.data?.data?.summary) return;
        setState({ summary: r.data.data.summary, sub: r.data.data.subscription ?? null });
      } catch {
        // offline — render nothing
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, api.token]);

  if (!state) return null;

  const { summary, sub } = state;
  // 3-tier display mapping (tier-display.ts): the internal key resolves to
  // Starter/Growth/Pro; unknown/custom keys fall back to the catalogue's
  // stored plan name. The FREE tier keeps an explicit "free" hint so the
  // rebrand ("Starter") never reads as a paid plan.
  const planKey = sub && sub.occupying ? sub.planKey : (summary.effectiveTier ?? summary.tier);
  const isFree = planKey === 'free';
  const planName = isFree
    ? 'Starter — free'
    : tierDisplayName(planKey, summary.planName ?? planKey);

  return (
    <Link
      href="/shop/billing"
      className="flex min-h-[44px] items-center justify-between gap-3 rounded-[var(--radius-group)] border border-[var(--hairline)] bg-[var(--surface)] px-4 py-2 shadow-[var(--shadow-card)] transition-colors hover:bg-[var(--fill)]"
      aria-label={`Subscription: ${planName}. ${statusLabel(summary, sub)}. Manage billing.`}
    >
      <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--label)]">
        <CreditCard className="size-4 shrink-0 text-[var(--label-2)]" aria-hidden="true" />
        <span className="truncate">{planName}</span>
        {/* Status is icon + text, never colour-only (a11y §7). */}
        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold" style={{ color: toneFor(summary, sub) }}>
          <span
            aria-hidden="true"
            className="inline-block size-1.5 rounded-full"
            style={{ backgroundColor: toneFor(summary, sub) }}
          />
          {statusLabel(summary, sub)}
        </span>
      </span>
      <span className="shrink-0 text-xs font-semibold text-[var(--accent)]">
        {isFree ? 'Upgrade' : 'Manage'}
        <span className="sr-only"> subscription billing</span>
      </span>
    </Link>
  );
}
