import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

/**
 * BenefitsSection — "Everything printing should be."
 *
 * One asymmetric strip, not a card row: three inline items separated by
 * hairlines (vertical on desktop, horizontal on mobile) — no card borders,
 * no icon tiles. Each item states a REAL capability:
 *  1. Know the price upfront — per-page rates + live total before checkout.
 *  2. Track every order — the Placed → Ready timeline with a pickup code.
 *  3. Files deleted after pickup — the real retention SLA: 24 hours after
 *     collection, 7 days at the very latest.
 *
 * This section is the "Why Printelyx" anchor (#why-printelyx) referenced
 * from the header navigation.
 */

const BENEFITS: { title: string; body: string }[] = [
  {
    title: 'Know the price upfront',
    body: 'Per-page rates are on every shop page, and your exact total is final before you pay anything.',
  },
  {
    title: 'Track every order',
    body: 'Placed, paid, printing, ready — every step is timestamped, and each order carries a pickup code.',
  },
  {
    title: 'Files deleted after pickup',
    body: 'Your documents are used for your order only and are deleted 24 hours after you collect them.',
  },
];

export function BenefitsSection() {
  return (
    <section
      id="why-printelyx"
      aria-labelledby="benefits-heading"
      className="scroll-mt-20 border-t border-[var(--hairline)] bg-[var(--surface)]"
    >
      <div className="mx-auto w-full max-w-[1120px] px-4 py-16 sm:py-20 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
              Why Printelyx
            </p>
            <h2
              id="benefits-heading"
              className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)]"
            >
              Everything printing should be.
            </h2>
            <p className="mt-3 max-w-xl text-[16px] leading-relaxed text-[var(--label-2)]">
              No queues at the counter, no surprise totals, no wondering
              when your documents will be ready.
            </p>
          </div>
          <Link
            href="/how-it-works"
            className="hidden min-h-[44px] items-center gap-1.5 rounded-md text-[15px] font-semibold text-[var(--accent)] transition-colors hover:text-[var(--accent-press)] sm:inline-flex"
          >
            See the full journey
            <ArrowRight className="size-4" strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>

        {/* One strip, three inline items, hairline separators — no cards */}
        <ul className="mt-10 divide-y divide-[var(--hairline)] sm:mt-12 sm:grid sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
          {BENEFITS.map((benefit) => (
            <li key={benefit.title} className="py-6 first:pt-0 last:pb-0 sm:px-8 sm:py-0 sm:first:pl-0 sm:last:pr-0">
              <h3 className="font-display text-[16px] font-bold text-[var(--label)]">{benefit.title}</h3>
              <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--label-2)]">{benefit.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default BenefitsSection;
