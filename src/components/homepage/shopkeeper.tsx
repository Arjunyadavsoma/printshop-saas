import Link from 'next/link';
import { Store, MonitorSmartphone, Printer, ListOrdered, Settings2, BarChart3, ArrowRight } from 'lucide-react';

/**
 * ShopkeeperSection — the secondary conversion section (#for-shops).
 *
 * Light-blue contrasting surface (per the spec: "Use a contrasting
 * light-blue background"). Every benefit listed is a REAL capability of
 * the shopkeeper portal (/shop/*) and the operator console (/console):
 * orders, printers, queues, devices incl. the Windows PrintEXE
 * companion, pricing, reports.
 *
 * CTAs: "Explore Printelyx for shops" → /shop/register (the real shop
 * onboarding wizard); "Shopkeeper login" → /shop/login. The operator
 * console (moved from / to /console by this redesign) stays reachable
 * via a tertiary link.
 */

const FEATURES: { icon: typeof Store; title: string; body: string }[] = [
  {
    icon: ListOrdered,
    title: 'Receive digital print orders',
    body: 'Customer orders arrive with files, options and payment status — no WhatsApp back-and-forth.',
  },
  {
    icon: MonitorSmartphone,
    title: 'Connect Windows PrintEXE',
    body: 'The PrintEXE companion links your shop PC and printers to your online queue.',
  },
  {
    icon: Printer,
    title: 'Manage printers and queues',
    body: 'See every printer, its status and the live print queue from one workspace.',
  },
  {
    icon: Settings2,
    title: 'Set your own pricing',
    body: 'Your per-page rates and services — customers always see your real prices.',
  },
  {
    icon: BarChart3,
    title: 'Monitor shop operations',
    body: 'Orders, revenue and device connectivity at a glance, with reports to review.',
  },
  {
    icon: Store,
    title: 'Bring your shop online',
    body: 'A public shop page, a QR poster for your counter and walk-in mode for in-store customers.',
  },
];

function QueueMock() {
  const jobs = [
    { id: 'PX-2481', file: 'project-report.pdf', status: 'Printing', tone: 'accent' },
    { id: 'PX-2479', file: 'bus-pass.pdf', status: 'Queued', tone: 'neutral' },
    { id: 'PX-2478', file: 'notes-ch3.docx', status: 'Done', tone: 'success' },
  ] as const;
  return (
    <div className="rounded-2xl border border-white/60 bg-white p-4 shadow-[0_16px_40px_-16px_rgba(29,78,216,0.25)] sm:p-5" aria-hidden="true">
      <div className="flex items-center justify-between">
        <p className="font-display text-[15px] font-bold text-[var(--label)]">Print queue</p>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DCFCE7] px-2.5 py-1 text-[10.5px] font-semibold text-[#166534]">
          <span className="size-1.5 animate-pulse rounded-full bg-[var(--success)] motion-reduce:animate-none" />
          2 printers online
        </span>
      </div>
      <div className="mt-3 space-y-2">
        {jobs.map((job) => (
          <div
            key={job.id}
            className="flex items-center gap-3 rounded-xl border border-[var(--hairline)] bg-white px-3.5 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-[var(--label)]">{job.file}</p>
              <p className="text-[10.5px] text-[var(--label-3)]">Order {job.id}</p>
            </div>
            <span
              className={[
                'shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-semibold',
                job.tone === 'accent'
                  ? 'bg-[var(--accent-tint)] text-[var(--accent)]'
                  : job.tone === 'success'
                    ? 'bg-[#DCFCE7] text-[#166534]'
                    : 'bg-[var(--fill)] text-[var(--label-2)]',
              ].join(' ')}
            >
              {job.status}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-[10.5px] text-[var(--label-3)]">Illustrative preview — sample jobs.</p>
    </div>
  );
}

export function ShopkeeperSection() {
  return (
    <section
      id="for-shops"
      aria-labelledby="shops-heading"
      className="scroll-mt-20 border-t border-[var(--hairline)] bg-gradient-to-b from-[var(--accent-tint)]/70 via-[var(--accent-tint)]/40 to-white"
    >
      <div className="mx-auto grid w-full max-w-[1120px] items-center gap-12 px-4 py-16 sm:py-20 lg:grid-cols-2 lg:gap-14 lg:px-8">
        {/* Copy + features */}
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            For print shops
          </p>
          <h2
            id="shops-heading"
            className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)] sm:text-[34px]"
          >
            Run a print shop?
          </h2>
          <p className="mt-3 max-w-lg text-[16px] leading-relaxed text-[var(--label-2)]">
            Manage orders, printers and your print queue from one connected
            workspace — and keep every rupee: customers pay you directly by
            UPI, Printelyx takes 0% commission.
          </p>

          <ul className="mt-8 grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {FEATURES.map(({ icon: Icon, title, body }) => (
              <li key={title}>
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-white shadow-sm">
                  <Icon className="size-[18px] text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
                </span>
                <h3 className="mt-2.5 text-[15px] font-semibold text-[var(--label)]">{title}</h3>
                <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--label-2)]">{body}</p>
              </li>
            ))}
          </ul>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/shop/register"
              className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-7 text-[16px] font-semibold text-[var(--on-accent)] shadow-[0_8px_20px_-6px_rgba(29,78,216,0.45)] transition-colors hover:bg-[var(--accent-press)]"
            >
              Explore Printelyx for shops
              <ArrowRight className="size-4" strokeWidth={2} aria-hidden="true" />
            </Link>
            <Link
              href="/shop/login"
              className="inline-flex min-h-[52px] items-center justify-center rounded-full border border-[var(--hairline)] bg-white px-6 text-[15px] font-semibold text-[var(--label)] transition-colors hover:border-[var(--accent-tint)] hover:bg-white/60"
            >
              Shopkeeper login
            </Link>
          </div>
          <p className="mt-4 text-[13px] text-[var(--label-2)]">
            Already onboarded?{' '}
            <Link href="/console" className="font-semibold text-[var(--accent)] underline-offset-4 hover:underline">
              Open the operator console
            </Link>
          </p>
        </div>

        {/* Queue mockup */}
        <div className="lg:pl-6">
          <QueueMock />
        </div>
      </div>
    </section>
  );
}

export default ShopkeeperSection;
