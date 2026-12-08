import Link from 'next/link';
import { Search, Store, IndianRupee, ShieldCheck, PackageSearch } from 'lucide-react';
import { HeroVisual } from './hero-visual';

/**
 * HeroSection — the customer-first opening of the homepage.
 *
 * Desktop: two columns (copy left, the real /o/[token] tracking card right).
 * Mobile: single column — headline, description, both CTAs, then the
 * product surface below the actions (per the responsive spec).
 *
 * The surface is flat white — no gradient washes, no decorative rings;
 * separation comes from the product card's hairline border alone.
 *
 * Every claim is a real capability:
 *  - "Clear pricing" → per-page rates shown before checkout.
 *  - "Secure upload" → files are deleted 24 h after pickup.
 *  - "Order tracking" → every order tracks Placed → Ready for pickup.
 */

const TRUST_ITEMS: { icon: typeof IndianRupee; label: string }[] = [
  { icon: IndianRupee, label: 'Clear pricing upfront' },
  { icon: ShieldCheck, label: 'Files deleted after pickup' },
  { icon: PackageSearch, label: 'Track every order' },
];

export function HeroSection() {
  return (
    <section aria-labelledby="hero-heading" className="bg-white">
      {/* grid-cols-1 = minmax(0,1fr) — lets the track shrink below item
          min-content at 320px instead of overflowing (grid blowout); both
          items carry min-w-0 so their content wraps/truncates, not spills. */}
      <div className="mx-auto grid w-full max-w-[1120px] grid-cols-1 items-center gap-12 px-4 pb-16 pt-12 sm:pt-16 lg:grid-cols-2 lg:gap-10 lg:px-8 lg:pb-24 lg:pt-20">
        {/* Copy column */}
        <div className="max-w-xl min-w-0">
          <p className="inline-flex items-center gap-2 rounded-full border border-[var(--accent-tint)] bg-white px-3 py-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-[var(--accent)]">
            <span className="size-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            Local printing, made simple
          </p>

          <h1
            id="hero-heading"
            className="mt-5 font-display text-[36px] font-bold leading-[1.08] tracking-[-0.02em] text-[var(--label)] sm:text-[44px] lg:text-[52px]"
          >
            Your documents.
            <br />
            Printed locally.
            <br />
            <span className="text-[var(--accent)]">Without the hassle.</span>
          </h1>

          <p className="mt-5 max-w-md text-[16px] leading-relaxed text-[var(--label-2)]">
            Find nearby print shops, upload your files, choose your print
            options and track every order in one place.
          </p>

          {/* CTAs — customer action first and dominant */}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/find-a-shop"
              className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-7 text-[16px] font-semibold text-[var(--on-accent)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--accent-press)] active:translate-y-px"
            >
              <Search className="size-5" strokeWidth={2} aria-hidden="true" />
              Find a print shop
            </Link>
            <Link
              href="/shop/register"
              className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full border border-[var(--hairline)] bg-white px-6 text-[16px] font-semibold text-[var(--label)] transition-colors hover:border-[var(--accent-tint)] hover:bg-[var(--accent-tint)]/50"
            >
              <Store className="size-5 text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
              I run a print shop
            </Link>
          </div>

          {/* Trust indicators — real capabilities only */}
          <ul className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2">
            {TRUST_ITEMS.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center gap-2 text-[14px] font-medium text-[var(--label-2)]">
                <Icon className="size-4 text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
                {label}
              </li>
            ))}
          </ul>
        </div>

        {/* Product column — the real order-tracking surface */}
        <div className="min-w-0 lg:pl-4">
          <HeroVisual />
        </div>
      </div>
    </section>
  );
}

export default HeroSection;
