import { Check, CheckCircle2, ChevronRight, FileText, MapPin } from 'lucide-react';

/**
 * HeroVisual — ONE honest product surface: the order-tracking screen from
 * /o/[token], rebuilt at real scale from the exact class vocabulary of the
 * live interface:
 *
 *  - top row: "Orders" back link + order number (tabular numerals)
 *  - status headline + sub ("Printing now / Most orders are ready in
 *    10–20 minutes.") — the real statusHeadline strings
 *  - a status pill in the platform vocabulary (accent tint + sky-deep text
 *    for "printing"; leaf soft + deep leaf text for "ready")
 *  - the 4-step timeline (Order placed → Paid · UPI to shop → Printing →
 *    Ready for pickup) with the real stepper nodes: done = filled accent
 *    circle with a check, current = accent ring, future = gray outline
 *  - details rows: shop row + file row with the real config line
 *    ("24 pages · 1 copy · Mixed · A4")
 *  - price row ("Total ₹60") with the paid-by-UPI confirmation in leaf green
 *  - pickup code: 44px digit tiles + "Show this code at the counter"
 *
 * One surface, one hairline border, one card shadow. No rotation, no
 * backdrop blur, no floating stack. Server-rendered — zero client JS, zero
 * image payload. The sample order (PX-2481, project-report.pdf, 22 B&W +
 * 2 colour pages = ₹60) is the same order the showcase section configures,
 * so the page tells one coherent story. The mock is aria-hidden; the
 * visible caption discloses the sample data.
 */

/** The pill pair from clear/status-pill (printing + ready states). */
function Pill({ tone, children }: { tone: 'printing' | 'ready'; children: string }) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5',
        'text-xs font-semibold whitespace-nowrap',
        tone === 'printing'
          ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'
          : 'bg-[var(--leaf-soft)] text-[var(--success-text)]',
      ].join(' ')}
    >
      {children}
    </span>
  );
}

/** The stepper node from clear/app-ui TimelineStepIcon. */
function StepIcon({ status }: { status: 'done' | 'current' | 'future' }) {
  if (status === 'done') {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]">
        <Check className="size-4 text-white" strokeWidth={3} />
      </span>
    );
  }
  if (status === 'current') {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--accent)] bg-white ring-4 ring-[var(--accent-tint)]">
        <span className="size-2.5 rounded-full bg-[var(--accent)]" />
      </span>
    );
  }
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-[var(--track)] bg-white" />
  );
}

/** One timeline step + its connector, mirroring the /o/[token] timeline card. */
const STEPS: { label: string; time: string; status: 'done' | 'current' | 'future' }[] = [
  { label: 'Order placed', time: '10:02', status: 'done' },
  { label: 'Paid · UPI to shop', time: '10:02', status: 'done' },
  { label: 'Printing', time: '10:14', status: 'current' },
  { label: 'Ready for pickup', time: '—', status: 'future' },
];

export function HeroVisual() {
  return (
    <figure className="mx-auto w-full max-w-[440px]">
      <div
        aria-hidden="true"
        className="overflow-hidden rounded-[16px] border border-[var(--hairline)] bg-white shadow-[var(--shadow-card)]"
      >
        {/* Top row — the real "< Orders" back row + order number */}
        <div className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3">
          <span className="inline-flex items-center gap-1 text-[15px] font-semibold text-[var(--accent)]">
            <ChevronRight className="size-4 rotate-180" strokeWidth={2} />
            Orders
          </span>
          <span className="inline-flex items-center gap-2">
            {/* Plan §5.1: the "Sample" pill sits ON the card itself — the
                sample data is disclosed at the point of reading, not only
                in the caption. */}
            <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--label-2)]">Sample</span>
            <span className="text-[15px] tabular-nums text-[var(--label-2)]">PX-2481</span>
          </span>
        </div>

        {/* Status headline — the real statusHeadline strings for "printing" */}
        <div className="flex items-start justify-between gap-3 px-4 pb-4 pt-4">
          <div>
            <p className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em] text-[var(--label)]">
              Printing now
            </p>
            <p className="mt-1 text-[15px] leading-snug text-[var(--label-2)]">
              Live updates as your shop prints.
            </p>
          </div>
          <Pill tone="printing">Printing</Pill>
        </div>

        {/* Timeline — the real 4-step lifecycle with stepper nodes */}
        <div className="border-t border-[var(--hairline)] px-4 py-3">
          <div className="mb-1 flex items-baseline justify-between">
            <p className="text-[13px] font-semibold uppercase tracking-[0.1em] text-[var(--label-2)]">
              Status
            </p>
            <p className="text-[11px] text-[var(--label-3)]">Live · updated 10:14</p>
          </div>
          {STEPS.map((step, i) => (
            <div key={step.label}>
              {i > 0 && (
                <div
                  className={[
                    'ml-[13px] h-4 w-[2px] rounded',
                    STEPS[i - 1].status === 'done' ? 'bg-[var(--accent)]' : 'bg-[var(--track)]',
                  ].join(' ')}
                />
              )}
              <div className="flex items-center justify-between gap-3 py-1.5">
                <span className="flex items-center gap-3.5">
                  <StepIcon status={step.status} />
                  <span
                    className={[
                      'text-[15px]',
                      step.status === 'future'
                        ? 'font-medium text-[var(--label-2)]'
                        : 'font-semibold text-[var(--label)]',
                    ].join(' ')}
                  >
                    {step.label}
                  </span>
                </span>
                <span className="shrink-0 text-[13px] tabular-nums text-[var(--label-2)]">
                  {step.time}
                </span>
              </div>
            </div>
          ))}
        </div>

        {/* Details — shop row + file row from the real details card */}
        <div className="border-t border-[var(--hairline)]">
          <div className="flex items-center gap-3.5 px-4 py-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--accent)] text-white">
              <MapPin className="size-5" strokeWidth={2} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[15px] font-semibold leading-tight text-[var(--label)]">
                Sri Sai Xerox
              </span>
              <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">
                MG Road, near bus stand
              </span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-[var(--label-3)]" strokeWidth={2} />
          </div>
          <div className="flex items-center gap-3.5 border-t border-[var(--hairline)] px-4 py-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[var(--label-3)] text-white">
              <FileText className="size-5" strokeWidth={2} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-[15px] font-semibold leading-tight text-[var(--label)]">
                project-report.pdf
              </span>
              <span className="truncate text-[13px] leading-tight text-[var(--label-2)]">
                24 pages · 1 copy · Mixed · A4
              </span>
            </span>
            <span className="shrink-0 text-[15px] font-semibold tabular-nums text-[var(--label)]">
              ₹60
            </span>
          </div>
        </div>

        {/* Price row + payment confirmation (PriceBreakdown total-row style) */}
        <div className="border-t border-[var(--hairline)] px-4 py-3">
          <div className="flex items-baseline justify-between gap-4">
            <span className="text-[14px] font-semibold text-[var(--label)]">Total</span>
            <span className="text-lg font-bold tabular-nums text-[var(--label)]">₹60</span>
          </div>
          <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-[var(--success-text)]">
            <CheckCircle2 className="size-4" strokeWidth={2} />
            Paid by UPI — confirmed by the shop
          </p>
        </div>

        {/* Pickup code — the real digit tiles from PickupCodeTiles */}
        <div className="flex flex-col items-center border-t border-[var(--hairline)] bg-[var(--surface)] px-4 py-4">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--label-2)]">
            Pickup code
          </p>
          <div className="mt-2.5 flex justify-center gap-2">
            {['4', '8', '2', '9'].map((digit, i) => (
              <span
                key={`${digit}-${i}`}
                className="flex size-11 items-center justify-center rounded-[12px] bg-[var(--fill)] text-[22px] font-bold tabular-nums text-[var(--label)]"
              >
                {digit}
              </span>
            ))}
          </div>
          <p className="mt-2.5 text-[13px] text-[var(--label-2)]">Show this code at the counter</p>
        </div>
      </div>

      <figcaption className="mt-3 text-center text-[12px] text-[var(--label-3)]">
        Sample order — illustrative preview of the live tracking page.
      </figcaption>
    </figure>
  );
}

export default HeroVisual;
