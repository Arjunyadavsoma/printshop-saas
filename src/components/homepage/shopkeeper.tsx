import Link from 'next/link';
import { ArrowRight, Printer } from 'lucide-react';

/**
 * ShopkeeperSection — the secondary conversion section (#for-shops).
 *
 * A flat light-blue wash (one token, no gradient) on the consumer surface —
 * sky accent only, no shop violet. Every benefit listed is a REAL
 * capability of the shopkeeper portal (/shop/*) and the operator console
 * (/console). One CTA only: "I run a print shop" → /shop/register (the
 * real onboarding wizard); shopkeeper login stays in the header and
 * footer, and operators get a single secondary link to /console.
 */

const FEATURES: { title: string; body: string }[] = [
  {
    title: 'Receive digital print orders',
    body: 'Customer orders arrive with files, options and payment status — no WhatsApp back-and-forth.',
  },
  {
    title: 'Connect Windows PrintEXE',
    body: 'The PrintEXE companion links your shop PC and printers to your online queue.',
  },
  {
    title: 'Manage printers and queues',
    body: 'See every printer, its status and the live print queue from one workspace.',
  },
  {
    title: 'Set your own pricing',
    body: 'Your per-page rates and services — customers always see your real prices.',
  },
];

/** The live print-queue board (/shop/print-jobs) in miniature. */
function QueueMock() {
  const jobs = [
    { id: 'PX-2481', file: 'project-report.pdf', status: 'Printing', tone: 'accent' },
    { id: 'PX-2479', file: 'bus-pass.pdf', status: 'Queued', tone: 'neutral' },
    { id: 'PX-2478', file: 'notes-ch3.docx', status: 'Printed', tone: 'success' },
  ] as const;
  return (
    <div className="rounded-[16px] border border-[var(--hairline)] bg-white p-4 sm:p-5" aria-hidden="true">
      <div className="flex items-center justify-between">
        <p className="font-display text-[16px] font-bold text-[var(--label)]">Print queue</p>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--leaf-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--success-text)]">
          <span className="size-1.5 rounded-full bg-[var(--leaf)]" />
          2 printers online
        </span>
      </div>
      <div className="mt-3 space-y-2">
        {jobs.map((job) => (
          <div
            key={job.id}
            className="flex items-center gap-3 rounded-[12px] border border-[var(--hairline)] bg-white px-3.5 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-semibold text-[var(--label)]">{job.file}</p>
              <p className="text-[12px] text-[var(--label-3)]">Order {job.id}</p>
            </div>
            <span
              className={[
                'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                job.tone === 'accent'
                  ? 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]'
                  : job.tone === 'success'
                    ? 'bg-[var(--leaf-soft)] text-[var(--success-text)]'
                    : 'bg-[var(--fill)] text-[var(--label-2)]',
              ].join(' ')}
            >
              {job.status}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[12px] text-[var(--label-3)]">Illustrative preview — sample jobs.</p>
    </div>
  );
}

export function ShopkeeperSection() {
  return (
    <section
      id="for-shops"
      aria-labelledby="shops-heading"
      className="scroll-mt-20 border-t border-[var(--hairline)] bg-[var(--accent-tint)]/40"
    >
      <div className="mx-auto grid w-full max-w-[1120px] items-center gap-12 px-4 py-16 sm:py-20 lg:grid-cols-2 lg:gap-14 lg:px-8">
        {/* Copy + features */}
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            For print shops
          </p>
          <h2
            id="shops-heading"
            className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)]"
          >
            Run a print shop?
          </h2>
          <p className="mt-3 max-w-lg text-[16px] leading-relaxed text-[var(--label-2)]">
            Manage orders, printers and your print queue from one connected
            workspace — and keep every rupee: customers pay you directly by
            UPI, Printelyx takes 0% commission.
          </p>

          <ul className="mt-8 grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {FEATURES.map((feature) => (
              <li key={feature.title}>
                <h3 className="text-[16px] font-semibold text-[var(--label)]">{feature.title}</h3>
                <p className="mt-1 text-[14px] leading-relaxed text-[var(--label-2)]">{feature.body}</p>
              </li>
            ))}
          </ul>

          {/* One CTA + one secondary link — login stays in the header/footer */}
          <div className="mt-8">
            <Link
              href="/shop/register"
              className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-7 text-[16px] font-semibold text-[var(--on-accent)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--accent-press)] sm:w-auto"
            >
              <Printer className="size-5" strokeWidth={2} aria-hidden="true" />
              I run a print shop
            </Link>
            <p className="mt-4 text-[14px] text-[var(--label-2)]">
              Already onboarded?{' '}
              <Link
                href="/console"
                className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Open the operator console
                <ArrowRight className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </Link>
            </p>
          </div>
        </div>

        {/* Queue mockup — the live /shop/print-jobs board in miniature */}
        <div className="lg:pl-6">
          <QueueMock />
        </div>
      </div>
    </section>
  );
}

export default ShopkeeperSection;
