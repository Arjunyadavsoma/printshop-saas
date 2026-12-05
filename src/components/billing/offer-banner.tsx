'use client';

/**
 * Offer banner (Phase I.4) — the web side of the offer-frequency
 * discipline (Deliverable 7 §5 / roadmap "nextOfferPromptAt").
 *
 * Shows the best ACTIVE automatic campaign as a non-blocking banner on the
 * shop dashboard. Frequency rules:
 *
 *   - ONCE PER SESSION: a sessionStorage marker records that the campaign
 *     was shown; navigating within the portal never re-shows it in the
 *     same session.
 *   - DISMISSAL = 14-DAY COOLDOWN per campaign: dismissing writes
 *     `offerPromptDismissedAt` (ISO timestamp) + `offerPromptDismissedFor`
 *     (campaign id) to localStorage; the same campaign never re-shows
 *     within 14 days of its dismissal.
 *
 * Eligibility is ENTIRELY server-side (GET /api/v1/shops/me/subscription/
 * offers filters region / window / new-subscriber rule / redemption caps —
 * the client never computes who deserves what). The discount shown is the
 * campaign's configured value; the authoritative payable number always
 * comes from the quote endpoint on /shop/billing.
 *
 * Never interrupts printing flows (a passive banner, not a modal) and
 * never blocks anything when the offers surface is unavailable (503 when
 * the catalogue is rolled back, network failure → renders nothing).
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { X, Sparkles } from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';

/** localStorage keys — the Phase-I dismissal contract (14-day cooldown). */
const DISMISSED_AT_KEY = 'offerPromptDismissedAt';
const DISMISSED_FOR_KEY = 'offerPromptDismissedCampaign';
/** sessionStorage key — the once-per-session marker. */
const SHOWN_SESSION_KEY = 'offerPromptShownAt';

const COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

interface CampaignOffer {
  id: string;
  name: string;
  description: string | null;
  discountType: string; // 'percent' | 'flat_paise'
  discountValue: number;
  endsAt: string | null;
  appliesToNewSubscribersOnly: boolean;
}

/** Honest discount label from the SERVER's configured value (no math on
 *  anything the server did not already send — this is display copy, not a
 *  price: the quote endpoint remains the only price surface). */
function discountLabel(c: CampaignOffer): string {
  return c.discountType === 'percent' ? `${c.discountValue}% off` : 'Special price';
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  } catch {
    return '';
  }
}

/** Has this campaign been dismissed within the 14-day cooldown? */
function isDismissed(campaignId: string): boolean {
  try {
    const at = localStorage.getItem(DISMISSED_AT_KEY);
    const forId = localStorage.getItem(DISMISSED_FOR_KEY);
    if (!at || forId !== campaignId) return false;
    const t = Date.parse(at);
    if (Number.isNaN(t)) return false;
    return Date.now() - t < COOLDOWN_MS;
  } catch {
    return false; // storage unavailable — never let that block the banner
  }
}

/** Was any campaign already shown this session? */
function shownThisSession(campaignId: string): boolean {
  try {
    return sessionStorage.getItem(SHOWN_SESSION_KEY) === campaignId;
  } catch {
    return false;
  }
}

function markShown(campaignId: string): void {
  try {
    sessionStorage.setItem(SHOWN_SESSION_KEY, campaignId);
  } catch {
    /* best-effort — worst case the banner shows again next visit */
  }
}

function dismiss(campaignId: string): void {
  try {
    localStorage.setItem(DISMISSED_AT_KEY, new Date().toISOString());
    localStorage.setItem(DISMISSED_FOR_KEY, campaignId);
  } catch {
    /* best-effort — the in-memory hide still applies for this render */
  }
}

export function OfferBanner() {
  const api = useApiClient();
  const [campaign, setCampaign] = useState<CampaignOffer | null>(null);

  useEffect(() => {
    if (!api.token) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await api.request<{ data?: { automaticCampaigns?: CampaignOffer[] } }>(
          'GET',
          '/api/v1/shops/me/subscription/offers',
        );
        if (cancelled || r.status !== 200) return; // unavailable/rolled back → no banner
        // The server already filtered eligibility (region, window,
        // new-subscriber rule, caps) — take the FIRST active campaign it
        // returned (deterministic server ordering) as "the best offer".
        const best = r.data?.data?.automaticCampaigns?.[0] ?? null;
        if (!best) return;
        if (isDismissed(best.id) || shownThisSession(best.id)) return;
        markShown(best.id);
        if (!cancelled) setCampaign(best);
      } catch {
        // network failure — render nothing (honest: no fabricated offer)
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, api.token]);

  if (!campaign) return null;

  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-[var(--radius-group)] border border-[var(--hairline)] bg-[var(--accent-tint)] p-3"
    >
      <Sparkles className="mt-0.5 size-4 shrink-0 text-[var(--accent-tint-text)]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[var(--label)]">
          {campaign.name} — {discountLabel(campaign)}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-[var(--label-2)]">
          {campaign.description ?? 'A limited-time offer on subscription plans.'}
          {campaign.appliesToNewSubscribersOnly ? ' New subscribers only.' : ''}
          {campaign.endsAt ? ` Ends ${formatDate(campaign.endsAt)}.` : ''}
        </p>
        <Link
          href="/shop/billing"
          className="mt-1.5 inline-block text-xs font-semibold text-[var(--accent)] underline underline-offset-2"
        >
          See plans &amp; offers
        </Link>
      </div>
      <button
        type="button"
        aria-label="Dismiss this offer"
        onClick={() => {
          dismiss(campaign.id);
          setCampaign(null);
        }}
        className="shrink-0 rounded-full p-1.5 text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--label)]"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
