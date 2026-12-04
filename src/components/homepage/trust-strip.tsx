import { BadgeIndianRupee, ShieldCheck, MapPinned, FileClock } from 'lucide-react';

/**
 * TrustStrip — evidence-backed trust signals only.
 *
 * No fabricated statistics, testimonials, ratings, shop counts or awards
 * (the product has none of those). Each item states a verifiable
 * behaviour of the real system:
 *  - 0% commission: payment goes shop-direct via UPI.
 *  - Transparent pricing: per-page rates + exact total pre-checkout.
 *  - Real order tracking: Placed → Ready timeline with pickup code.
 *  - Local network: real shops with real open hours and services.
 */

const ITEMS: { icon: typeof BadgeIndianRupee; title: string; body: string }[] = [
  {
    icon: BadgeIndianRupee,
    title: '0% commission',
    body: 'You pay the shop directly by UPI. No markups, no platform fees.',
  },
  {
    icon: ShieldCheck,
    title: 'Transparent pricing',
    body: 'Per-page rates are on every shop page; your total is final before you pay.',
  },
  {
    icon: MapPinned,
    title: 'A real local network',
    body: 'Real shops with live open status, services and wait times — not listings.',
  },
  {
    icon: FileClock,
    title: 'Your files, protected',
    body: 'Documents are used for your order only and deleted 24 hours after pickup.',
  },
];

export function TrustStrip() {
  return (
    <section aria-labelledby="trust-heading" className="border-t border-[var(--hairline)] bg-white">
      <div className="mx-auto w-full max-w-[1120px] px-4 py-14 sm:py-16 lg:px-8">
        <h2 id="trust-heading" className="sr-only">
          Why you can rely on Printelyx
        </h2>
        <ul className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {ITEMS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-3.5">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-tint)] bg-[var(--accent-tint)]/50">
                <Icon className="size-5 text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
              </span>
              <div>
                <p className="text-[15px] font-semibold text-[var(--label)]">{title}</p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--label-2)]">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default TrustStrip;
