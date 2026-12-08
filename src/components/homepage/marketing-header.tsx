'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Menu, X, Search, Store, ChevronRight } from 'lucide-react';
import { MorphIcon } from '@/components/interactions/morph-icon';

/**
 * MarketingHeader — the homepage's primary navigation.
 *
 * Desktop: logo left · marketing links centre · customer login +
 * shopkeeper login + compact primary "Find a print shop" CTA right.
 * Mobile: logo + compact primary CTA + menu button opening an accessible
 * slide-down panel (real <nav> landmark, focus is moved into the panel,
 * Escape closes it, focus returns to the toggle).
 *
 * Sticky with a hairline border once scrolled (no shadow/blur theatrics —
 * the Clear system encodes separation with hairlines). All destinations
 * are real routes verified in the repo:
 *   /how-it-works  /shop/register  #why-printelyx  /help
 *   /auth/login    /shop/login     /find-a-shop
 */

const NAV_LINKS: { href: string; label: string }[] = [
  { href: '/how-it-works', label: 'How it works' },
  { href: '#for-shops', label: 'For print shops' },
  { href: '#why-printelyx', label: 'Why Printelyx' },
  { href: '/help', label: 'Help' },
];

export function MarketingHeader() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const panelId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Hairline border appears once the page is scrolled (cheap, passive).
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Escape closes the mobile panel and returns focus to the toggle.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Move focus into the panel when it opens (keyboard + SR users).
  useEffect(() => {
    if (open) {
      panelRef.current?.querySelector<HTMLAnchorElement>('a')?.focus();
    }
  }, [open]);

  return (
    <header
      className={[
        'sticky top-0 z-40 bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85',
        scrolled ? 'border-b border-[var(--hairline)]' : 'border-b border-transparent',
        'transition-colors',
      ].join(' ')}
    >
      <div className="mx-auto flex h-16 w-full max-w-[1120px] items-center justify-between gap-3 px-4 lg:px-8">
        {/* Logo — the visible text ("P Printelyx") IS the accessible name,
            so no aria-label is needed (an aria-label that differs from the
            visible text trips axe's label-content-name-mismatch rule). */}
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-md py-2"
        >
          <span
            className="flex size-8 items-center justify-center rounded-lg bg-[var(--accent)] font-display text-[17px] font-bold text-[var(--on-accent)]"
          >
            P
          </span>
          <span className="font-display text-[19px] font-bold tracking-tight text-[var(--label)]">
            Printelyx
          </span>
        </Link>

        {/* Desktop marketing nav */}
        <nav aria-label="Main" className="hidden lg:block">
          <ul className="flex items-center gap-1">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="inline-flex min-h-[44px] items-center rounded-md px-3 text-[15px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--label)]"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Desktop account actions */}
        <div className="hidden items-center gap-1.5 lg:flex">
          <Link
            href="/auth/login"
            className="inline-flex min-h-[40px] items-center rounded-md px-3 text-[15px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--label)]"
          >
            Log in
          </Link>
          <Link
            href="/shop/login"
            className="inline-flex min-h-[40px] items-center rounded-md px-3 text-[15px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--label)]"
          >
            Shopkeeper login
          </Link>
          <Link
            href="/find-a-shop"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[15px] font-semibold text-[var(--on-accent)] shadow-[0_1px_2px_rgba(15,23,42,0.08)] transition-colors hover:bg-[var(--accent-press)]"
          >
            <Search className="size-4" strokeWidth={2} aria-hidden="true" />
            Find a print shop
          </Link>
        </div>

        {/* Mobile: compact primary action + menu toggle */}
        <div className="flex items-center gap-1.5 lg:hidden">
          <Link
            href="/find-a-shop"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 text-[14px] font-semibold text-[var(--on-accent)]"
          >
            <Search className="size-4" strokeWidth={2} aria-hidden="true" />
            Find a shop
          </Link>
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex size-11 items-center justify-center rounded-md text-[var(--label)] transition-[color,background-color,transform] duration-[240ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:bg-[var(--fill)] active:scale-[0.96]"
          >
            <MorphIcon
              state={open ? 'b' : 'a'}
              iconA={<Menu className="size-5" strokeWidth={2} />}
              iconB={<X className="size-5" strokeWidth={2} />}
            />
            <span className="sr-only">{open ? 'Close menu' : 'Open menu'}</span>
          </button>
        </div>
      </div>

      {/* Mobile slide-down panel. The `hidden` swap (display:none →
          block) restarts the entrance animation on open; closing stays
          instant, matching the existing behaviour. */}
      <div
        id={panelId}
        ref={panelRef}
        hidden={!open}
        className="border-t border-[var(--hairline)] bg-white lg:hidden animate-in slide-in-from-top-2 duration-200 ease-out motion-reduce:animate-none"
      >
        <nav aria-label="Mobile" className="mx-auto w-full max-w-[1120px] px-4 py-3 lg:px-8">
          <ul className="flex flex-col divide-y divide-[var(--hairline)]">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-[48px] items-center justify-between rounded-md py-2 text-[16px] font-medium text-[var(--label)]"
                >
                  {link.label}
                  <ChevronRight className="size-4 text-[var(--label-3)]" strokeWidth={2} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>

          <div className="mt-3 flex flex-col gap-2 border-t border-[var(--hairline)] pt-3 pb-1">
            <Link
              href="/auth/login"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-full border border-[var(--hairline)] bg-white px-4 text-[16px] font-semibold text-[var(--label)]"
            >
              Log in
            </Link>
            <Link
              href="/shop/login"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-[var(--accent-tint)] bg-[var(--accent-tint)] px-4 text-[16px] font-semibold text-[var(--accent)]"
            >
              <Store className="size-4" strokeWidth={2} aria-hidden="true" />
              Shopkeeper login
            </Link>
          </div>
        </nav>
      </div>
    </header>
  );
}

export default MarketingHeader;
