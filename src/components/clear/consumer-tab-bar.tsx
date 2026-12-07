'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, MapPin, Printer, ScanLine, ReceiptText, User } from 'lucide-react';

/**
 * ConsumerTabBar — persistent navigation for every consumer screen.
 *
 * Two faces, one component:
 *
 *  - Mobile/tablet (< lg): the flat bottom bar from the Dec 2026 reference
 *    mockups — white bar, hairline top border, equal-width columns, active
 *    tab in the app blue (icon + label), inactive in ink. Rendered on every
 *    consumer page that asks for it.
 *
 *  - Desktop (≥ lg, consumer app screens): a slim vertical rail pinned to
 *    the left edge — the desktop face of the same five tabs. EVERY consumer
 *    app screen renders it (app screens via AppScreen; home, /s/*, /profile
 *    via their shells — see consumer-page.tsx / page.tsx), so navigation is
 *    identical across the whole app on desktop. Screens that keep their own
 *    top header on desktop (home's MarketingHeader, the SiteHeader inside
 *    ConsumerPage) coexist with the rail: the rail owns the five app tabs,
 *    the header keeps its marketing/help links. Shells offset their content
 *    with `lg:pl-[88px]` so nothing hides behind the rail. Marketing/info
 *    pages (InfoShell: /about, /help, /pricing, …) never render the rail.
 *
 * Five tabs per the reference mockups (Orders / Track / Scan / Shops screens):
 *
 *   Home · Shops · Scan · Orders · Account
 */

const TAB_BAR_HEIGHT = 64;
const RAIL_WIDTH = 88;

type TabKey = 'home' | 'shops' | 'scan' | 'orders' | 'account';

const TABS: Array<{ key: TabKey; label: string; href: string; icon: typeof Home }> = [
  { key: 'home', label: 'Home', href: '/', icon: Home },
  { key: 'shops', label: 'Shops', href: '/find-a-shop', icon: MapPin },
  { key: 'scan', label: 'Scan', href: '/scan', icon: ScanLine },
  { key: 'orders', label: 'Orders', href: '/orders', icon: ReceiptText },
  { key: 'account', label: 'Account', href: '/profile', icon: User },
];

export function activeConsumerTab(pathname: string | null): TabKey {
  if (!pathname) return 'home';
  if (pathname === '/' || pathname.startsWith('/s/')) return 'home';
  if (pathname.startsWith('/o/') || pathname.startsWith('/track')) return 'orders';
  if (pathname.startsWith('/find-a-shop')) return 'shops';
  if (pathname.startsWith('/scan')) return 'scan';
  if (pathname.startsWith('/orders')) return 'orders';
  if (pathname.startsWith('/profile')) return 'account';
  return 'home';
}

/** Bottom offset (px) pages must add for sticky bars so they clear the tab bar. */
export const CONSUMER_TAB_BAR_OFFSET = TAB_BAR_HEIGHT;

export function ConsumerTabBar({ desktopVisible = false }: { desktopVisible?: boolean }) {
  const pathname = usePathname();
  const active = activeConsumerTab(pathname);
  return (
    <>
      {/* ── Mobile / tablet: flat bottom bar (1-to-1 with the mockups) ── */}
      <nav
        className={[
          'fixed inset-x-0 bottom-0 z-40 frosted-bar border-t border-[var(--hairline)] safe-bottom',
          'lg:hidden',
        ].join(' ')}
        style={{ height: TAB_BAR_HEIGHT }}
        aria-label="Consumer navigation"
      >
        <ul className="mx-auto flex h-full max-w-[640px] items-stretch justify-around px-2">
          {TABS.map((tab) => {
            const isActive = active === tab.key;
            const Icon = tab.icon;
            return (
              <li key={tab.key} className="flex flex-1 items-stretch">
                <Link
                  href={tab.href}
                  className="flex w-full flex-col items-center justify-center gap-0.5"
                  aria-current={isActive ? 'page' : undefined}
                >
                  <Icon
                    className={isActive ? 'size-[22px] text-[var(--accent)]' : 'size-[22px] text-[var(--label-2)]'}
                    strokeWidth={isActive ? 2 : 1.75}
                    aria-hidden="true"
                  />
                  <span
                    className={`text-[10px] ${isActive ? 'font-semibold text-[var(--accent)]' : 'font-medium text-[var(--label-2)]'}`}
                  >
                    {tab.label}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* ── Desktop: slim left rail — the same five tabs, vertical ── */}
      {desktopVisible && (
        <nav
          className="fixed inset-y-0 left-0 z-40 hidden w-[88px] flex-col border-r border-[var(--hairline)] bg-[var(--surface)] lg:flex"
          style={{ width: RAIL_WIDTH }}
          aria-label="Consumer navigation"
        >
          {/* Brand — a print-shop mark linking home */}
          <div className="flex h-[72px] shrink-0 items-center justify-center border-b border-[var(--hairline)]">
            <Link
              href="/"
              aria-label="Printelyx home"
              className="flex size-10 items-center justify-center rounded-[14px] bg-[var(--accent)] text-white shadow-[0_4px_12px_-4px_rgb(22_101_224_/_0.45)] transition-transform hover:scale-[1.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              <Printer className="size-5" strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>

          <ul className="flex flex-1 flex-col gap-1 px-2.5 py-3">
            {TABS.map((tab) => {
              const isActive = active === tab.key;
              const Icon = tab.icon;
              return (
                <li key={tab.key} className="flex">
                  <Link
                    href={tab.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={[
                      'relative flex w-full flex-col items-center gap-1 rounded-[14px] px-1 py-2.5',
                      'transition-colors duration-150',
                      isActive ? '' : 'hover:bg-[var(--fill)]',
                      'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]',
                    ].join(' ')}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute -left-2.5 top-1/2 h-7 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--accent)]"
                      />
                    )}
                    <span
                      className={[
                        'flex size-11 items-center justify-center rounded-[14px] transition-colors duration-150',
                        isActive
                          ? 'bg-[var(--accent-tint)] text-[var(--accent)]'
                          : 'text-[var(--label-2)]',
                      ].join(' ')}
                    >
                      <Icon
                        className="size-[22px]"
                        strokeWidth={isActive ? 2 : 1.75}
                        aria-hidden="true"
                      />
                    </span>
                    <span
                      className={[
                        'text-[10px] leading-none',
                        isActive
                          ? 'font-semibold text-[var(--accent)]'
                          : 'font-medium text-[var(--label-2)]',
                      ].join(' ')}
                    >
                      {tab.label}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </>
  );
}

export default ConsumerTabBar;
