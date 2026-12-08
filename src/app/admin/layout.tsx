'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  BarChart3,
  Activity,
  ClipboardList,
  Store,
  ShieldCheck,
  LogOut,
  Users,
  MonitorSmartphone,
  History,
  Inbox,
  Settings,
  Layers,
  TicketPercent,
  CreditCard,
  TrendingUp,
} from 'lucide-react';
import { AppShell, type AppShellProps } from '@/components/layout/app-shell';
import type { NavGroup } from '@/components/layout/app-sidebar';
import { useApiClient } from '@/components/portal/use-api-client';

/**
 * Admin navigation groups.
 *
 * Phase D: extended with the foundation sections from the admin UX spec
 * (docs/ecosystem/05-ADMIN-UX-SPEC.md §1) — Users & Roles, the Devices &
 * Printers fleet view, a full Audit Logs page, and Platform Settings.
 * Phase E: added the Commercial group — Plans (the subscription catalogue
 * editor). Phase F: added Promotions (coupons, automatic campaigns, shop
 * contracts) next to Plans. Phase G: added Subscribers (the billing
 * lifecycle surface with prepaid payment confirmation). Phase J: added
 * Subscription Analytics (the methodology-annotated commercial metrics
 * surface — MRR/churn/trial conversion/coupons). Invoices join in a later
 * polish pass (PDF rendering deferred).
 *
 * Declared at module scope so the array identity is stable across renders
 * (eslint react-hooks/static-components).
 */
const ADMIN_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Platform',
    items: [
      { href: '/admin', label: 'Overview', icon: LayoutDashboard },
      { href: '/admin/shops', label: 'Shops', icon: Store },
      { href: '/admin/users', label: 'Users & Roles', icon: Users },
      { href: '/admin/fleet', label: 'Devices & Printers', icon: MonitorSmartphone },
      { href: '/admin/orders', label: 'Orders', icon: ClipboardList },
    ],
  },
  {
    label: 'Commercial',
    items: [
      { href: '/admin/plans', label: 'Plans', icon: Layers },
      { href: '/admin/promotions', label: 'Promotions', icon: TicketPercent },
      { href: '/admin/subscriptions', label: 'Subscribers', icon: CreditCard },
      { href: '/admin/analytics/subscriptions', label: 'Subscription Analytics', icon: TrendingUp },
    ],
  },
  {
    label: 'Operations',
    items: [
      { href: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
      { href: '/admin/monitoring', label: 'Monitoring', icon: Activity },
      { href: '/admin/support', label: 'Support Tickets', icon: Inbox },
      { href: '/admin/audit', label: 'Audit Logs', icon: History },
      { href: '/admin/settings', label: 'Settings', icon: Settings },
    ],
  },
];

type SessionState =
  | { status: 'checking' }
  | { status: 'authenticated'; email: string }
  | { status: 'unauthenticated' };

/**
 * Shared layout for every /admin/* page.
 *
 * AUTHENTICATION (2FA flow): the admin console is gated by the
 * DB-backed, HTTP-only session cookie issued ONLY after password +
 * Microsoft Authenticator verification (see /api/v1/admin-auth/*). On
 * mount this layout pings GET /api/v1/admin-auth/session — a
 * server-verified check (signature + revocation + user state) — instead
 * of trusting a localStorage role flag. The Edge middleware additionally
 * redirects unauthenticated /admin/* page requests before any HTML is
 * served. Console data APIs enforce the same session server-side via the
 * withAuth / withAdminGate cookie fallback.
 *
 * - Wraps every admin page in the Square UI `AppShell` (sidebar + topbar +
 *   footer) using admin-specific navigation.
 * - On mobile the sidebar collapses into a Sheet drawer handled by AppShell.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const api = useApiClient();
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<SessionState>({ status: 'checking' });

  // The login flow's own screens render bare (no chrome, no gate).
  const isAuthScreen = pathname === '/admin/login' || pathname.startsWith('/admin/login/');

  // Session gate — server-verified. Re-runs on path change so a session
  // revoked mid-visit (password rotation elsewhere, logout in another tab)
  // ejects the console on the next navigation.
  useEffect(() => {
    if (isAuthScreen) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/v1/admin-auth/session', { cache: 'no-store' });
        if (cancelled) return;
        if (res.ok) {
          const json = (await res.json()) as { data?: { email?: string } };
          setSession({ status: 'authenticated', email: json.data?.email ?? '' });
        } else {
          setSession({ status: 'unauthenticated' });
          router.replace('/admin/login');
        }
      } catch {
        if (!cancelled) {
          setSession({ status: 'unauthenticated' });
          router.replace('/admin/login');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthScreen, pathname, router]);

  async function handleLogout() {
    // Revoke the DB-backed session server-side, then clear any stale
    // client auth state and return to the admin login.
    try {
      await fetch('/api/v1/admin-auth/logout', { method: 'POST', keepalive: true });
    } catch {
      // Network failure — the cookie remains but the redirect lands on
      // the login screen; the session row expires server-side regardless.
    }
    api.clearAuth();
    router.replace('/admin/login');
  }

  // Auth screens render bare — no sidebar, no top bar.
  if (isAuthScreen) {
    return <div className="min-h-screen bg-page">{children}</div>;
  }

  // While the session is being verified, show a quiet placeholder instead
  // of flashing the chrome before the gate settles.
  if (session.status !== 'authenticated') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-page text-muted-foreground">
        <div className="flex items-center gap-2 text-sm">
          <ShieldCheck className="h-4 w-4 animate-pulse" aria-hidden="true" />
          {session.status === 'checking' ? 'Verifying admin session…' : 'Redirecting to login…'}
        </div>
      </div>
    );
  }

  const shellProps: AppShellProps = {
    navGroups: ADMIN_NAV_GROUPS,
    brandName: 'Printelyx',
    brandSubtitle: 'Admin Console',
    brandHref: '/admin',
    roleBadge: 'admin',
    showThemeToggle: true,
    onLogout: handleLogout,
    footerHref: '/',
    footerLabel: 'View storefront',
    // Admin token scope (globals.css) — remaps the shared Square-UI
    // utilities (bg-brand / text-brand / ring) from the consumer sky
    // accent to the admin steel + violet identity.
    className: 'admin-surface',
    children,
  };

  return <AppShell {...shellProps} />;
}
