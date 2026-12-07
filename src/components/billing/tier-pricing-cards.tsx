'use client';

/**
 * TierPricingCards — the shared 3-tier plan-card presentation (subscription
 * 3-tier redesign).
 *
 * One component renders BOTH pricing surfaces so the branding can never
 * drift between them:
 *   - variant="marketing" → the public /pricing page (premium, roomy);
 *   - variant="panel"     → /shop/billing's "Available plans" group.
 *
 * The component is deliberately DUMB about money and eligibility:
 *   - every price arrives pre-formatted (the billing call site formats the
 *     server's integer paise with formatINRFromPaise; the public call site
 *     passes the same catalogue numbers as static strings) — no client-side
 *     arithmetic, no invented discounts;
 *   - feature inclusion arrives pre-computed from real entitlement data;
 *   - CTAs are supplied per tier (a Link for the public page, a button that
 *     reuses the existing selectPlan flow for billing).
 *
 * Layout: 3 cards side-by-side on desktop, stacked in the SAME order on
 * mobile. The middle tier (marked via `badge`, e.g. "Most popular") is
 * elevated with the Printelyx violet accent (--shop-accent #5B4BC4) and a
 * soft glow; every other surface stays on the neutral steel/ink scale
 * (--shop-* tokens, available at :root so the public page shares the exact
 * identity of the shopkeeper portal). Cards are semantic <section>s; the
 * price block is aria-live so period toggles announce themselves.
 */

import Link from 'next/link';
import type { ReactNode } from 'react';
import { BadgeCheck, Check, Sparkles, X } from 'lucide-react';

/** One feature-matrix row: label + whether THIS tier grants it. */
export interface TierFeatureItem {
  label: string;
  included: boolean;
}

/** CTA model — href renders a Link (public page), otherwise a button. */
export interface TierCtaModel {
  label: string;
  disabled?: boolean;
  /** Render as a navigation link (public pricing page). */
  href?: string;
  /** Click handler (billing page — reuses the existing quote flow). */
  onSelect?: () => void;
  /** Honest context line under the CTA (e.g. "No card needed"). */
  hint?: string;
}

/** One tier card, fully resolved for the currently selected billing period. */
export interface TierCardModel {
  /** Internal plan key (free/starter/pro) — used for identity, never shown. */
  key: string;
  /** Display name (Starter/Growth/Pro — resolved via tier-display). */
  name: string;
  tagline: string;
  /** Highlight pill, e.g. "Most popular" (the middle tier). */
  badge?: string | null;
  /** The plan the shop is on today → "Current plan" chip. */
  isCurrent?: boolean;
  /** A plan is mid-quote (billing page selection ring). */
  isSelected?: boolean;
  /** Pre-formatted price for the selected period; null = not offered. */
  priceLabel: string | null;
  /** Pre-formatted list price shown struck-through when a sale price applies. */
  listLabel?: string | null;
  /** "/ month" | "/ year" — rendered after the price. */
  priceSuffix: string;
  /** Secondary price line (e.g. "≈ ₹167 a month — 2 months free"). */
  priceNote?: string | null;
  /** Copy shown when the plan is not offered for the selected period. */
  notOfferedNote?: string | null;
  /** Region provenance for the price (billing page honesty). */
  regionNote?: string | null;
  features: TierFeatureItem[];
  /** Quota summary line (e.g. "2 devices · 2 printers · 3 staff"). */
  quotaNote?: string | null;
  cta: TierCtaModel;
  /** Optional escape-hatch node under the CTA (top-tier "Contact us"). */
  footer?: ReactNode;
}

export interface TierPricingCardsProps {
  tiers: TierCardModel[];
  /** "marketing" (public /pricing) or "panel" (shop billing group). */
  variant?: 'marketing' | 'panel';
  /** Accessible label for the cards region. */
  ariaLabel?: string;
}

function TierCard({ tier, variant }: { tier: TierCardModel; variant: 'marketing' | 'panel' }) {
  const highlighted = Boolean(tier.badge);
  const marketing = variant === 'marketing';
  const ctaDisabled = tier.cta.disabled ?? false;

  const ctaClasses = [
    'flex w-full items-center justify-center gap-2 rounded-[var(--radius-button)]',
    'text-[15px] font-semibold transition-colors',
    marketing ? 'min-h-[48px] px-5' : 'min-h-[44px] px-4',
    ctaDisabled
      ? 'cursor-default bg-[var(--fill)] text-[var(--label-2)]'
      : 'bg-[var(--shop-accent)] text-white hover:bg-[var(--shop-accent-press)] active:bg-[var(--shop-accent-press)]',
  ].join(' ');

  const ctaInner = (
    <>
      {tier.isCurrent ? <BadgeCheck className="size-4 shrink-0" aria-hidden="true" /> : null}
      <span>{tier.cta.label}</span>
    </>
  );

  return (
    <section
      aria-label={`${tier.name} plan`}
      className={[
        'relative flex flex-col rounded-[var(--radius-card)] bg-[var(--shop-surface)]',
        highlighted
          ? 'border-2 border-[var(--shop-accent)] shadow-[0_16px_44px_-16px_rgba(91,75,196,0.38)] lg:-translate-y-3'
          : 'border border-[var(--shop-border)] shadow-[0_1px_3px_rgba(23,32,51,0.07)]',
        tier.isSelected && !highlighted ? 'ring-2 ring-[var(--shop-accent)]' : '',
        tier.isSelected && highlighted ? 'ring-2 ring-offset-2 ring-[var(--shop-accent)] ring-offset-[var(--shop-bg)]' : '',
        marketing ? 'p-6 sm:p-7' : 'p-5',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* "Most popular" pill — floats over the highlighted card's border. */}
      {highlighted ? (
        <span className="absolute -top-3.5 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--shop-accent)] px-3.5 py-1 text-xs font-semibold text-white shadow-[0_4px_12px_rgba(91,75,196,0.35)]">
          <Sparkles className="size-3.5" aria-hidden="true" />
          {tier.badge}
        </span>
      ) : null}

      {/* Header: name + tagline + current-plan chip. */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className={`font-semibold text-[var(--shop-ink)] ${marketing ? 'text-lg' : 'text-base'}`}>
            {tier.name}
          </h3>
          <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--shop-ink-2)]">{tier.tagline}</p>
        </div>
        {tier.isCurrent ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--shop-accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--shop-accent)]">
            <BadgeCheck className="size-3.5" aria-hidden="true" />
            Current plan
          </span>
        ) : null}
      </div>

      {/* Price block — aria-live so a period toggle announces the change. */}
      <div aria-live="polite" className={marketing ? 'mt-5' : 'mt-4'}>
        {tier.priceLabel !== null ? (
          <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            {tier.listLabel ? (
              <span className="text-sm font-normal text-[var(--shop-ink-3)] line-through">
                {tier.listLabel}
              </span>
            ) : null}
            <span
              className={`font-bold tabular-nums text-[var(--shop-ink)] ${
                marketing ? 'text-[34px] leading-none' : 'text-2xl leading-none'
              }`}
            >
              {tier.priceLabel}
            </span>
            <span className="text-sm font-normal text-[var(--shop-ink-2)]">{tier.priceSuffix}</span>
          </p>
        ) : (
          <p className="text-sm text-[var(--shop-ink-2)]">
            {tier.notOfferedNote ?? 'Not offered for this period'}
          </p>
        )}
        {tier.priceNote ? (
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--shop-ink-3)]">{tier.priceNote}</p>
        ) : null}
        {tier.regionNote ? (
          <p className="mt-1 text-xs text-[var(--shop-ink-3)]">{tier.regionNote}</p>
        ) : null}
      </div>

      {/* Feature checklist — lucide Check/X, never colour-only. */}
      <ul
        aria-label={`Features in ${tier.name}`}
        className={`flex flex-col gap-2 border-t border-[var(--shop-border)] pt-4 ${
          marketing ? 'mt-5' : 'mt-4'
        }`}
      >
        {tier.features.map((feature) => (
          <li key={feature.label} className="flex items-start gap-2.5 text-sm leading-snug">
            {feature.included ? (
              <>
                <span
                  className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--success-tint)]"
                  aria-hidden="true"
                >
                  <Check className="size-3 text-[var(--success-text)]" strokeWidth={3} />
                </span>
                <span className="text-[var(--shop-ink)]">{feature.label}</span>
              </>
            ) : (
              <>
                <span
                  className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--fill)]"
                  aria-hidden="true"
                >
                  <X className="size-3 text-[var(--shop-ink-3)]" strokeWidth={3} />
                </span>
                <span className="text-[var(--shop-ink-3)]">{feature.label}</span>
              </>
            )}
          </li>
        ))}
      </ul>

      {tier.quotaNote ? (
        <p className="mt-3 text-xs text-[var(--shop-ink-3)]">{tier.quotaNote}</p>
      ) : null}

      {/* CTA pinned to the card's foot so rows align across tiers. */}
      <div className={`mt-auto ${marketing ? 'pt-6' : 'pt-4'}`}>
        {tier.cta.href && !ctaDisabled ? (
          <Link
            href={tier.cta.href}
            className={ctaClasses}
            aria-label={tier.cta.label}
          >
            {ctaInner}
          </Link>
        ) : (
          <button
            type="button"
            disabled={ctaDisabled}
            aria-label={tier.cta.label}
            onClick={tier.cta.onSelect}
            className={ctaClasses}
          >
            {ctaInner}
          </button>
        )}
        {tier.cta.hint ? (
          <p className="mt-2 text-center text-xs text-[var(--shop-ink-3)]">{tier.cta.hint}</p>
        ) : null}
        {tier.footer ? <div className="mt-3">{tier.footer}</div> : null}
      </div>
    </section>
  );
}

export function TierPricingCards({ tiers, variant = 'marketing', ariaLabel }: TierPricingCardsProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel ?? 'Subscription plans'}
      className={[
        'grid gap-5',
        // 3 side-by-side on desktop; SAME order stacked on mobile.
        tiers.length >= 3 ? 'md:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2',
        'items-start',
      ].join(' ')}
    >
      {tiers.map((tier) => (
        <TierCard key={tier.key} tier={tier} variant={variant} />
      ))}
    </div>
  );
}

export default TierPricingCards;
