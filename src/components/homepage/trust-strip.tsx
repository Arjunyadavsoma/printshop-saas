/**
 * TrustStrip — a slim closing strip directly above the footer.
 *
 * No fabricated statistics, testimonials, ratings, shop counts or awards
 * (the product has none of those). Each item states a verifiable
 * behaviour of the real system, in one quiet line — no icon tiles, no
 * cards:
 *  - 0% commission: payment goes shop-direct via UPI.
 *  - Transparent pricing: per-page rates + exact total pre-checkout.
 *  - Real local network: real shops with live open hours and services.
 *  - File retention: used for the order only, deleted 24 h after pickup.
 */

const ITEMS: { title: string; body: string }[] = [
  {
    title: '0% commission',
    body: 'you pay the shop directly by UPI',
  },
  {
    title: 'Transparent pricing',
    body: 'your total is final before you pay',
  },
  {
    title: 'Real local shops',
    body: 'live open status, services and rates',
  },
  {
    title: 'Files protected',
    body: 'deleted 24 hours after pickup',
  },
];

export function TrustStrip() {
  return (
    <section aria-labelledby="trust-heading" className="border-t border-[var(--hairline)] bg-white">
      <div className="mx-auto w-full max-w-[1120px] px-4 py-10 lg:px-8">
        <h2 id="trust-heading" className="sr-only">
          Why you can rely on Printelyx
        </h2>
        <ul className="flex flex-wrap gap-x-8 gap-y-3">
          {ITEMS.map((item) => (
            <li key={item.title} className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-[14px] font-semibold text-[var(--label)]">{item.title}</span>
              <span className="text-[13px] text-[var(--label-2)]">— {item.body}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default TrustStrip;
