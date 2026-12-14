'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';

/**
 * /onboarding — 3-page intro carousel (blueprint Phase 4 / Part D §1).
 *
 * AuthShell-styled carousel: illustration → headline → body → dots +
 * Back (pages 2-3) + circular Next / final Get Started + Skip.
 *
 * No API. Both Get Started and Skip mark the localStorage key the
 * /welcome router reads (printelyx_onboarded=1). Get Started continues to
 * /auth/login; Skip replaces to / (guest-first: the account is never a
 * gate). Slide animation respects prefers-reduced-motion.
 */

const ONBOARDED_KEY = 'printelyx_onboarded';

const PAGES = [
  {
    key: 'nearby',
    headline: 'Find print shops nearby',
    body: 'Share your location once, or search by area — every shop on Printelyx shows live prices, opening hours and distance before you upload anything.',
  },
  {
    key: 'upload',
    headline: 'Upload. Customize. Print.',
    body: 'Pick files from your phone, set paper, colour, copies and page ranges per file, and see the exact price before you pay. No surprises at the counter.',
  },
  {
    key: 'collect',
    headline: 'Quality prints, fair prices, easy collection',
    body: 'Pay by UPI or at the counter, then walk in with your short token — your documents are printed and waiting. Track every step live on your phone.',
  },
] as const;

function Illustration({ index }: { index: number }) {
  const common = 'mx-auto flex size-28 items-center justify-center rounded-[28px] bg-[var(--accent-tint)] text-[var(--accent)]';
  // Simple, honest glyph illustrations (no fake screenshots, no demo data).
  if (index === 0) {
    return (
      <div className={common} aria-hidden="true">
        <svg viewBox="0 0 48 48" fill="none" className="size-16">
          <path d="M24 20a8 8 0 1 0 0 16 8 8 0 0 0 0-16z" stroke="currentColor" strokeWidth="2.5" />
          <path d="M24 12v3M24 33v3M13 24h3M32 24h3M16.5 16.5l2 2M29.5 29.5l2 2M31.5 16.5l-2 2M18.5 29.5l-2 2" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className={common} aria-hidden="true">
        <svg viewBox="0 0 48 48" fill="none" className="size-16">
          <rect x="12" y="6" width="24" height="14" rx="3" stroke="currentColor" strokeWidth="2.5" />
          <path d="M12 13h24M18 10v6M24 10v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M14 32h20v8a2 2 0 0 1-2 2H16a2 2 0 0 1-2-2v-8z" stroke="currentColor" strokeWidth="2.5" />
          <path d="M20 28l4 4 4-4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    );
  }
  return (
    <div className={common} aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="none" className="size-16">
        <rect x="10" y="8" width="28" height="32" rx="4" stroke="currentColor" strokeWidth="2.5" />
        <path d="M17 17h14M17 23h14M17 29h8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="33" cy="33" r="6" fill="white" stroke="currentColor" strokeWidth="2.5" />
        <path d="M31 33l1.6 1.6L35 31.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const [page, setPage] = useState(0);
  const reduced = useReducedMotion();
  const finishedRef = useRef(false);

  const markOnboarded = useCallback(() => {
    try { localStorage.setItem(ONBOARDED_KEY, '1'); } catch { /* storage unavailable — carousel simply repeats next time; no data loss */ }
  }, []);

  const getStarted = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    markOnboarded();
    router.push('/auth/login');
  }, [markOnboarded, router]);

  const skip = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    markOnboarded();
    router.replace('/');
  }, [markOnboarded, router]);

  const isLast = page === PAGES.length - 1;
  const current = PAGES[page];

  return (
    <main className="min-h-dvh bg-white">
      <div className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col px-6 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-[max(env(safe-area-inset-top),1.5rem)]">
        {/* Skip — quiet top-right action */}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={skip}
            className="rounded-full px-3 py-1.5 text-[14px] font-semibold text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            Skip
          </button>
        </div>

        {/* Slide */}
        <div className="flex flex-1 flex-col items-center justify-center gap-8 py-8">
          <motion.div
            key={current.key}
            initial={reduced ? false : { opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="flex w-full flex-col items-center gap-6 text-center"
          >
            <Illustration index={page} />
            <div className="space-y-2">
              <h1 className="font-[family-name:var(--font-display)] text-[26px] font-extrabold leading-snug tracking-tight text-[var(--label)]">
                {current.headline}
              </h1>
              <p className="mx-auto max-w-[36ch] text-[15px] leading-relaxed text-[var(--label-2)]">
                {current.body}
              </p>
            </div>
          </motion.div>
        </div>

        {/* Controls: dots + back/next */}
        <div className="flex items-center justify-between gap-4">
          {/* Back (pages 2-3) */}
          {page > 0 ? (
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              aria-label="Previous page"
              className="flex size-11 items-center justify-center rounded-full border border-[var(--hairline)] text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              <svg viewBox="0 0 24 24" fill="none" className="size-5" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : (
            <span aria-hidden="true" className="size-11" />
          )}

          {/* Dots */}
          <ol className="flex items-center gap-2" aria-label={`Page ${page + 1} of ${PAGES.length}`}>
            {PAGES.map((p, i) => (
              <li key={p.key}>
                <span
                  aria-hidden="true"
                  className={`block size-2 rounded-full transition-colors ${
                    i === page ? 'bg-[var(--accent)]' : 'bg-[var(--fill)]'
                  }`}
                />
              </li>
            ))}
          </ol>

          {/* Next / Get Started — circular accent button */}
          <button
            type="button"
            onClick={isLast ? getStarted : () => setPage((p) => Math.min(PAGES.length - 1, p + 1))}
            className="flex size-14 items-center justify-center rounded-full bg-[var(--accent)] text-white shadow-[0_8px_24px_-8px_rgb(22_101_224_/_0.5)] transition-all hover:bg-[var(--accent-hover)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            aria-label={isLast ? 'Get started' : 'Next page'}
          >
            {isLast ? (
              <svg viewBox="0 0 24 24" fill="none" className="size-6" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="none" className="size-6" aria-hidden="true">
                <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>

        {/* Final page: the Get Started label under the check button */}
        {isLast && (
          <p className="mt-4 text-center text-[14px] font-medium text-[var(--label-2)]">
            Ready when you are — sign in for order history, or keep ordering as a guest anytime.
          </p>
        )}
      </div>
    </main>
  );
}
