'use client';

/**
 * PublicPricingPlans — the client island that powers the shopkeeper plan
 * section of the public /pricing page.
 *
 * Owns exactly ONE piece of state: the monthly/yearly billing period (a
 * real radio group — the Clear SegmentedControl implements the WAI-ARIA
 * radiogroup pattern with roving tabindex + arrow keys). Everything else is
 * STATIC data mirroring the seeded catalogue (prisma/subscription-seed.ts):
 *
 *   Starter (key free)    ₹0 forever
 *   Growth  (key starter) ₹199/mo · ₹1,999/yr  ← "Most popular"
 *   Pro     (key pro)     ₹499/mo · ₹4,999/yr
 *
 * Honesty rules (mirrored from /shop/billing):
 *   - every feature row is something the entitlement system actually gates
 *     (analytics, reports, delivery_tracking, advanced_pricing) or a quota
 *     the catalogue actually carries (devices/printers/staff) — no invented
 *     "priority support"/"API access" bullets;
 *   - prices are the platform's published list prices; the exact payable
 *     amount is always computed server-side at checkout;
 *   - enterprise is deliberately absent (hidden tier — its advanced pricing
 *     rules live behind the "Contact us" escape hatch on the Pro card).
 *
 * The "≈ ₹167/₹417 a month" lines are pre-computed display strings of the
 * yearly list price ÷ 12 — marketing copy, not client-side pricing math.
 */

import { useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { SegmentedControl } from '@/components/clear';
import {
  TierPricingCards,
  type TierCardModel,
} from '@/components/billing/tier-pricing-cards';

type Period = 'monthly' | 'yearly';

/** The catalogue list prices (integer paise in the seed; display strings here). */
interface StaticPrice {
  priceLabel: string;
  priceSuffix: string;
  priceNote: string | null;
}

const FREE_PRICE: StaticPrice = {
  priceLabel: '₹0',
  priceSuffix: '',
  priceNote: 'Free forever — no card needed',
};

const GROWTH_PRICES: Record<Period, StaticPrice> = {
  monthly: {
    priceLabel: '₹199',
    priceSuffix: '/ month',
    priceNote: 'Or ₹1,999 billed yearly — 2 months free',
  },
  yearly: {
    priceLabel: '₹1,999',
    priceSuffix: '/ year',
    priceNote: '≈ ₹167 a month — 2 months free',
  },
};

const PRO_PRICES: Record<Period, StaticPrice> = {
  monthly: {
    priceLabel: '₹499',
    priceSuffix: '/ month',
    priceNote: 'Or ₹4,999 billed yearly — 2 months free',
  },
  yearly: {
    priceLabel: '₹4,999',
    priceSuffix: '/ year',
    priceNote: '≈ ₹417 a month — 2 months free',
  },
};

function buildTiers(period: Period): TierCardModel[] {
  return [
    {
      key: 'free',
      name: 'Starter',
      tagline: 'Take print orders online — free forever.',
      badge: null,
      priceLabel: FREE_PRICE.priceLabel,
      priceSuffix: FREE_PRICE.priceSuffix,
      priceNote: FREE_PRICE.priceNote,
      features: [
        { label: 'Online shop page with your own link', included: true },
        { label: 'Unlimited customer orders', included: true },
        { label: 'UPI payments with manual UTR verification', included: true },
        { label: 'Printable QR poster for your counter', included: true },
        { label: '1 connected device', included: true },
        { label: 'Analytics dashboard', included: false },
        { label: 'Daily business reports', included: false },
      ],
      quotaNote: '1 device · 1 printer · 1 staff account',
      cta: { label: 'Start free', href: '/shop/register', hint: 'No card, no lock-in' },
    },
    {
      key: 'starter',
      name: 'Growth',
      tagline: 'Know your numbers — analytics and daily reports.',
      badge: 'Most popular',
      priceLabel: GROWTH_PRICES[period].priceLabel,
      priceSuffix: GROWTH_PRICES[period].priceSuffix,
      priceNote: GROWTH_PRICES[period].priceNote,
      features: [
        { label: 'Everything in Starter', included: true },
        { label: 'Analytics dashboard — orders, revenue, trends', included: true },
        { label: 'Daily business report export', included: true },
        { label: 'Up to 2 connected devices', included: true },
        { label: 'Per-job delivery tracking', included: false },
      ],
      quotaNote: '2 devices · 2 printers · 3 staff accounts',
      cta: { label: 'Start with Growth', href: '/shop/register' },
    },
    {
      key: 'pro',
      name: 'Pro',
      tagline: 'Multi-device print operations with delivery tracking.',
      badge: null,
      priceLabel: PRO_PRICES[period].priceLabel,
      priceSuffix: PRO_PRICES[period].priceSuffix,
      priceNote: PRO_PRICES[period].priceNote,
      features: [
        { label: 'Everything in Growth', included: true },
        { label: 'Up to 10 connected devices', included: true },
        { label: 'Up to 10 printers · 10 staff accounts', included: true },
        { label: 'Per-job delivery tracking', included: true },
        { label: 'Advanced pricing rules', included: false },
      ],
      quotaNote: '10 devices · 10 printers · 10 staff accounts',
      cta: { label: 'Get Pro', href: '/shop/register' },
      footer: (
        <p className="text-center text-xs leading-relaxed text-[var(--shop-ink-3)]">
          Need advanced pricing rules, API access or priority support?{' '}
          <Link
            href="/contact"
            className="font-semibold text-[var(--shop-accent)] underline underline-offset-2"
          >
            Talk to us about Enterprise
          </Link>
          .
        </p>
      ),
    },
  ];
}

export function PublicPricingPlans() {
  const [period, setPeriod] = useState<Period>('monthly');
  const tiers = buildTiers(period);

  return (
    <div className="flex flex-col gap-6">
      {/* Billing period — a real radio group (WAI-ARIA radiogroup). */}
      <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
        <SegmentedControl
          ariaLabel="Billing period"
          value={period}
          onChange={(v) => setPeriod(v as Period)}
          options={[
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly' },
          ]}
          className="w-full sm:w-56"
        />
        <span className="inline-flex items-center rounded-full bg-[var(--shop-accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--shop-accent)]">
          {period === 'yearly' ? '2 months free applied' : 'Save 2 months on yearly'}
        </span>
      </div>

      <TierPricingCards tiers={tiers} variant="marketing" ariaLabel="Printelyx plans for print shops" />

      <p className="mx-auto max-w-[560px] text-center text-xs leading-relaxed text-[var(--shop-ink-3)]">
        Prices are the platform&apos;s published list prices in Indian rupees. Your exact payable
        amount — including any running campaign or coupon — is computed by the platform at
        checkout. Cancel any time; your shop, orders and files always stay yours.
      </p>

      <p className="text-center text-sm text-[var(--shop-ink-2)]">
        Already have a shop?{' '}
        <Link
          href="/shop/billing"
          className="inline-flex items-center gap-1 font-semibold text-[var(--shop-accent)] underline underline-offset-2"
        >
          Manage your plan
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </p>
    </div>
  );
}

export default PublicPricingPlans;
