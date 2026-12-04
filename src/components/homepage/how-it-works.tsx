import { MapPin, UploadCloud, BadgeIndianRupee } from 'lucide-react';

/**
 * HowItWorksSection — the three-step ordering explanation.
 *
 * Desktop: horizontal steps with a connecting hairline.
 * Mobile/tablet: vertical stacked cards.
 * Numbers + icon + one concise sentence — no paragraphs.
 */

const STEPS: { icon: typeof MapPin; title: string; body: string }[] = [
  {
    icon: MapPin,
    title: 'Choose a nearby shop',
    body: 'Browse print shops around you with live open status, distances and per-page rates.',
  },
  {
    icon: UploadCloud,
    title: 'Upload and preview',
    body: 'Add your documents, pick black-and-white, colour or mixed pages, and preview the selection.',
  },
  {
    icon: BadgeIndianRupee,
    title: 'Pay and collect',
    body: 'See the exact price, pay the shop directly by UPI, and collect with your pickup code.',
  },
];

export function HowItWorksSection() {
  return (
    <section aria-labelledby="how-heading" className="border-t border-[var(--hairline)] bg-white">
      <div className="mx-auto w-full max-w-[1120px] px-4 py-16 sm:py-20 lg:px-8">
        <div className="max-w-2xl">
          <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
            How it works
          </p>
          <h2
            id="how-heading"
            className="mt-2 font-display text-[28px] font-bold tracking-[-0.01em] text-[var(--label)] sm:text-[34px]"
          >
            Three steps from file to paper
          </h2>
        </div>

        <ol className="relative mt-10 grid gap-6 sm:mt-12 md:grid-cols-3 md:gap-8">
          {/* Connecting line (desktop only) — spans icon-centre to
              icon-centre: with three equal columns the first icon's centre
              sits at 1/6 and the last at 5/6 of the row width. */}
          <span
            aria-hidden="true"
            className="absolute top-[26px] hidden h-px bg-[var(--hairline)] md:block left-[16.666%] right-[16.666%]"
          />
          {STEPS.map(({ icon: Icon, title, body }, i) => (
            <li key={title} className="relative">
              <div className="flex items-start gap-4 md:flex-col md:gap-0">
                <div className="relative z-10 flex size-[52px] shrink-0 items-center justify-center rounded-2xl border border-[var(--accent-tint)] bg-[var(--accent-tint)]">
                  <Icon className="size-6 text-[var(--accent)]" strokeWidth={1.9} aria-hidden="true" />
                </div>
                <div className="md:mt-5">
                  <p className="flex items-baseline gap-2">
                    <span className="font-display text-[13px] font-bold text-[var(--accent)]">
                      {String(i + 1).padStart(2, '0')}
                    </span>
                    <span className="font-display text-[18px] font-bold text-[var(--label)]">{title}</span>
                  </p>
                  <p className="mt-1.5 max-w-sm text-[15px] leading-relaxed text-[var(--label-2)]">{body}</p>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export default HowItWorksSection;
