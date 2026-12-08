'use client';

/**
 * PRINTELYX Operator Console — the shopkeeper's single-page workspace.
 *
 * The console previously lived at `/`; it moved here so the public
 * marketing homepage could take `/`. Everything else is unchanged:
 * client-side view routing, all data through /api/console/* endpoints
 * backed by the real Prisma database.
 *
 * Phase 2: every console endpoint requires a server-verified session
 * (withConsoleAuth). The AuthProvider gates the whole console behind a
 * real sign-in (POST /api/v1/auth/login — the platform credential store);
 * unauthenticated visitors see only the login screen.
 */

import '../../components/console/console.css';
import { AuthProvider, useAuth } from '@/components/console/auth';
import { LoginView } from '@/components/console/login';
import { ConsoleProvider, useConsole } from '@/components/console/data';
import { Shell } from '@/components/console/shell';
import { OverviewView } from '@/components/console/views/overview';
import { OrdersView } from '@/components/console/views/orders';
import { QueueView } from '@/components/console/views/queue';
import { PrintersView } from '@/components/console/views/printers';
import { DevicesView } from '@/components/console/views/devices';
import { CustomersView } from '@/components/console/views/customers';
import { PricingView } from '@/components/console/views/pricing';
import { ReportsView } from '@/components/console/views/reports';
import { NotificationsView } from '@/components/console/views/notifications';
import { DiagnosticsView } from '@/components/console/views/diagnostics';
import { useEffect, useRef } from 'react';
import { SettingsView } from '@/components/console/views/settings';
import { AccountView } from '@/components/console/views/account';
import { VIEW_ORDER, type ViewId } from '@/components/console/types';
import { DirectionalSlide } from '@/components/interactions/directional-slide';

function CurrentView() {
  const { view } = useConsole();
  /* Motion pattern 09 — directional view entry. The direction comes from
     the canonical VIEW_ORDER (sidebar sequence): navigating down the list
     enters from the right, back up from the left. The outgoing view
     unmounts instantly (nothing ever blocks the switch); rapid switching
     restarts from the correct initial state. Reduced motion: fade only. */
  const lastViewRef = useRef<ViewId>(view);
  const viewDirection: 1 | -1 =
    VIEW_ORDER.indexOf(view) >= VIEW_ORDER.indexOf(lastViewRef.current) ? 1 : -1;
  useEffect(() => { lastViewRef.current = view; }, [view]);
  return (
    <DirectionalSlide key={view} direction={viewDirection}>
      {(() => {
        switch (view) {
          case 'overview': return <OverviewView />;
          case 'orders': return <OrdersView />;
          case 'queue': return <QueueView />;
          case 'printers': return <PrintersView />;
          case 'devices': return <DevicesView />;
          case 'customers': return <CustomersView />;
          case 'pricing': return <PricingView />;
          case 'reports': return <ReportsView />;
          case 'notifications': return <NotificationsView />;
          case 'diagnostics': return <DiagnosticsView />;
          case 'settings': return <SettingsView />;
          case 'account': return <AccountView />;
          default: return <OverviewView />;
        }
      })()}
    </DirectionalSlide>
  );
}

function GatedConsole() {
  const { status } = useAuth();
  if (status === 'loading') {
    return (
      <div
        data-auth
        data-tone="shop"
        className="flex min-h-dvh items-center justify-center bg-white"
        aria-label="Loading the PRINTELYX operator console"
      >
        <div
          className="flex items-center gap-2 text-sm text-slate-400"
          role="status"
          style={{ font: '500 14px var(--au-font, inherit)', color: 'var(--au-ink-3, #64748B)' }}
        >
          <span className="au-spinner dark" aria-hidden="true" />
          Loading console…
        </div>
      </div>
    );
  }
  if (status === 'unauthenticated') {
    return <LoginView />;
  }
  return (
    <ConsoleProvider>
      <Shell>
        <CurrentView />
      </Shell>
    </ConsoleProvider>
  );
}

export default function ConsolePage() {
  return (
    <AuthProvider>
      <GatedConsole />
    </AuthProvider>
  );
}
