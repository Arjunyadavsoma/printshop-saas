import Link from 'next/link';
import { MapPin, IndianRupee, PackageSearch, FileClock, ArrowRight } from 'lucide-react';

/**
 * BenefitsSection — "Everything printing should be."
 *
 * Four cards, each describing a REAL capability:
 *  1. Find local print shops — location-aware discovery (real API).
 *  2. Know the price upfront — per-page rates + live total before checkout.
 *  3. Track your print order — Placed → Printing → Ready timeline.
 *  4. Secure document handling — the real retention SLA: files are
 *     deleted 24 hours after pickup, 7 days at the very latest.
 *
 * This section is the "Why Printelyx" anchor (#why-printelyx) referenced
 * from the header navigation.
 */

const BENEFITS: { icon: typeof MapPin; title: string; body: string }[] = [
  {
    icon: MapPin,
    title: 'Find local print shops',
    body: 'Compare nearby services, open status, waiting times and per-page rates in one view.',
  },
  {
    icon: IndianRupee,
    title: 'Know the price upfront',
    body: 'Select colour, pages and print options — the exact total updates before you checkout.',
  },
  {
    icon: PackageSearch,
    title: 'Track your print order',
    body: 'Follow progress from confirmation to printing to ready-for-pickup, with a pickup code.',
  },
  {
    icon: FileClock,
    title: 'Secure document handling',
    body: 'Files are used only for your order and are deleted 24 hours after you collect them.',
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
              className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)] sm:text-[34px]"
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

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:gap-5">
          {BENEFITS.map(({ icon: Icon, title, body }) => (
            <article
              key={title}
              className="group rounded-2xl border border-[var(--hairline)] bg-white p-5 transition-all hover:-translate-y-0.5 hover:border-[var(--accent-tint)] hover:shadow-[0_12px_28px_-16px_rgba(29,78,216,0.25)] sm:p-6"
            >
              <span className="inline-flex size-11 items-center justify-center rounded-xl bg-[var(--accent-tint)] transition-colors group-hover:bg-[var(--accent)]">
                <Icon
                  className="size-5 text-[var(--accent)] transition-colors group-hover:text-[var(--on-accent)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </span>
              <h3 className="mt-4 font-display text-[17px] font-bold text-[var(--label)]">{title}</h3>
              <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--label-2)]">{body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export default BenefitsSection;
