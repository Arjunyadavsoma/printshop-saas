'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, MapPin, ScanLine, ReceiptText, User, Printer, Search } from 'lucide-react';

/**
 * ConsumerDesktopHeader — the unified horizontal top navigation for every
 * consumer-facing page on desktop (≥ lg).
 *
 * Replaces the former 88px left rail with a consistent horizontal bar:
 *   logo left · five app tabs centre · account actions right.
 *
 * This is the SINGLE desktop navigation pattern for the customer website.
 * No left sidebar, no bottom bar on desktop — only this header. Mobile
 * keeps the existing ConsumerTabBar bottom navigation.
 *
 * Branding: Printelyx blue (#1D4ED8) on white — the customer colour
 * system. Active tab uses the accent tint background + accent text;
 * inactive tabs use muted ink. A 3px accent underline marks the active
 * destination.
 *
 * Coexistence: page-specific sub-headers (SiteHeader, AppBar) sit BELOW
 * this header and carry shop identity / page context. They are not
 * sticky on desktop so they scroll away naturally, leaving the primary
 * nav pinned. This matches Shopify Polaris / Atlassian global-nav +
 * contextual-header patterns.
 */

const HEADER_HEIGHT = 64;

type TabKey = 'home' | 'shops' | 'scan' | 'orders' | 'account';

const TABS: Array<{ key: TabKey; label: string; href: string; icon: typeof Home }> = [
  { key: 'home', label: 'Home', href: '/', icon: Home },
  { key: 'shops', label: 'Shops', href: '/find-a-shop', icon: MapPin },
  { key: 'scan', label: 'Scan', href: '/scan', icon: ScanLine },
  { key: 'orders', label: 'Orders', href: '/orders', icon: ReceiptText },
  { key: 'account', label: 'Account', href: '/profile', icon: User },
];

function activeConsumerTab(pathname: string | null): TabKey {
  if (!pathname) return 'home';
  if (pathname === '/' || pathname.startsWith('/s/')) return 'home';
  if (pathname.startsWith('/o/') || pathname.startsWith('/track')) return 'orders';
  if (pathname.startsWith('/find-a-shop')) return 'shops';
  if (pathname.startsWith('/scan')) return 'scan';
  if (pathname.startsWith('/orders')) return 'orders';
  if (pathname.startsWith('/profile')) return 'account';
  return 'home';
}

export function ConsumerDesktopHeader() {
  const pathname = usePathname();
  const active = activeConsumerTab(pathname);

  return (
    <header
      className="sticky top-0 z-40 hidden bg-white/95 backdrop-blur-sm supports-[backdrop-filter]:bg-white/85 border-b border-[var(--hairline)] lg:block"
      style={{ height: HEADER_HEIGHT }}
      aria-label="Primary navigation"
    >
      <div className="mx-auto flex h-full w-full max-w-[1280px] items-center justify-between gap-6 px-6 xl:px-8">
        {/* Logo */}
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-md py-2"
          aria-label="Printelyx home"
        >
          <span
            className="flex size-8 items-center justify-center rounded-lg bg-[var(--accent)] font-display text-[17px] font-bold text-[var(--on-accent)]"
            aria-hidden="true"
          >
            P
          </span>
          <span className="font-display text-[19px] font-bold tracking-tight text-[var(--label)]">
            Printelyx
          </span>
        </Link>

        {/* App tabs — the five primary destinations */}
        <nav aria-label="App" className="flex items-center gap-0.5">
          {TABS.map((tab) => {
            const isActive = active === tab.key;
            const Icon = tab.icon;
            return (
              <Link
                key={tab.key}
                href={tab.href}
                aria-current={isActive ? 'page' : undefined}
                className={[
                  'relative inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3.5 text-[14px] font-medium transition-colors',
                  isActive
                    ? 'bg-[var(--accent-tint)] text-[var(--accent)]'
                    : 'text-[var(--label-2)] hover:bg-[var(--fill)] hover:text-[var(--label)]',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]',
                ].join(' ')}
              >
                <Icon
                  className="size-[18px]"
                  strokeWidth={isActive ? 2 : 1.75}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Account actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Link
            href="/auth/login"
            className="inline-flex min-h-[40px] items-center rounded-lg px-3 text-[14px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--label)]"
          >
            Log in
          </Link>
          <Link
            href="/find-a-shop"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-[14px] font-semibold text-[var(--on-accent)] shadow-[0_1px_2px_rgba(15,23,42,0.08)] transition-colors hover:bg-[var(--accent-press)]"
          >
            <Search className="size-4" strokeWidth={2} aria-hidden="true" />
            Find a shop
          </Link>
        </div>
      </div>
    </header>
  );
}

export default ConsumerDesktopHeader;
