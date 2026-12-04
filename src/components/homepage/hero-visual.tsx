/**
 * HeroVisual — an honest, crisp product composition for the hero.
 *
 * Instead of a stock photo or an AI-generated image (which always renders
 * garbled pseudo-text), this is a real HTML/CSS miniature of the actual
 * product surfaces, built with the same Clear design tokens the app uses:
 *
 *  - A browser window showing the shop-discovery screen (search bar,
 *    shop cards with distance / open status / service chips / per-page
 *    pricing — the exact structure of the real ShopCard).
 *  - A phone showing the order-tracking screen (the real dot timeline:
 *    Placed → Paid → Printing → Ready → Collected, plus pickup code).
 *
 * Sample shop names and numbers are illustrative; the caption says so.
 * The whole composition is aria-hidden (it duplicates content that is
 * already available as text) and rendered server-side — zero client JS,
 * zero image payload, sharp at every pixel density.
 */

export function HeroVisual() {
  return (
    <figure className="relative mx-auto w-full max-w-[520px]">
      {/* Ambient light-blue wash behind the composition */}
      <div
        aria-hidden="true"
        className="absolute -inset-6 -z-10 rounded-[32px] bg-gradient-to-br from-[var(--accent-tint)] via-white to-white"
      />

      {/* Composition wrapper — on sm+ the phone peeks out from BEHIND the
          browser card's bottom-right corner (card on top, so no card content
          is ever covered); on mobile it stacks below, fully visible. */}
      <div className="relative">
      {/* Browser window — shop discovery (above the phone in z-order) */}
      <div className="relative z-[2] overflow-hidden rounded-2xl border border-[var(--hairline)] bg-white shadow-[0_12px_40px_-12px_rgba(29,78,216,0.18)]">
        {/* Chrome bar */}
        <div className="flex items-center gap-2 border-b border-[var(--hairline)] bg-[var(--fill)] px-4 py-2.5">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-[#CBD5E1]" />
            <span className="size-2.5 rounded-full bg-[#CBD5E1]" />
            <span className="size-2.5 rounded-full bg-[#CBD5E1]" />
          </span>
          <span className="mx-auto flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-medium text-[var(--label-3)]">
            printelyx.cc.cd/find-a-shop
          </span>
        </div>

        <div className="p-4 sm:p-5" aria-hidden="true">
          {/* Search bar */}
          <div className="flex items-center gap-2 rounded-xl border border-[var(--hairline)] bg-[var(--fill)] px-3 py-2.5">
            <svg className="size-4 text-[var(--label-3)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <span className="text-[13px] text-[var(--label-2)]">Search print shops near you…</span>
            <span className="ml-auto rounded-md bg-[var(--accent-tint)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
              Near me
            </span>
          </div>

          {/* Shop card 1 */}
          <div className="mt-3 rounded-xl border border-[var(--hairline)] bg-white p-3.5">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-tint)] font-display text-[15px] font-bold text-[var(--accent)]">
                S
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-[14px] font-semibold text-[var(--label)]">Sri Sai Xerox</p>
                  <span className="shrink-0 text-[11px] font-medium text-[var(--label-3)]">0.8 km</span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--label-3)]">MG Road, near bus stand</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                    <span className="size-1.5 rounded-full bg-[var(--success)]" />
                    Open now
                  </span>
                  <span className="rounded-full border border-[var(--hairline)] px-2 py-0.5 text-[10px] font-medium text-[var(--label-2)]">B&amp;W ₹2/page</span>
                  <span className="rounded-full border border-[var(--hairline)] px-2 py-0.5 text-[10px] font-medium text-[var(--label-2)]">Colour ₹8/page</span>
                </div>
              </div>
            </div>
          </div>

          {/* Shop card 2 — same contrast as card 1 (no opacity dim:
              axe measures the dimmed greys below 4.5:1) */}
          <div className="mt-2.5 rounded-xl border border-[var(--hairline)] bg-white p-3.5">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-tint)] font-display text-[15px] font-bold text-[var(--accent)]">
                C
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-[14px] font-semibold text-[var(--label)]">City Print Point</p>
                  <span className="shrink-0 text-[11px] font-medium text-[var(--label-3)]">1.4 km</span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--label-3)]">Station Road, market complex</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-semibold text-[#166534]">
                    <span className="size-1.5 rounded-full bg-[var(--success)]" />
                    Open now
                  </span>
                  <span className="rounded-full border border-[var(--hairline)] px-2 py-0.5 text-[10px] font-medium text-[var(--label-2)]">B&amp;W ₹3/page</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Phone — order tracking. Mobile: stacked below the browser card,
          centred and fully visible. sm+: BEHIND the card, peeking out of
          its bottom-right corner (the card stays on top, so its content is
          never covered; the caption's 48px margin clears the overhang). */}
      <div
        aria-hidden="true"
        className="relative z-10 mx-auto mt-5 w-[176px] overflow-hidden rounded-[24px] border border-[var(--hairline)] bg-white shadow-[0_16px_40px_-12px_rgba(15,23,42,0.25)] sm:absolute sm:-bottom-6 sm:-right-3 sm:z-[1] sm:mt-0 sm:w-[192px] lg:-right-5"
      >
        {/* Notch */}
        <div className="flex justify-center pt-2">
          <span className="h-1 w-12 rounded-full bg-[#CBD5E1]" />
        </div>
        <div className="p-3.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--label-3)]">
            Order PX-2481
          </p>
          <p className="mt-0.5 text-[13px] font-semibold text-[var(--label)]">Being printed now</p>

          {/* Dot timeline (mirrors the real StatusTimeline) */}
          <ol className="mt-3 flex flex-col gap-0">
            {[
              { label: 'Placed', status: 'done' },
              { label: 'Paid · UPI', status: 'done' },
              { label: 'Printing', status: 'current' },
              { label: 'Ready for pickup', status: 'future' },
            ].map((step, i, arr) => (
              <li key={step.label} className="flex gap-2">
                <span className="flex flex-col items-center">
                  <span
                    className={[
                      'mt-0.5 size-2.5 rounded-full',
                      step.status === 'done'
                        ? 'bg-[var(--success)]'
                        : step.status === 'current'
                          ? 'bg-[var(--accent)] ring-[3px] ring-[var(--accent-tint)]'
                          : 'border border-[var(--hairline)] bg-white',
                    ].join(' ')}
                  />
                  {i < arr.length - 1 && (
                    <span
                      className={[
                        'my-0.5 w-px flex-1',
                        step.status === 'done' ? 'bg-[var(--success)]' : 'bg-[var(--hairline)]',
                      ].join(' ')}
                    />
                  )}
                </span>
                <span
                  className={[
                    'pb-2.5 text-[11px] leading-tight',
                    step.status === 'future' ? 'text-[var(--label-3)]' : 'font-medium text-[var(--label)]',
                  ].join(' ')}
                >
                  {step.label}
                </span>
              </li>
            ))}
          </ol>

          {/* Pickup code */}
          <div className="mt-1 rounded-lg border border-dashed border-[var(--accent-tint)] bg-[var(--accent-tint)] px-2.5 py-1.5 text-center">
            <p className="text-[9px] font-semibold uppercase tracking-wider text-[var(--accent)]">Pickup code</p>
            <p className="font-display text-[16px] font-bold tracking-[0.2em] text-[var(--accent)]">4829</p>
          </div>
        </div>
      </div>
      </div>

      <figcaption className="mt-4 text-center text-[12px] text-[var(--label-3)] sm:mt-12">
        Illustrative preview of the Printelyx customer experience.
      </figcaption>
    </figure>
  );
}

export default HeroVisual;
