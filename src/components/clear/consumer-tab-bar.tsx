'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, MapPin, ScanLine, ReceiptText, User } from 'lucide-react';

/**
 * ConsumerTabBar — persistent bottom navigation for every consumer screen
 * (mobile only by default; app screens pass desktopVisible so the bar stays
 * the primary nav on desktop too, matching the Dec 2026 app-screen redesign
 * where /orders, /track, /scan and /find-a-shop have no site header).
 *
 * Five tabs per the reference mockups (Orders / Track / Scan / Shops screens):
 *
 *   Home · Shops · Scan · Orders · Account
 *
 * Flat design per the mockups: white bar, hairline top border, equal-width
 * columns, active tab in the app blue (icon + label), inactive in ink.
 */

const TAB_BAR_HEIGHT = 64;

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
    <nav
      className={[
        'fixed inset-x-0 bottom-0 z-40 frosted-bar border-t border-[var(--hairline)] safe-bottom',
        desktopVisible ? '' : 'lg:hidden',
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
  );
}

export default ConsumerTabBar;
