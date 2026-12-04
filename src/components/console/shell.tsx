'use client';

/**
 * PRINTELYX operator console — application shell.
 *
 * Desktop: fixed 232px sidebar (collapsible to 56px icon rail) + topbar
 * with global search, sync status and notifications.
 * Mobile (<lg): topbar + bottom tab bar (Overview / Orders / Queue /
 * Printers / More) — a mobile-specific strategy, never a squeezed sidebar.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Activity, BarChart3, Bell, ChevronDown, CircleUser, ClipboardList, IndianRupee,
  LayoutDashboard, ListOrdered, Menu, MonitorSmartphone, Printer, RefreshCw,
  Search, Settings2, Users, WifiOff, X,
} from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useConsole } from './data';
import type { ViewId } from './types';
import { relativeTime } from './kit';

type NavItem = {
  id: ViewId;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: 'orders' | 'queue' | 'unread';
  dangerBadge?: boolean;
};

const NAV: { group: string | null; items: NavItem[] }[] = [
  {
    group: 'Operations',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'orders', label: 'Orders', icon: ClipboardList, badge: 'orders' },
      { id: 'queue', label: 'Print Queue', icon: ListOrdered, badge: 'queue' },
    ],
  },
  {
    group: 'Shop floor',
    items: [
      { id: 'printers', label: 'Printers', icon: Printer },
      { id: 'devices', label: 'Devices', icon: MonitorSmartphone },
    ],
  },
  {
    group: 'Business',
    items: [
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'pricing', label: 'Pricing', icon: IndianRupee },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    group: 'System',
    items: [
      { id: 'notifications', label: 'Notifications', icon: Bell, badge: 'unread' },
      { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
    ],
  },
  {
    group: null,
    items: [
      { id: 'settings', label: 'Shop Settings', icon: Settings2 },
      { id: 'account', label: 'Account', icon: CircleUser },
    ],
  },
];

const VIEW_TITLES: Record<ViewId, string> = {
  overview: 'Overview',
  orders: 'Orders',
  queue: 'Print Queue',
  printers: 'Printers',
  devices: 'Devices',
  customers: 'Customers',
  pricing: 'Pricing',
  reports: 'Reports',
  notifications: 'Notifications',
  diagnostics: 'Diagnostics',
  settings: 'Shop Settings',
  account: 'Account',
};

function BrandMark() {
  return (
    <span
      className="flex size-7 flex-none items-center justify-center rounded-[7px] text-[12px] font-extrabold"
      style={{ background: 'var(--px-primary)', color: 'var(--px-primary-ink)', fontFamily: 'var(--font-display)' }}
      aria-hidden="true"
    >
      PX
    </span>
  );
}

function NavButtons({
  collapsed, onNavigate,
}: { collapsed: boolean; onNavigate?: () => void }) {
  const { view, setView, bootstrap } = useConsole();
  const badges = {
    orders: bootstrap?.summary.pending.orders ?? 0,
    queue: (bootstrap?.summary.jobs.pending ?? 0) + (bootstrap?.summary.jobs.active ?? 0),
    unread: bootstrap?.summary.unreadNotifications ?? 0,
  };

  return (
    <nav aria-label="Console navigation" className="flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
      {NAV.map((section, i) => (
        <div key={i} className="flex flex-col gap-0.5">
          {section.group && !collapsed && (
            <p className="px-2.5 pb-1 pt-1 text-[10px] font-bold uppercase tracking-[0.07em] text-[var(--px-ink-4)]">
              {section.group}
            </p>
          )}
          {section.group && collapsed && <div className="mx-2 my-1 h-px bg-[var(--px-border)]" />}
          {section.items.map((item) => {
            const active = view === item.id;
            const count = item.badge ? badges[item.badge] : 0;
            const button = (
              <button
                key={item.id}
                type="button"
                onClick={() => { setView(item.id); onNavigate?.(); }}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group flex h-8 w-full items-center gap-2.5 rounded-[var(--px-radius-sm)] px-2.5 text-[13px] font-bold transition-colors',
                  active
                    ? 'bg-[var(--px-primary-soft)] text-[var(--px-primary)]'
                    : 'text-[var(--px-ink-2)] hover:bg-[var(--px-neutral-soft)] hover:text-[var(--px-ink)]',
                  collapsed && 'justify-center px-0',
                )}
              >
                <item.icon className="size-4 flex-none" aria-hidden="true" />
                {!collapsed && <span className="flex-1 truncate text-left">{item.label}</span>}
                {!collapsed && count > 0 && (
                  <span
                    className={cn(
                      'px-num min-w-[20px] rounded-full px-1.5 text-center text-[11px] font-bold leading-[18px]',
                      item.badge === 'unread'
                        ? 'bg-[var(--px-primary)] text-[var(--px-primary-ink)]'
                        : item.badge === 'queue'
                          ? 'bg-[var(--px-danger-soft)] text-[var(--px-danger-ink)]'
                          : 'bg-[var(--px-neutral-soft)] text-[var(--px-ink-2)]',
                    )}
                  >
                    {count > 99 ? '99+' : count}
                  </span>
                )}
                {collapsed && count > 0 && (
                  <span className="absolute right-4 size-1.5 rounded-full bg-[var(--px-danger-ink)]" aria-hidden="true" />
                )}
              </button>
            );
            return collapsed ? (
              <Tooltip key={item.id}>
                <TooltipTrigger asChild>{button}</TooltipTrigger>
                <TooltipContent side="right" sideOffset={6}>{item.label}</TooltipContent>
              </Tooltip>
            ) : (
              button
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function SyncStatus() {
  const { lastSyncedAt, refreshBootstrap, bootstrapLoading } = useConsole();
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  return (
    <button
      type="button"
      onClick={() => void refreshBootstrap()}
      className="flex h-8 items-center gap-2 rounded-[var(--px-radius-sm)] border border-[var(--px-border)] bg-[var(--px-surface)] px-2.5 text-[12px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)]"
      aria-label={`Synced ${lastSyncedAt ? relativeTime(lastSyncedAt.toISOString()) : 'never'}. Click to refresh.`}
    >
      <RefreshCw className={cn('size-3.5 text-[var(--px-ink-3)]', bootstrapLoading && 'animate-spin')} aria-hidden="true" />
      <span className="hidden sm:inline">
        {lastSyncedAt ? `Synced ${relativeTime(lastSyncedAt.toISOString())}` : 'Sync…'}
      </span>
    </button>
  );
}

function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { view, setView, setOrdersSearchSeed, bootstrap, online } = useConsole();
  const owner = bootstrap?.owner;
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" focuses global search (when not already typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <header
      className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-[var(--px-border)] bg-[var(--px-surface)]/95 px-3 backdrop-blur lg:px-5"
    >
      <button
        type="button"
        onClick={onOpenMobileNav}
        className="flex size-9 items-center justify-center rounded-[var(--px-radius-sm)] text-[var(--px-ink-2)] hover:bg-[var(--px-neutral-soft)] lg:hidden"
        aria-label="Open navigation"
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>

      {/* Mobile view title */}
      <span className="flex items-center gap-2 font-extrabold tracking-tight lg:hidden" style={{ fontFamily: 'var(--font-display)' }}>
        <BrandMark />
        <span className="hidden xs:inline">{VIEW_TITLES[view]}</span>
      </span>

      {/* Global search — jumps to Orders with the query */}
      <form
        className="relative ml-auto hidden w-full max-w-xs md:block lg:ml-0"
        onSubmit={(e) => {
          e.preventDefault();
          const q = new FormData(e.currentTarget).get('q');
          setOrdersSearchSeed(typeof q === 'string' ? q : '');
          setView('orders');
        }}
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--px-ink-4)]" aria-hidden="true" />
        <input
          ref={searchRef}
          name="q"
          type="search"
          placeholder="Search orders…"
          aria-label="Search orders"
          className="h-8 w-full rounded-[var(--px-radius-sm)] border border-[var(--px-border)] bg-[var(--px-surface-2)] pl-8 pr-10 text-[13px] text-[var(--px-ink)] placeholder:text-[var(--px-ink-4)] focus:border-[var(--px-primary)] focus:bg-[var(--px-surface)] focus:outline-none focus:ring-[3px] focus:ring-[rgb(48_86_211_/_0.18)]"
        />
        <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-[var(--px-border)] bg-[var(--px-surface)] px-1.5 text-[10px] font-bold text-[var(--px-ink-4)] lg:block">
          /
        </kbd>
      </form>

      <div className="ml-auto flex items-center gap-2">
        {!online && (
          <span className="flex h-8 items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-2.5 text-[12px] font-bold"
            style={{ background: 'var(--px-warning-soft)', borderColor: 'var(--px-warning-border)', color: 'var(--px-warning-ink)' }}
          >
            <WifiOff className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Offline</span>
          </span>
        )}
        <SyncStatus />
        <button
          type="button"
          onClick={() => setView('notifications')}
          className="relative flex size-8 items-center justify-center rounded-[var(--px-radius-sm)] border border-[var(--px-border)] bg-[var(--px-surface)] text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)]"
          aria-label={`Notifications${(bootstrap?.summary.unreadNotifications ?? 0) > 0 ? ` — ${bootstrap?.summary.unreadNotifications} unread` : ''}`}
        >
          <Bell className="size-4" aria-hidden="true" />
          {(bootstrap?.summary.unreadNotifications ?? 0) > 0 && (
            <span className="px-num absolute -right-1.5 -top-1.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white"
              style={{ background: 'var(--px-primary)' }}
            >
              {bootstrap!.summary.unreadNotifications > 9 ? '9+' : bootstrap!.summary.unreadNotifications}
            </span>
          )}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex h-8 items-center gap-2 rounded-[var(--px-radius-sm)] border border-[var(--px-border)] bg-[var(--px-surface)] pl-1.5 pr-2 text-left hover:bg-[var(--px-surface-2)]"
              aria-label="Account menu"
            >
              <span
                className="flex size-[22px] items-center justify-center rounded-full text-[10px] font-bold"
                style={{ background: 'var(--px-primary-soft)', color: 'var(--px-primary)' }}
                aria-hidden="true"
              >
                {(owner?.name ?? 'A').split(' ').map((w) => w[0]).slice(0, 2).join('')}
              </span>
              <span className="hidden max-w-[120px] truncate text-[12px] font-bold text-[var(--px-ink-2)] lg:block">
                {owner?.name ?? 'Owner'}
              </span>
              <ChevronDown className="size-3.5 text-[var(--px-ink-4)]" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="text-[12px]">
              <p className="font-bold">{owner?.name ?? 'Owner'}</p>
              <p className="truncate font-normal text-[var(--px-ink-3)]">{owner?.email}</p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setView('account')} className="text-[13px]">
              <CircleUser className="size-4" /> Account
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setView('settings')} className="text-[13px]">
              <Settings2 className="size-4" /> Shop Settings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

function MobileTabBar({ onOpenMore }: { onOpenMore: () => void }) {
  const { view, setView, bootstrap } = useConsole();
  const ordersCount = bootstrap?.summary.pending.orders ?? 0;
  const queueCount = (bootstrap?.summary.jobs.pending ?? 0) + (bootstrap?.summary.jobs.active ?? 0);

  const tabs: { id: ViewId | 'more'; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders', icon: ClipboardList, count: ordersCount },
    { id: 'queue', label: 'Queue', icon: ListOrdered, count: queueCount },
    { id: 'printers', label: 'Printers', icon: Printer },
    { id: 'more', label: 'More', icon: Menu },
  ];

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-[var(--px-border)] bg-[var(--px-surface)] lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {tabs.map((tab) => {
        const active = view === tab.id;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => (tab.id === 'more' ? onOpenMore() : setView(tab.id as ViewId))}
            aria-current={active ? 'page' : undefined}
            className="relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5"
          >
            <span className="relative">
              <Icon className={cn('size-[18px]', active ? 'text-[var(--px-primary)]' : 'text-[var(--px-ink-3)]')} aria-hidden="true" />
              {tab.count != null && tab.count > 0 && (
                <span className="px-num absolute -right-2 -top-1.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full px-0.5 text-[9px] font-bold text-white" style={{ background: 'var(--px-danger-ink)' }}>
                  {tab.count > 9 ? '9+' : tab.count}
                </span>
              )}
            </span>
            <span className={cn('text-[10px] font-bold', active ? 'text-[var(--px-primary)]' : 'text-[var(--px-ink-3)]')}>
              {tab.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { bootstrap, view, setView } = useConsole();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem('px-sidebar-collapsed') === '1');
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      localStorage.setItem('px-sidebar-collapsed', c ? '0' : '1');
      return !c;
    });
  };

  const sidebarWidth = collapsed ? 56 : 232;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="px-root flex min-h-screen">
        {/* ── Desktop sidebar ── */}
        <aside
          className="fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-[var(--px-border)] bg-[var(--px-surface)] transition-[width] lg:flex"
          style={{ width: sidebarWidth }}
        >
          <div className={cn('flex h-14 flex-none items-center gap-2.5 border-b border-[var(--px-border)] px-3', collapsed && 'justify-center px-0')}>
            <BrandMark />
            {!collapsed && (
              <div className="min-w-0 flex-1 leading-none">
                <p className="truncate text-[14px] font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
                  PRINTELYX
                </p>
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--px-ink-4)]">
                  Operator Console
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={toggleCollapsed}
              className={cn(
                'flex size-7 flex-none items-center justify-center rounded text-[13px] font-bold text-[var(--px-ink-4)] hover:bg-[var(--px-neutral-soft)] hover:text-[var(--px-ink-2)]',
                collapsed && 'absolute right-2 top-3.5',
              )}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? '»' : '«'}
            </button>
          </div>

          <NavButtons collapsed={collapsed} />

          <div className="flex-none border-t border-[var(--px-border)] p-2">
            {!collapsed && bootstrap && (
              <div className="mb-2 flex items-center justify-between rounded-[var(--px-radius-sm)] bg-[var(--px-surface-2)] px-2.5 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-bold leading-4">{bootstrap.shop.name}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--px-ink-4)]">
                    {bootstrap.shop.acceptingOrders ? 'Accepting orders' : 'Paused'}
                  </p>
                </div>
                <span
                  className="flex size-2 flex-none rounded-full"
                  style={{ background: bootstrap.shop.acceptingOrders ? '#12b76a' : '#98a2b3' }}
                  aria-hidden="true"
                />
              </div>
            )}
          </div>
        </aside>

        {/* ── Main column ── */}
        <div
          className="px-main-col flex min-w-0 flex-1 flex-col lg:pl-[var(--sb)]"
          style={{ ['--sb' as string]: `${sidebarWidth}px` }}
        >
          <Topbar onOpenMobileNav={() => setMobileNavOpen(true)} />

          <main id="main" className="mx-auto w-full max-w-[1240px] flex-1 px-4 pb-24 pt-5 lg:px-6 lg:pb-8" aria-label={VIEW_TITLES[view]}>
            {children}
          </main>

          {/* Status bar footer — sticks to viewport bottom on short pages,
              pushed down naturally on long pages. */}
          <footer className="mt-auto border-t border-[var(--px-border)] bg-[var(--px-surface)] px-4 py-2.5 lg:px-6">
            <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[var(--px-ink-4)]">
              <span>
                {bootstrap?.shop.name ?? 'PRINTELYX'} · Operator Console
              </span>
              <span className="flex items-center gap-3">
                <span>Preview environment</span>
                <span className="px-num">v1.0</span>
              </span>
            </div>
          </footer>
        </div>

        {/* ── Mobile: full nav sheet ── */}
        <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
          <SheetContent side="left" className="w-[264px] gap-0 border-r border-[var(--px-border)] bg-[var(--px-surface)] p-0">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <div className="flex h-14 items-center gap-2.5 border-b border-[var(--px-border)] px-4">
              <BrandMark />
              <div className="leading-none">
                <p className="text-[14px] font-extrabold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>PRINTELYX</p>
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-[var(--px-ink-4)]">Operator Console</p>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="ml-auto flex size-8 items-center justify-center rounded text-[var(--px-ink-3)] hover:bg-[var(--px-neutral-soft)]"
                aria-label="Close navigation"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <NavButtons collapsed={false} onNavigate={() => setMobileNavOpen(false)} />
          </SheetContent>
        </Sheet>

        {/* ── Mobile: "More" bottom sheet ── */}
        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          <SheetContent
            side="bottom"
            className="mx-auto max-w-lg rounded-t-2xl border-t border-[var(--px-border)] bg-[var(--px-surface)] p-0"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            <SheetTitle className="border-b border-[var(--px-border)] px-4 py-3 text-[13px] font-bold">More</SheetTitle>
            <div className="grid grid-cols-2 gap-1 p-2">
              {NAV.flatMap((s) => s.items)
                .filter((i) => !['overview', 'orders', 'queue', 'printers'].includes(i.id))
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => { setView(item.id); setMoreOpen(false); }}
                    className="flex items-center gap-2.5 rounded-[var(--px-radius-sm)] px-3 py-3 text-left text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-neutral-soft)]"
                  >
                    <item.icon className="size-4 text-[var(--px-ink-3)]" aria-hidden="true" />
                    {item.label}
                  </button>
                ))}
            </div>
          </SheetContent>
        </Sheet>

        <MobileTabBar onOpenMore={() => setMoreOpen(true)} />
      </div>
    </TooltipProvider>
  );
}
