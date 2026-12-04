'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApiClient } from '@/components/portal/use-api-client';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { CardSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn, timeAgo } from '@/lib/utils';
import {
  RefreshCw,
  AlertTriangle,
  Monitor,
  Printer,
  ListChecks,
  TerminalSquare,
  Bell,
  Wifi,
  WifiOff,
  Activity,
} from 'lucide-react';

/**
 * Shopkeeper diagnostics page (unified-platform M3, gap D-3).
 *
 * The aggregate "is anything wrong" view across the shop's fleet: device
 * presence, printer status with CUPS-style reasons, queue health
 * (operator-attention counts), command failures of the last 24 h, unread
 * notifications — plus the recent command history (what we asked the
 * machines to do and what actually happened, from the durable
 * DeviceCommand rows — never an optimistic success state).
 */

interface DeviceSummary {
  id: string;
  name: string;
  isOnline: boolean;
  isEnabled: boolean;
  connectedToControl: boolean;
  lastSeenAt: string | null;
  version: string | null;
}

interface PrinterSummary {
  id: string;
  systemName: string;
  displayName: string;
  status: string;
  statusDetail: string | null;
  stateReasons: string[];
  enabled: boolean;
  agentId: string | null;
  agentName: string | null;
  lastSeenAt: string | null;
  desiredVersion: number | null;
}

interface Diagnostics {
  devices: DeviceSummary[];
  printers: PrinterSummary[];
  queue: {
    byStatus: Record<string, number>;
    needsReview: number;
    uncertain: number;
    failed: number;
    inFlight: number;
    waiting: number;
  };
  commands: { failures24h: number; totalRecent: number };
  notifications: { unreadCount: number };
  generatedAt: string;
}

interface CommandRow {
  commandId: string;
  commandType: string;
  status: string;
  deviceId: string;
  deviceName: string;
  createdAt: string;
  executedAt: string | null;
}

const POLL_INTERVAL_MS = 20_000;

/** Command status → chip tone. Mirrors the durable vocabulary — no success
 *  state is shown before an actual acknowledgement. */
function commandStatusTone(status: string): string {
  switch (status) {
    case 'succeeded':
      return 'bg-[var(--shop-success)]/10 text-[var(--shop-success)]';
    case 'failed':
    case 'rejected':
      return 'bg-[var(--shop-danger)]/10 text-[var(--shop-danger)]';
    case 'expired':
    case 'outcome_unknown':
      return 'bg-[var(--shop-warning)]/10 text-[var(--shop-warning)]';
    case 'delivered':
    case 'accepted':
    case 'executing':
      return 'bg-[var(--shop-accent)]/10 text-[var(--shop-accent)]';
    default: // requested, cancelled
      return 'bg-muted text-muted-foreground';
  }
}

function printerStatusTone(status: string): string {
  switch (status) {
    case 'ONLINE':
      return 'text-[var(--shop-success)]';
    case 'PAUSED':
      return 'text-[var(--shop-warning)]';
    case 'ERROR':
      return 'text-[var(--shop-danger)]';
    default:
      return 'text-muted-foreground';
  }
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: typeof Monitor;
  label: string;
  value: string;
  hint?: string;
  tone?: 'ok' | 'warn' | 'danger';
}) {
  const valueTone =
    tone === 'danger' ? 'text-[var(--shop-danger)]' : tone === 'warn' ? 'text-[var(--shop-warning)]' : 'text-foreground';
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Icon className="size-4" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wide">{label}</span>
        </div>
        <p className={cn('mt-2 font-display text-2xl font-semibold tnum', valueTone)}>{value}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export default function ShopDiagnosticsPage() {
  const api = useApiClient();

  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [commands, setCommands] = useState<CommandRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Diagnostics · Printelyx';
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (!api.ready) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [d, c] = await Promise.all([
          api.request<{ data?: Diagnostics; error?: { message?: string } }>(
            'GET',
            '/api/v1/shops/me/diagnostics',
          ),
          api.request<{ data?: { commands?: CommandRow[] } }>(
            'GET',
            '/api/v1/shops/me/commands?limit=25',
          ),
        ]);
        if (d.status === 200 && d.data?.data) {
          setDiag(d.data.data);
          setCommands(c.status === 200 ? (c.data?.data?.commands ?? []) : []);
        } else if (d.status === 401) {
          setError('Session expired. Please log in again.');
        } else {
          setError(d.data?.error?.message ?? 'Could not load diagnostics.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Network error.');
      } finally {
        if (silent) setRefreshing(false);
        else setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void load(true);
      }
    };
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void load(true);
      }
    };
    const timer = setInterval(tick, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const printerWarnings = useMemo(
    () =>
      (diag?.printers ?? []).filter(
        (p) => p.status === 'ERROR' || p.status === 'PAUSED' || p.stateReasons.length > 0,
      ),
    [diag],
  );
  const onlineDevices = (diag?.devices ?? []).filter((d) => d.isOnline && d.isEnabled).length;
  const queueAttention = (diag?.queue.needsReview ?? 0) + (diag?.queue.uncertain ?? 0) + (diag?.queue.failed ?? 0);

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Diagnostics" description="Fleet health across devices, printers, queue and commands" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
        <CardSkeleton />
      </div>
    );
  }

  if (error && !diag) {
    return (
      <div className="space-y-6">
        <PageHeader title="Diagnostics" description="Fleet health across devices, printers, queue and commands" />
        <Card className="border-danger/30 bg-danger-soft">
          <CardContent className="flex flex-col gap-3 pt-6">
            <p className="flex items-center gap-2 text-base font-medium text-danger">
              <AlertTriangle className="size-4" aria-hidden="true" />
              Couldn&apos;t load diagnostics
            </p>
            <p className="text-sm text-danger">{error}</p>
            <Button
              onClick={() => void load()}
              variant="outline"
              size="sm"
              className="min-h-[44px] w-fit gap-1.5"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Diagnostics"
        description="Fleet health across devices, printers, queue and commands"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="min-h-[44px] gap-1.5"
            aria-label="Refresh diagnostics"
          >
            <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {/* Summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <SummaryCard
          icon={Monitor}
          label="Devices"
          value={`${onlineDevices}/${diag?.devices.length ?? 0} online`}
          hint={`${diag?.devices.filter((d) => !d.isEnabled).length ?? 0} disabled`}
          tone={onlineDevices === 0 ? 'danger' : onlineDevices < (diag?.devices.length ?? 0) ? 'warn' : 'ok'}
        />
        <SummaryCard
          icon={Printer}
          label="Printers"
          value={`${diag?.printers.length ?? 0} total`}
          hint={`${printerWarnings.length} with warnings`}
          tone={printerWarnings.length > 0 ? 'warn' : 'ok'}
        />
        <SummaryCard
          icon={ListChecks}
          label="Queue attention"
          value={String(queueAttention)}
          hint={`${diag?.queue.needsReview ?? 0} review · ${diag?.queue.uncertain ?? 0} uncertain · ${diag?.queue.failed ?? 0} failed`}
          tone={queueAttention > 0 ? 'warn' : 'ok'}
        />
        <SummaryCard
          icon={TerminalSquare}
          label="Command failures"
          value={String(diag?.commands.failures24h ?? 0)}
          hint="last 24 hours"
          tone={(diag?.commands.failures24h ?? 0) > 0 ? 'danger' : 'ok'}
        />
        <SummaryCard
          icon={Bell}
          label="Unread alerts"
          value={String(diag?.notifications.unreadCount ?? 0)}
          hint="notification stream"
          tone={(diag?.notifications.unreadCount ?? 0) > 0 ? 'warn' : 'ok'}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Devices */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Monitor className="size-4" aria-hidden="true" />
              Devices
            </CardTitle>
            <CardDescription>Presence uses the 45s reconnect-grace window</CardDescription>
          </CardHeader>
          <CardContent>
            {(diag?.devices.length ?? 0) === 0 ? (
              <EmptyState
                title="No devices linked"
                description="Pair a PrintEXE PC from the Devices page to start printing cloud orders."
              />
            ) : (
              <ul className="divide-y divide-border">
                {diag?.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    {d.connectedToControl ? (
                      <Wifi className="size-4 shrink-0 text-[var(--shop-success)]" aria-hidden="true" />
                    ) : (
                      <WifiOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{d.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {d.isEnabled ? (d.isOnline ? 'online' : 'offline') : 'disabled'}
                        {d.version ? ` · v${d.version}` : ''}
                        {d.lastSeenAt ? ` · seen ${timeAgo(d.lastSeenAt)}` : ' · never seen'}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Printers */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Printer className="size-4" aria-hidden="true" />
              Printers
            </CardTitle>
            <CardDescription>Status as last reported by the owning device</CardDescription>
          </CardHeader>
          <CardContent>
            {(diag?.printers.length ?? 0) === 0 ? (
              <EmptyState
                title="No printers discovered"
                description="Printers appear here after a linked device completes printer discovery."
              />
            ) : (
              <ul className="max-h-96 divide-y divide-border overflow-y-auto" role="list">
                {diag?.printers.map((p) => (
                  <li key={p.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                    <span className={cn('mt-1 text-xs font-semibold uppercase', printerStatusTone(p.status))}>
                      {p.status}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {p.displayName}
                        {!p.enabled && <span className="ml-2 text-xs text-muted-foreground">(disabled)</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {p.agentName ? `on ${p.agentName}` : 'unassigned'}
                        {p.lastSeenAt ? ` · seen ${timeAgo(p.lastSeenAt)}` : ''}
                      </p>
                      {p.stateReasons.length > 0 && (
                        <p className="mt-0.5 text-xs text-[var(--shop-warning)]">{p.stateReasons.join(', ')}</p>
                      )}
                      {p.statusDetail && <p className="mt-0.5 text-xs text-muted-foreground">{p.statusDetail}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Command history */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="size-4" aria-hidden="true" />
            Recent commands
          </CardTitle>
          <CardDescription>
            Durable DeviceCommand rows — status reflects actual acknowledgement, never optimistic delivery
          </CardDescription>
        </CardHeader>
        <CardContent>
          {commands.length === 0 ? (
            <EmptyState
              title="No commands issued yet"
              description="Remote actions sent to your devices from the Devices or Printers pages appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="pb-2 pr-4 font-semibold">Command</th>
                    <th scope="col" className="pb-2 pr-4 font-semibold">Device</th>
                    <th scope="col" className="pb-2 pr-4 font-semibold">Status</th>
                    <th scope="col" className="pb-2 pr-4 font-semibold">Issued</th>
                    <th scope="col" className="pb-2 font-semibold">Executed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {commands.map((c) => (
                    <tr key={c.commandId}>
                      <td className="py-2.5 pr-4 font-mono text-xs">{c.commandType}</td>
                      <td className="py-2.5 pr-4">{c.deviceName}</td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold',
                            commandStatusTone(c.status),
                          )}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-xs text-muted-foreground" title={new Date(c.createdAt).toLocaleString()}>
                        {timeAgo(c.createdAt)}
                      </td>
                      <td className="py-2.5 text-xs text-muted-foreground">
                        {c.executedAt ? timeAgo(c.executedAt) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
