import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, BadgeCheck, Printer } from 'lucide-react';
import { SiteHeader } from '@/components/clear/site-header';
import { SiteFooter } from '@/components/clear/site-footer';
import { ConsumerTabBar } from '@/components/clear/consumer-tab-bar';
import { PublicPricingPlans } from '@/components/billing/public-pricing-plans';
import { Accordion } from '@/components/clear/accordion';

export const metadata: Metadata = {
  title: 'Pricing — plans for print shops',
  description:
    'Three simple plans for Indian print shops: Starter free forever, Growth at ₹199/month, Pro at ₹499/month. 0% commission on your print sales — customers pay your shop directly by UPI.',
  alternates: { canonical: '/pricing' },
};

/**
 * /pricing — the public pricing page (subscription 3-tier redesign).
 *
 * Two honest halves:
 *
 *   1. SHOP PLANS — the 3-tier presentation (Starter ₹0 / Growth ₹199 /
 *      Pro ₹499) rendered by the PublicPricingPlans client island
 *      (monthly-yearly radio toggle + TierPricingCards). Every feature row
 *      is something the entitlement system actually gates; the enterprise
 *      tier is deliberately hidden (custom contracts → "Contact us" on the
 *      Pro card edge).
 *
 *   2. PRINT RATES — the per-page price table built from the live pricing
 *      engine's defaults (packages/core/src/domain/shop.ts —
 *      createDefaultPricingConfig), kept verbatim from the previous page:
 *      Printelyx adds nothing to the print cost and charges shops 0%
 *      commission.
 *
 * The page composes the public chrome itself (SiteHeader/SiteFooter/
 * ConsumerTabBar) instead of InfoShell so the 3 plan cards can use the full
 * 1120px container while prose stays in the 720px readable column.
 */

const FAQS: { q: string; a: string }[] = [
  {
    q: 'Is the Starter plan really free?',
    a: 'Yes — ₹0 forever, no card needed. Your online shop page, unlimited customer orders, UPI payments with manual verification and one connected device are all included. Upgrade only when you want analytics and more devices.',
  },
  {
    q: 'What counts as a connected device?',
    a: 'A device is a connected print installation — the Windows print agent or a paired companion device at your counter. Starter includes 1, Growth up to 2 and Pro up to 10. Your printers and staff accounts follow the same ladder.',
  },
  {
    q: 'Can I change or cancel my plan any time?',
    a: 'Yes. Upgrade or downgrade from Billing → Available plans whenever you like. Cancelling keeps everything you paid for until the end of the paid period — nothing is removed before that date.',
  },
  {
    q: 'Does Printelyx take a commission on my print sales?',
    a: 'Never. Customers pay your shop directly by UPI, to your own UPI ID. Printelyx charges 0% commission — the only cost is the optional plan you choose above.',
  },
  {
    q: 'What happens if a payment fails or my plan lapses?',
    a: 'Your shop data is intact and the core order flow keeps working on free-tier terms. Paid features pause after a short grace window (7 days) — renew from the billing page to restore them.',
  },
];

/** Per-page print rates from the engine defaults (kept from the previous page). */
const ROWS: { type: string; a4: string; a3: string }[] = [
  { type: 'Black & white, one side', a4: '₹2', a3: '₹4' },
  { type: 'Colour, one side', a4: '₹6', a3: '₹12' },
  { type: 'Black & white, both sides', a4: '₹1.80', a3: '₹3.60' },
  { type: 'Colour, both sides', a4: '₹5.40', a3: '₹10.80' },
];

export default function PricingPage() {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-[var(--ground)]">
      <SiteHeader />

      <main className="w-full flex-1 pb-[calc(72px+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-0">
        {/* ── Hero ── */}
        <section className="mx-auto w-full max-w-[1200px] px-4 pt-12 sm:px-0">
          <div className="mx-auto max-w-[760px] text-center">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-[var(--shop-accent-soft)] px-3.5 py-1 text-xs font-semibold text-[var(--shop-accent)]">
              <Printer className="size-3.5" aria-hidden="true" />
              Plans for print shops
            </p>
            <h1 className="type-hero mt-4 text-balance">
              Pricing that grows with your shop
            </h1>
            <p className="type-sub mx-auto mt-4 max-w-[560px] text-balance">
              Start free forever. Upgrade when you need analytics, more devices and
              delivery tracking. Customers always pay your shop directly by UPI —{' '}
              <span className="font-semibold text-[var(--label)]">0% commission, ever</span>.
            </p>
            <ul className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px] font-medium text-[var(--label-2)]">
              {['Free forever tier', 'Cancel any time', 'UPI AutoPay or prepaid'].map((item) => (
                <li key={item} className="inline-flex items-center gap-1.5">
                  <BadgeCheck className="size-4 text-[var(--shop-accent)]" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── The 3-tier cards (full-width band, client island) ── */}
        <section
          aria-label="Shop plans"
          className="mt-12 border-y border-[var(--shop-border)] bg-[var(--shop-bg)] py-14"
        >
          <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-0">
            <PublicPricingPlans />
          </div>
        </section>

        {/* ── FAQ — shared accordion component (Sprint 1 reuse: same
            component as the homepage FAQ + help centre) ── */}
        <section aria-label="Frequently asked questions" className="mx-auto w-full max-w-[1200px] px-4 py-14 sm:px-0">
          <div className="mx-auto max-w-[760px]">
            <h2 className="type-section">Questions, answered</h2>
            <div className="mt-5 divide-y divide-[var(--hairline)] rounded-2xl border border-[var(--hairline)] bg-white">
              {FAQS.map((faq) => (
                <Accordion key={faq.q} title={faq.q}>
                  <p className="pb-1 text-[14.5px] leading-relaxed text-[var(--label-2)]">{faq.a}</p>
                </Accordion>
              ))}
            </div>
          </div>
        </section>

        {/* ── Final CTA ── */}
        <section aria-label="Get started" className="mx-auto w-full max-w-[1200px] px-4 pb-16 sm:px-0">
          <div className="mx-auto flex max-w-[760px] flex-col items-center gap-4 rounded-[var(--radius-card)] border border-[var(--shop-border)] bg-[var(--shop-surface)] p-8 text-center shadow-[0_1px_3px_rgba(23,32,51,0.07)]">
            <h2 className="type-section">Start free — upgrade when you&apos;re ready</h2>
            <p className="max-w-[480px] text-[15px] leading-relaxed text-[var(--label-2)]">
              Register your shop in minutes and get your online page, QR poster and UPI
              payments today. Growth and Pro are one click away inside Billing.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/shop/register"
                className="inline-flex min-h-[48px] items-center gap-2 rounded-[var(--radius-button)] bg-[var(--shop-accent)] px-6 text-[15px] font-semibold text-white transition-colors hover:bg-[var(--shop-accent-press)]"
              >
                Register your shop
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link
                href="/contact"
                className="inline-flex min-h-[48px] items-center rounded-[var(--radius-button)] border border-[var(--shop-border)] bg-[var(--shop-surface)] px-6 text-[15px] font-semibold text-[var(--shop-ink)] transition-colors hover:bg-[var(--shop-bg)]"
              >
                Talk to us
              </Link>
            </div>
          </div>
        </section>

        {/* ── Print rates (what customers pay — kept from the previous page) ── */}
        <section
          aria-label="What customers pay for prints"
          className="border-t border-[var(--hairline)] bg-[var(--surface)] py-14"
        >
          <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-0">
            <div className="mx-auto max-w-[760px]">
              <h2 className="type-section">What your customers pay for prints</h2>
              <p className="mt-2 type-body">
                Printelyx adds nothing to your print cost. Every shop sets its own rates, and
                customers see them before they pay — on the shop&apos;s page, and again as a
                line-by-line total on the review screen of the order.
              </p>

              <h3 className="mt-8 text-[16px] font-semibold text-[var(--label)]">Typical rates per page</h3>
              <p className="mt-2 type-body">
                These are the platform&apos;s default rates. Prices are set by each shop; a
                shop&apos;s exact prices are shown on its page.
              </p>

              <div className="mt-4 overflow-hidden rounded-[14px] bg-[var(--surface-elevated)]">
                <table className="w-full text-left text-[15px]">
                  <thead>
                    <tr className="border-b border-border text-[var(--label-2)]">
                      <th scope="col" className="px-4 py-3 font-medium">Print type</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">A4</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">A3</th>
                    </tr>
                  </thead>
                  <tbody className="text-[var(--label)]">
                    {ROWS.map((row, i) => (
                      <tr key={row.type} className={i < ROWS.length - 1 ? 'border-b border-border' : ''}>
                        <th scope="row" className="px-4 py-3 font-normal">{row.type}</th>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{row.a4}</td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums">{row.a3}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 className="mt-8 text-[16px] font-semibold text-[var(--label)]">Discounts</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[16px] leading-[1.6] text-[var(--label-2)]">
                <li>
                  <span className="font-medium text-[var(--label)]">Double-sided: 10% off</span> the
                  per-page rate — that is where the both-sides prices above come from.
                </li>
                <li>
                  <span className="font-medium text-[var(--label)]">Bulk: 5% off</span> the order once
                  it reaches 100 pages.
                </li>
                <li>
                  <span className="font-medium text-[var(--label)]">Minimum order: ₹5.</span> Very
                  small orders are rounded up to ₹5.
                </li>
              </ul>

              <h3 className="mt-8 text-[16px] font-semibold text-[var(--label)]">Worked example</h3>
              <p className="mt-2 type-body">
                9 black &amp; white pages and 3 colour pages, A4, one side: 9 × ₹2 + 3 × ₹6 ={' '}
                <span className="font-semibold text-[var(--label)]">₹36</span>. The same file printed
                double-sided costs 10% less.
              </p>

              <h3 className="mt-8 text-[16px] font-semibold text-[var(--label)]">How payment works</h3>
              <p className="mt-2 type-body">
                Customers pay the shop directly by UPI, using the shop&apos;s own UPI ID. Printelyx
                never handles the money and charges 0% commission. The shop confirms each payment by
                matching the UTR number from the UPI receipt before printing starts.
              </p>

              <p className="mt-10 text-[15px] leading-[1.6] text-[var(--label-2)]">
                Something look wrong on a shop&apos;s rates? The shop can change them any time from its
                dashboard — or{' '}
                <Link href="/contact" className="text-[var(--accent)] underline">contact us</Link> and
                we&apos;ll pass it on.
              </p>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
      <ConsumerTabBar />
    </div>
  );
}
