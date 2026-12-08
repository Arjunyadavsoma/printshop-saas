import { Check, ChevronRight, Search } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * ProductShowcase — three compact, honest vignettes of the real product
 * surfaces, each rebuilt from the actual class vocabulary of the live
 * screens (no device chrome, no tilted frames, no gradient backdrops):
 *
 *  1. Find a shop  — the /find-a-shop result rows: search field, avatar
 *     tile, bold name, "0.8 km · MG Road", "Open now · B&W ₹2 · Colour ₹8".
 *  2. Print settings — the /s/[shopSlug] studio: file header, the real
 *     Black & White / Colour / Mixed mode selector, page tiles and the
 *     itemised price lines from PriceBreakdown.
 *  3. Track — the /o/[token] timeline in its "ready" state, with the
 *     pickup code tiles.
 *
 * All three vignettes describe the SAME sample order the hero tracks
 * (PX-2481, project-report.pdf, 22 B&W + 2 colour pages = ₹60), so the
 * page tells one coherent story. Mocks are aria-hidden; every caption is
 * visible, honest text. Server-rendered, zero client JS.
 */

/** Stepper node from clear/app-ui TimelineStepIcon. */
function StepIcon({ status }: { status: 'done' | 'current' }) {
  if (status === 'done') {
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]">
        <Check className="size-3.5 text-white" strokeWidth={3} />
      </span>
    );
  }
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-[var(--accent)] bg-white ring-[3px] ring-[var(--accent-tint)]">
      <span className="size-2 rounded-full bg-[var(--accent)]" />
    </span>
  );
}

/** 1 — the /find-a-shop list: search field + two result rows. */
function DiscoverVignette() {
  const shops = [
    {
      initial: 'S',
      name: 'Sri Sai Xerox',
      address: '0.8 km · MG Road, near bus stand',
      open: true,
      rest: 'B&W ₹2 · Colour ₹8',
    },
    {
      initial: 'C',
      name: 'City Print Point',
      address: '1.4 km · Station Road, market complex',
      open: false,
      rest: 'B&W ₹3 · Colour ₹10 · Binding',
    },
  ];
  return (
    <div className="overflow-hidden rounded-[16px] border border-[var(--hairline)] bg-white" aria-hidden="true">
      <div className="border-b border-[var(--hairline)] p-3">
        <div className="flex min-h-[44px] items-center gap-2 rounded-[12px] border border-[var(--hairline)] bg-[var(--fill)] px-3">
          <Search className="size-4 text-[var(--label-3)]" strokeWidth={2} />
          <span className="text-[14px] text-[var(--label-2)]">Search print shops near you</span>
        </div>
      </div>
      {shops.map((shop, i) => (
        <div key={shop.name} className={i > 0 ? 'border-t border-[var(--hairline)]' : ''}>
          <div className="flex w-full items-center gap-3.5 px-4 py-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent-tint)] text-[17px] font-bold text-[var(--accent-tint-text)]">
              {shop.initial}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[15px] font-bold leading-tight text-[var(--label)]">
                {shop.name}
              </span>
              <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">
                {shop.address}
              </span>
              <span className="mt-0.5 truncate text-[13px] leading-tight text-[var(--label-2)]">
                {shop.open && (
                  <span className="font-semibold text-[var(--label)]">Open now</span>
                )}
                {shop.open ? ' · ' : ''}
                {shop.rest}
              </span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-[var(--label-3)]" strokeWidth={2} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** 2 — the /s/[shopSlug] print settings: file, mode selector, pages, price. */
function ConfigureVignette() {
  const modes = [
    { label: 'Black & White', desc: 'All pages in B&W', selected: false },
    { label: 'Colour', desc: 'All pages in colour', selected: false },
    { label: 'Mixed', desc: 'Pick colour pages', selected: true },
  ];
  const colourPages = [3, 7];
  return (
    <div className="rounded-[16px] border border-[var(--hairline)] bg-white p-4" aria-hidden="true">
      {/* File header — the real studio file panel */}
      <div>
        <p className="truncate text-[16px] font-semibold text-[var(--label)]">project-report.pdf</p>
        <p className="mt-0.5 text-[13px] text-[var(--label-2)]">24 pages · 1.2 MB</p>
      </div>

      {/* Print mode selector — the real three-mode panel, Mixed selected */}
      <div className="mt-4 grid grid-cols-3 gap-2">
        {modes.map((m) => (
          <span
            key={m.label}
            className={[
              'flex flex-col items-start rounded-[10px] border px-3 py-2.5',
              m.selected ? 'border-[var(--accent)] bg-[var(--accent-tint)]' : 'border-[var(--hairline)] bg-[var(--surface)]',
            ].join(' ')}
          >
            <span
              className={[
                'text-[14px] font-semibold',
                m.selected ? 'text-[var(--accent-tint-text)]' : 'text-[var(--label)]',
              ].join(' ')}
            >
              {m.label}
            </span>
            <span className="mt-0.5 text-[11px] text-[var(--label-2)]">{m.desc}</span>
          </span>
        ))}
      </div>

      {/* Page tiles — pages 3 and 7 in colour, rest B&W */}
      <div className="mt-4 grid grid-cols-6 gap-1.5">
        {Array.from({ length: 12 }, (_, i) => i + 1).map((page) => (
          <span
            key={page}
            className={[
              'flex h-8 items-center justify-center rounded-[8px] text-[12px] font-semibold tabular-nums',
              colourPages.includes(page)
                ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'
                : 'bg-[var(--fill)] text-[var(--label-2)]',
            ].join(' ')}
          >
            {page}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-[var(--label-2)]">
        Pages 3 and 7 in colour · 22 of 24 pages print B&W
      </p>

      {/* Price lines — the real PriceBreakdown expanded rows */}
      <dl className="mt-4 space-y-2 border-t border-[var(--hairline)] pt-3">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-[14px] text-[var(--label-2)]">22 B&W pages (₹2 each)</dt>
          <dd className="text-[14px] font-medium tabular-nums text-[var(--label)]">₹44</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-[14px] text-[var(--label-2)]">2 colour pages (₹8 each)</dt>
          <dd className="text-[14px] font-medium tabular-nums text-[var(--label)]">₹16</dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t border-[var(--hairline)] pt-2.5">
          <dt className="text-[14px] font-semibold text-[var(--label)]">Total</dt>
          <dd className="text-[18px] font-bold tabular-nums text-[var(--label)]">₹60</dd>
        </div>
      </dl>
    </div>
  );
}

/** 3 — the /o/[token] timeline in its "ready" state. */
function TrackVignette() {
  const steps = [
    { label: 'Order placed', time: '10:02', status: 'done' as const },
    { label: 'Paid · UPI to shop', time: '10:02', status: 'done' as const },
    { label: 'Printing', time: '10:14', status: 'done' as const },
    { label: 'Ready for pickup', time: '10:31', status: 'current' as const },
  ];
  return (
    <div className="rounded-[16px] border border-[var(--hairline)] bg-white p-4" aria-hidden="true">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--label-2)]">
          Order PX-2481
        </p>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--leaf-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--success-text)]">
          Ready
        </span>
      </div>
      <p className="mt-1.5 text-[16px] font-bold text-[var(--label)]">Ready for pickup</p>
      <p className="mt-0.5 text-[13px] text-[var(--label-2)]">Show your pickup code at the counter.</p>

      <div className="mt-3">
        {steps.map((step, i) => (
          <div key={step.label}>
            {i > 0 && <div className="ml-[11px] h-3.5 w-[2px] rounded bg-[var(--accent)]" />}
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="flex items-center gap-3">
                <StepIcon status={step.status} />
                <span className="text-[14px] font-semibold text-[var(--label)]">{step.label}</span>
              </span>
              <span className="shrink-0 text-[12px] tabular-nums text-[var(--label-2)]">{step.time}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between rounded-[12px] bg-[var(--surface)] px-3 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--label-2)]">
          Pickup code
        </p>
        <div className="flex gap-1.5">
          {['4', '8', '2', '9'].map((digit, i) => (
            <span
              key={`${digit}-${i}`}
              className="flex size-9 items-center justify-center rounded-[10px] bg-[var(--fill)] text-[18px] font-bold tabular-nums text-[var(--label)]"
            >
              {digit}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const VIGNETTES: { id: string; title: string; mock: ReactNode; caption: string }[] = [
  {
    id: 'discover',
    title: 'Find a shop',
    mock: <DiscoverVignette />,
    caption: 'Live open status, distance and per-page rates on every result — before you commit to anything.',
  },
  {
    id: 'configure',
    title: 'Choose your settings',
    mock: <ConfigureVignette />,
    caption: 'Black & white, colour or mixed per page — the exact total updates with every change.',
  },
  {
    id: 'track',
    title: 'Track your order',
    mock: <TrackVignette />,
    caption: 'Every step is timestamped. When it is ready, show your pickup code at the counter.',
  },
];

export function ProductShowcase() {
  return (
    <section aria-labelledby="showcase-heading" className="border-t border-[var(--hairline)] bg-white">
      <div className="mx-auto w-full max-w-[1120px] px-4 py-16 sm:py-20 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            The experience
          </p>
          <h2
            id="showcase-heading"
            className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)]"
          >
            See how ordering works
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-[var(--label-2)]">
            The real screens, end to end — from the shop list to the counter.
          </p>
        </div>

        <div className="mt-10 grid gap-8 sm:mt-12 md:grid-cols-3 md:gap-6 lg:gap-8">
          {VIGNETTES.map((vignette, i) => (
            <article key={vignette.id} aria-labelledby={`showcase-${vignette.id}-heading`} className="min-w-0">
              <h3
                id={`showcase-${vignette.id}-heading`}
                className="flex items-baseline gap-2 font-display text-[16px] font-bold text-[var(--label)]"
              >
                <span className="text-[13px] font-bold text-[var(--accent)]">
                  {String(i + 1).padStart(2, '0')}
                </span>
                {vignette.title}
              </h3>
              <div className="mt-3">{vignette.mock}</div>
              <p className="mt-3 text-[14px] leading-relaxed text-[var(--label-2)]">{vignette.caption}</p>
            </article>
          ))}
        </div>

        <p className="mt-10 text-[12px] text-[var(--label-3)]">
          Sample data — illustrative previews of the live screens, not real orders.
        </p>
      </div>
    </section>
  );
}

export default ProductShowcase;
