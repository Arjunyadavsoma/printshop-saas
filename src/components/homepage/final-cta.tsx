import Link from 'next/link';
import { Search, Store, ArrowRight } from 'lucide-react';

/**
 * FinalCTA — the closing conversion section.
 *
 * Customer-first message with both audience CTAs, plus the Stripe-style
 * pricing-transparency link (→ /pricing).
 */

export function FinalCTA() {
  return (
    <section aria-labelledby="final-cta-heading" className="border-t border-[var(--hairline)] bg-white">
      <div className="mx-auto w-full max-w-[1120px] px-4 py-16 sm:py-24 lg:px-8">
        <div className="relative overflow-hidden rounded-3xl bg-[var(--accent)] px-6 py-12 text-center sm:px-12 sm:py-16">
          {/* Decorative rings */}
          <div
            aria-hidden="true"
            className="absolute -left-24 -top-24 size-72 rounded-full border-[40px] border-white/10"
          />
          <div
            aria-hidden="true"
            className="absolute -bottom-32 -right-20 size-96 rounded-full border-[48px] border-white/10"
          />

          <h2
            id="final-cta-heading"
            className="relative font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--on-accent)] sm:text-[36px]"
          >
            Ready to get your documents printed?
          </h2>
          <p className="relative mx-auto mt-3 max-w-md text-[16px] leading-relaxed text-white/85">
            Find a shop near you, upload your files and pay only when you
            know the exact price.
          </p>

          <div className="relative mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/find-a-shop"
              className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-white px-7 text-[16px] font-semibold text-[var(--accent)] shadow-sm transition-all hover:bg-[var(--accent-tint)] sm:w-auto"
            >
              <Search className="size-5" strokeWidth={2} aria-hidden="true" />
              Find a print shop
            </Link>
            <Link
              href="/shop/register"
              className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-white/40 px-6 text-[16px] font-semibold text-white transition-colors hover:bg-white/10 sm:w-auto"
            >
              <Store className="size-5" strokeWidth={2} aria-hidden="true" />
              Explore Printelyx for shops
            </Link>
          </div>

          <p className="relative mt-6 text-[13.5px] text-white/85">
            Curious what printing costs?{' '}
            <Link
              href="/pricing"
              className="inline-flex items-center gap-1 font-semibold text-white underline-offset-4 hover:underline"
            >
              See how pricing works
              <ArrowRight className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </Link>
          </p>
        </div>
      </div>
    </section>
  );
}

export default FinalCTA;
