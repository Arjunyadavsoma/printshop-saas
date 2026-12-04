/**
 * ProductShowcase — three alternating feature rows showing the real
 * customer journey, each with an accurate CSS miniature of the actual
 * product UI (same tokens, same structure):
 *
 *  1. Discover    — shop cards with distance, open status, per-page rates.
 *  2. Configure   — uploaded file card, B&W / Colour / Mix presets,
 *                   per-page selection tiles, live total (the real flow
 *                   from /s/[shopSlug]).
 *  3. Track       — the real dot timeline (Placed → Paid → Printing →
 *                   Ready) with pickup code, from /track.
 *
 * Server-rendered, aria-hidden miniatures with visible captions — nothing
 * here invents capabilities the product does not have.
 */

function DiscoverMock() {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {[
        { initial: 'S', name: 'Sri Sai Xerox', dist: '0.8 km', tags: ['Open now', 'B&W ₹2', 'Colour ₹8'] },
        { initial: 'C', name: 'City Print Point', dist: '1.4 km', tags: ['Open now', 'B&W ₹3'] },
        { initial: 'A', name: 'Anand Digitals', dist: '2.1 km', tags: ['B&W ₹2', 'Binding'] },
      ].map((s) => (
        <div
          key={s.name}
          className="flex items-center gap-3 rounded-xl border border-[var(--hairline)] bg-white p-3.5"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-tint)] font-display text-[15px] font-bold text-[var(--accent)]">
            {s.initial}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">{s.name}</p>
              <span className="shrink-0 text-[11px] font-medium text-[var(--label-3)]">{s.dist}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {s.tags.map((t) => (
                <span
                  key={t}
                  className={[
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    t === 'Open now'
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'border border-[var(--hairline)] text-[var(--label-2)]',
                  ].join(' ')}
                >
                  {t}
                </span>
              ))}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function ConfigureMock() {
  return (
    <div className="rounded-2xl border border-[var(--hairline)] bg-white p-4 sm:p-5" aria-hidden="true">
      {/* Uploaded file card */}
      <div className="flex items-center gap-3 rounded-xl border border-[var(--hairline)] bg-[var(--fill)] p-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white shadow-sm">
          <svg className="size-5 text-[#DC2626]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6" />
          </svg>
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13.5px] font-semibold text-[var(--label)]">project-report.pdf</p>
          <p className="text-[11px] text-[var(--label-2)]">24 pages · preview ready</p>
        </div>
      </div>

      {/* Print-mode presets (the real B&W / Colour / Mix presets) */}
      <div className="mt-3 grid grid-cols-3 gap-2">
        <span className="rounded-lg bg-[var(--accent)] px-2 py-2 text-center text-[12px] font-semibold text-[var(--on-accent)]">
          B&amp;W
        </span>
        <span className="rounded-lg border border-[var(--hairline)] bg-white px-2 py-2 text-center text-[12px] font-semibold text-[var(--label-2)]">
          Colour
        </span>
        <span className="rounded-lg border border-[var(--hairline)] bg-white px-2 py-2 text-center text-[12px] font-semibold text-[var(--label-2)]">
          Mix
        </span>
      </div>

      {/* Page tiles — a few colour, rest B&W (the Mix flow). The colour
          pages must match the caption below: 2, 3, 6 and 10. */}
      <div className="mt-3 grid grid-cols-8 gap-1.5">
        {Array.from({ length: 16 }, (_, i) => (
          <span
            key={i}
            className={[
              'flex h-7 items-center justify-center rounded-md text-[9px] font-semibold',
              [2, 3, 6, 10].includes(i + 1)
                ? 'bg-[var(--accent-tint)] text-[var(--accent)]'
                : 'bg-[var(--fill)] text-[var(--label-2)]',
            ].join(' ')}
          >
            {i + 1}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[10.5px] text-[var(--label-3)]">Colour pages 2, 3, 6, 10 — rest black &amp; white</p>

      {/* Live total (the real PriceBar pattern) */}
      <div className="mt-4 flex items-center justify-between rounded-xl border border-[var(--accent-tint)] bg-[var(--accent-tint)]/50 px-4 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--label-2)]">Total</p>
          <p className="font-display text-[20px] font-bold tabular-nums text-[var(--label)]">₹58</p>
        </div>
        <span className="rounded-full bg-[var(--accent)] px-4 py-2 text-[12.5px] font-semibold text-[var(--on-accent)]">
          Pay by UPI
        </span>
      </div>
    </div>
  );
}

function TrackMock() {
  const steps = [
    { label: 'Order placed', time: '10:02', status: 'done' },
    { label: 'Paid · UPI to shop', time: '10:02', status: 'done' },
    { label: 'Printing', time: '10:14', status: 'current' },
    { label: 'Ready for pickup', time: '—', status: 'future' },
  ];
  return (
    <div className="rounded-2xl border border-[var(--hairline)] bg-white p-4 sm:p-5" aria-hidden="true">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-3)]">Order PX-2481</p>
          <p className="mt-0.5 font-display text-[16px] font-bold text-[var(--label)]">Being printed now</p>
        </div>
        <span className="rounded-full bg-[var(--accent-tint)] px-3 py-1 text-[11px] font-semibold text-[var(--accent)]">
          2 of 4 steps
        </span>
      </div>

      <ol className="mt-4">
        {steps.map((step, i, arr) => (
          <li key={step.label} className="flex gap-3">
            <span className="flex flex-col items-center">
              <span
                className={[
                  'mt-1 size-3 rounded-full',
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
                    'my-1 w-px flex-1',
                    step.status === 'done' ? 'bg-[var(--success)]' : 'bg-[var(--hairline)]',
                  ].join(' ')}
                />
              )}
            </span>
            <span className="flex flex-1 items-baseline justify-between pb-4">
              <span
                className={[
                  'text-[13.5px]',
                  step.status === 'future'
                    ? 'text-[var(--label-3)]'
                    : 'font-medium text-[var(--label)]',
                ].join(' ')}
              >
                {step.label}
              </span>
              <span className="text-[11px] tabular-nums text-[var(--label-3)]">{step.time}</span>
            </span>
          </li>
        ))}
      </ol>

      <div className="flex items-center justify-between rounded-xl border border-dashed border-[var(--accent-tint)] bg-[var(--accent-tint)]/40 px-4 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">Pickup code</p>
        <p className="font-display text-[18px] font-bold tracking-[0.2em] text-[var(--accent)]">4829</p>
      </div>
    </div>
  );
}

const ROWS: {
  id: string;
  kicker: string;
  title: string;
  body: string;
  points: string[];
  mock: React.ReactNode;
}[] = [
  {
    id: 'discover',
    kicker: 'Discover',
    title: 'Shops near you, compared in seconds',
    body: 'Allow location or search by name — every shop shows its live open status, distance, services and starting per-page price before you commit to anything.',
    points: ['Open-now filter', 'Service chips: B&W, colour, scanning, binding', 'Distance and wait times'],
    mock: <DiscoverMock />,
  },
  {
    id: 'configure',
    kicker: 'Configure',
    title: 'Your file, your pages, your price',
    body: 'Upload PDFs, Word, PowerPoint or Excel documents, then choose black-and-white, colour, or mix mode with per-page colour selection. The total updates with every change.',
    points: ['PDF · DOCX · PPTX · XLSX · images', 'Per-page colour selection', 'Exact total before payment'],
    mock: <ConfigureMock />,
  },
  {
    id: 'track',
    kicker: 'Track',
    title: 'From "printing" to "ready" — you know',
    body: 'Every order tracks through placed, paid, printing and ready for pickup. When it is done, show your pickup code at the counter and collect your documents.',
    points: ['Live status timeline', 'Pickup code on every order', 'Pay the shop directly by UPI'],
    mock: <TrackMock />,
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
            className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)] sm:text-[34px]"
          >
            See how ordering works
          </h2>
        </div>

        <div className="mt-12 space-y-14 sm:space-y-16 md:mt-16">
          {ROWS.map((row, i) => (
            <article
              key={row.id}
              className="grid items-center gap-8 md:grid-cols-2 md:gap-12"
            >
              {/* Copy column — alternates left/right on desktop */}
              <div className={i % 2 === 1 ? 'md:order-2' : undefined}>
                <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
                  {row.kicker}
                </p>
                <h3 className="mt-2 font-display text-[22px] font-bold tracking-[-0.01em] text-[var(--label)] sm:text-[26px]">
                  {row.title}
                </h3>
                <p className="mt-3 text-[15.5px] leading-relaxed text-[var(--label-2)]">{row.body}</p>
                <ul className="mt-4 space-y-2">
                  {row.points.map((point) => (
                    <li key={point} className="flex items-start gap-2.5 text-[14.5px] text-[var(--label-2)]">
                      <span
                        className="mt-[7px] size-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                        aria-hidden="true"
                      />
                      {point}
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-[11.5px] text-[var(--label-3)]">
                  Screens are illustrative — sample data, not real orders.
                </p>
              </div>

              {/* Mock column */}
              <div className={i % 2 === 1 ? 'md:order-1' : undefined}>
                <div className="relative">
                  <div
                    aria-hidden="true"
                    className="absolute -inset-4 -z-10 rounded-[28px] bg-gradient-to-br from-[var(--accent-tint)]/50 to-transparent"
                  />
                  {row.mock}
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export default ProductShowcase;
