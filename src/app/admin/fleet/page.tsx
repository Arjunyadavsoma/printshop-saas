'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  RefreshCw,
  AlertCircle,
  MonitorSmartphone,
  Printer as PrinterIcon,
  Wifi,
  WifiOff,
  Clock,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  unwrap,
  type AdminFleetResponse,
  type AdminFleetAgent,
  type AdminFleetPrinter,
  type FleetPresenceTier,
} from '@/components/portal/admin-types';
import { StatusIndicator } from '@/components/shared/status-indicator';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { CardSkeleton, TableSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

function formatDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('en-IN', {
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return s;
  }
}

/**
 * Presence badge — labels are deliberately honest: "dead" means NO HEARTBEAT
 * within the staleness window (or ever), which the server can prove. The UI
 * never claims "the PC is off" (05-ADMIN-UX-SPEC §4: "never 'PC is off'").
 * Tiers + thresholds are the Phase B.1 canon (src/lib/sync/presence.ts):
 * fresh ≤ 90s, stale ≤ 5 min, dead beyond.
 */
function PresenceBadge({ tier }: { tier: FleetPresenceTier }) {
  if (tier === 'fresh') {
    return <StatusIndicator variant="success" label="Online (fresh heartbeat)" />;
  }
  if (tier === 'stale') {
    return <StatusIndicator variant="warning" label="Stale (last heartbeat 90s–5m ago)" />;
  }
  return <StatusIndicator variant="neutral" label="Offline (no recent heartbeat)" />;
}

/** Config-ack state from Phase C.2 — "pending" means the device has NOT yet
 * confirmed applying the latest pushed settings; that is a fact about the
 * revision numbers, not a guess about the hardware. */
function ConfigStateBadge({ state }: { state: AdminFleetPrinter['configState'] }) {
  if (state === 'pending') {
    return <StatusIndicator variant="warning" label="Config pending on device" />;
  }
  if (state === 'synced') {
    return <StatusIndicator variant="success" label="Config acknowledged" />;
  }
  return <StatusIndicator variant="neutral" label="No config pushed" />;
}

/** Client-reported Phase B.1 diagnostics — rendered verbatim (unknown
 * vocabulary passes through; null = the client never reported). */
function DiagnosticChip({ label, value }: { label: string; value: string | null }) {
  if (!value) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <Badge variant="outline" className="font-mono text-xs text-muted-foreground" title={`${label}: ${value}`}>
      {label}: {value}
    </Badge>
  );
}

/**
 * /admin/fleet — cross-shop Devices & Printers (Phase D.3, read-only).
 *
 * Devices: every PrintAgent across every shop with the server-derived
 * presence tier, client-reported connection/update diagnostics, and the
 * last heartbeat time. Printers: every Printer with enablement, last-known
 * status, and the desired-vs-acked config revision state.
 *
 * Presence honesty rules (spec §4): all presence is read-side derived from
 * lastSeenAt; nothing here claims a device is powered off — only that it
 * has/hasn't heartbeated. Actions (enable/disable, revoke, send command)
 * arrive in later phases behind `fleet` write permissions + confirmations.
 */
export default function AdminFleetPage() {
  const api = useApiClient();
  const [fleet, setFleet] = useState<AdminFleetResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.request<unknown>('GET', '/api/v1/admin/fleet');
      setFleet(unwrap<AdminFleetResponse>(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load fleet');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  const s = fleet?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Devices & Printers"
        description="Cross-shop fleet view — presence is derived server-side from heartbeats (fresh ≤ 90s, stale ≤ 5 min, offline beyond)."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={load}
            disabled={loading}
            className="min-h-[44px] gap-2"
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {error && (
        <Card className="border-danger-border bg-danger-soft">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load fleet</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Fleet summary tiles — counts only, no fabricated health */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {loading || !s ? (
          Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <SummaryTile
              icon={<Wifi className="size-4" aria-hidden="true" />}
              label="Agents online (fresh)"
              value={`${s.agentsFresh} / ${s.agentsTotal}`}
              hint={`${s.agentsStale} stale · ${s.agentsDead} offline`}
              accent="bg-success-soft text-success"
            />
            <SummaryTile
              icon={<Clock className="size-4" aria-hidden="true" />}
              label="Agents stale"
              value={String(s.agentsStale)}
              hint="Heartbeat 90s–5m ago — visible, not dispatch-eligible"
              accent="bg-warning-soft text-warning-foreground"
            />
            <SummaryTile
              icon={<WifiOff className="size-4" aria-hidden="true" />}
              label="Agents offline"
              value={String(s.agentsDead)}
              hint="No heartbeat within 5 min (or ever)"
              accent="bg-muted text-muted-foreground"
            />
            <SummaryTile
              icon={<PrinterIcon className="size-4" aria-hidden="true" />}
              label="Printers"
              value={`${s.printersEnabled} enabled / ${s.printersTotal}`}
              hint="Across all shops"
              accent="bg-brand-soft text-brand"
            />
          </>
        )}
      </div>

      {/* ── Devices (PrintAgents) ── */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <MonitorSmartphone className="size-4 text-muted-foreground" aria-hidden="true" />
            Devices
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Every print agent (PC companion + mobile executor) across all shops. Presence is
            server-derived from <code className="font-mono text-xs">lastSeenAt</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={6} cols={7} />
            </div>
          ) : !fleet || fleet.agents.length === 0 ? (
            <EmptyState
              icon={<MonitorSmartphone className="size-6" aria-hidden="true" />}
              title="No devices registered"
              description="Devices appear here when shopkeepers pair the PrintEXE companion or mobile app."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Device</TableHead>
                    <TableHead className="hidden md:table-cell">Shop</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead className="hidden lg:table-cell">Platform / version</TableHead>
                    <TableHead>Presence</TableHead>
                    <TableHead className="hidden xl:table-cell">Diagnostics</TableHead>
                    <TableHead className="hidden sm:table-cell">Last seen</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fleet.agents.map((a: AdminFleetAgent) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <span className="block max-w-48 truncate text-sm font-medium text-foreground" title={a.name}>
                          {a.name}
                        </span>
                        {!a.isEnabled && (
                          <Badge variant="outline" className="mt-1 border-danger-border bg-danger-soft text-xs text-danger">
                            disabled
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {a.shopId ? (
                          <Link
                            href={`/admin/shops/${a.shopId}`}
                            className="text-sm text-brand hover:underline"
                          >
                            {a.shopName ?? 'Unknown shop'}
                          </Link>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {a.kind}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                        {a.platform ? <span className="font-mono">{a.platform}</span> : '—'}
                        {a.version ? <span className="ml-1 font-mono">v{a.version}</span> : null}
                      </TableCell>
                      <TableCell>
                        <PresenceBadge tier={a.presenceTier} />
                      </TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <span className="inline-flex flex-wrap gap-1.5">
                          <DiagnosticChip label="conn" value={a.connectionState} />
                          <DiagnosticChip label="sync" value={a.updateState} />
                        </span>
                      </TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground sm:table-cell">
                        {formatDateTime(a.lastSeenAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Printers ── */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <PrinterIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            Printers
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Logical printers across all shops, with the desired-vs-acknowledged config revision
            (Phase C.2). “Pending” = the device hasn&rsquo;t confirmed applying the latest pushed
            settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={6} cols={6} />
            </div>
          ) : !fleet || fleet.printers.length === 0 ? (
            <EmptyState
              icon={<PrinterIcon className="size-6" aria-hidden="true" />}
              title="No printers discovered"
              description="Printers appear here when a shopkeeper's device reports them (via discovery or manual setup)."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Printer</TableHead>
                    <TableHead className="hidden md:table-cell">Shop</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Config</TableHead>
                    <TableHead className="hidden lg:table-cell">Revisions</TableHead>
                    <TableHead className="hidden sm:table-cell">Last seen</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {fleet.printers.map((p: AdminFleetPrinter) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <span className="block max-w-48 truncate text-sm font-medium text-foreground" title={p.name}>
                          {p.name}
                        </span>
                        <span className="block max-w-48 truncate font-mono text-xs text-muted-foreground" title={p.systemName}>
                          {p.systemName}
                        </span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {p.shopId ? (
                          <Link
                            href={`/admin/shops/${p.shopId}`}
                            className="text-sm text-brand hover:underline"
                          >
                            {p.shopName ?? 'Unknown shop'}
                          </Link>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {p.enabled ? (
                          <Badge variant="outline" className="font-mono text-xs">
                            {p.status}
                          </Badge>
                        ) : (
                          <span className="inline-flex flex-col gap-1">
                            <Badge variant="outline" className="font-mono text-xs text-muted-foreground">
                              {p.status}
                            </Badge>
                            <Badge variant="outline" className="border-danger-border bg-danger-soft text-xs text-danger">
                              disabled
                            </Badge>
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <ConfigStateBadge state={p.configState} />
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs tabular-nums text-muted-foreground lg:table-cell">
                        desired {p.desiredConfigRev ?? '—'} · acked {p.configAckRev ?? '—'}
                      </TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground sm:table-cell">
                        {formatDateTime(p.lastSeenAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SummaryTile({
  icon,
  label,
  value,
  hint,
  accent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
  accent: string;
}) {
  return (
    <Card className="bg-surface">
      <CardContent className="flex items-start gap-3 p-5">
        <div className={`flex size-9 shrink-0 items-center justify-center rounded-md ${accent}`} aria-hidden="true">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 truncate text-2xl font-semibold tabular-nums text-foreground">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        </div>
      </CardContent>
    </Card>
  );
}
