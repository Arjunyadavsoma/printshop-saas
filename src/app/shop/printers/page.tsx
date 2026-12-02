'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApiClient } from '@/components/portal/use-api-client';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { CardSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { cn, timeAgo } from '@/lib/utils';
import { Printer as PrinterIcon, Monitor, Wifi, WifiOff, RefreshCw, Send, Settings2, FileCheck2, AlertTriangle, Clock } from 'lucide-react';

/**
 * Shop printer inventory — unified-device-control Phase 11 (program brief
 * §8.4/§10/§14). Renders the authoritative tree:
 *
 *   Shop → Windows PC (device, with live presence) → printers
 *
 * Data source: GET /api/v1/shops/me/printers (owner/staff, tenant-scoped).
 * Remote actions flow through the durable command channel
 * (POST /shops/me/devices/:id/commands) and the desired-state channel
 * (PATCH /shops/me/printers/:id) — never socket-only.
 *
 * UI rules honored (program brief §14.1): last-seen + freshness labels
 * everywhere; a printer is never shown as live when its owning PC is
 * offline (§8.4); actions disabled with a REASON; confirmation for test
 * print; no success toast before confirmed execution (command result is
 * shown as issued/pending, not completed).
 */

interface OwningDevice {
  id: string;
  name: string;
  kind: string;
  isOnline: boolean;
  lastSeenAt: string | null;
  appVersion: string | null;
}

interface PrinterDto {
  id: string;
  systemName: string;
  displayName: string;
  owningDevice: OwningDevice | null;
  capabilities: { supportsColor: boolean; supportsDuplex: boolean; paperSizes: string[]; speedPpm: number };
  status: { state: string; detail: string | null; reasons: string[]; lastSeenAt: string | null };
  reportedDefaults: { colorMode: string | null; duplex: string | null; paperSize: string | null };
  configuration: { desired: Record<string, unknown> | null; desiredVersion: number; appliedVersion: number; appliedAt: string | null };
  enabled: boolean;
  printerUuid: string | null;
  createdAt: string;
}

export default function ShopPrintersPage() {
  const api = useApiClient();
  const [printers, setPrinters] = useState<PrinterDto[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [testTarget, setTestTarget] = useState<PrinterDto | null>(null);
  const [testAuthorizedBy, setTestAuthorizedBy] = useState('');
  const [configTarget, setConfigTarget] = useState<PrinterDto | null>(null);
  const [configDraft, setConfigDraft] = useState<{ colorMode: string; duplex: string; paperSize: string }>({ colorMode: '', duplex: '', paperSize: '' });

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const r = await api.request<{ data?: { printers?: PrinterDto[] }; error?: { message?: string } }>(
        'GET', '/api/v1/shops/me/printers',
      );
      if (r.status === 200 && r.data?.data) {
        setPrinters(r.data.data.printers ?? []);
      } else if (r.status === 401) {
        setError('Session expired. Please log in again.');
      } else {
        throw new Error(r.data?.error?.message ?? r.error ?? 'Failed to load printers');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load printers');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  // Group printers by owning device — the §8.4 tree. Orphan printers (no
  // owning device — legacy rows) group under a "Ungrouped" bucket.
  const groups = useMemo(() => {
    const byDevice = new Map<string, { device: OwningDevice | null; printers: PrinterDto[] }>();
    for (const p of printers ?? []) {
      const key = p.owningDevice?.id ?? 'none';
      if (!byDevice.has(key)) byDevice.set(key, { device: p.owningDevice, printers: [] });
      byDevice.get(key)!.printers.push(p);
    }
    return [...byDevice.values()];
  }, [printers]);

  /** Issue a durable command to the printer's owning device. */
  const sendCommand = useCallback(async (printer: PrinterDto, commandType: string, payload: Record<string, unknown> = {}) => {
    if (!printer.owningDevice) return;
    const deviceId = printer.owningDevice.id;
    setBusy(`${deviceId}:${commandType}:${printer.id}`);
    try {
      const r = await api.request<{ data?: { commandId?: string }; error?: { message?: string } }>(
        'POST', `/api/v1/shops/me/devices/${deviceId}/commands`,
        { body: { commandType, payload: Object.keys(payload).length ? payload : undefined } },
      );
      if (r.status !== 200 || !r.data?.data) {
        throw new Error(r.data?.error?.message ?? r.error ?? 'Command failed');
      }
      toast.success(`Command sent — ${commandType.replace(/_/g, ' ')}`, {
        description: 'The device will confirm when it executes. Track it under Devices → Remote commands.',
      });
    } catch (e) {
      toast.error('Could not send command', { description: e instanceof Error ? e.message : 'Unknown error' });
    } finally {
      setBusy(null);
    }
  }, [api]);

  /** Refresh discovery on a device. */
  const refreshDiscovery = useCallback(async (deviceId: string) => {
    setBusy(`${deviceId}:refresh_printers`);
    try {
      const r = await api.request<{ error?: { message?: string } }>(
        'POST', `/api/v1/shops/me/devices/${deviceId}/commands`,
        { body: { commandType: 'refresh_printers' } },
      );
      if (r.status !== 200) throw new Error(r.data?.error?.message ?? r.error ?? 'Command failed');
      toast.success('Printer discovery refresh requested');
    } catch (e) {
      toast.error('Could not request discovery', { description: e instanceof Error ? e.message : 'Unknown error' });
    } finally {
      setBusy(null);
    }
  }, [api]);

  /** Save desired configuration (ADR-10 desired-state channel). */
  const saveConfig = useCallback(async () => {
    if (!configTarget) return;
    const desired: Record<string, unknown> = {};
    if (configDraft.colorMode) desired.colorMode = configDraft.colorMode;
    if (configDraft.duplex) desired.duplex = configDraft.duplex;
    if (configDraft.paperSize) desired.paperSize = configDraft.paperSize;
    if (Object.keys(desired).length === 0) { toast.error('Pick at least one setting'); return; }
    setBusy(`${configTarget.id}:config`);
    try {
      const r = await api.request<{ data?: { desiredVersion?: number }; error?: { message?: string } }>(
        'PATCH', `/api/v1/shops/me/printers/${configTarget.id}`,
        { body: { desiredConfig: desired } },
      );
      if (r.status !== 200 || !r.data?.data) {
        throw new Error(r.data?.error?.message ?? r.error ?? 'Update failed');
      }
      toast.success(`Configuration saved (v${r.data.data.desiredVersion})`, {
        description: 'Pending — the device confirms when it applies the change.',
      });
      setConfigTarget(null);
      void load(true);
    } catch (e) {
      toast.error('Could not save configuration', { description: e instanceof Error ? e.message : 'Unknown error' });
    } finally {
      setBusy(null);
    }
  }, [api, configDraft, configTarget, load]);

  const sendTestPrint = useCallback(async () => {
    if (!testTarget || !testTarget.owningDevice) return;
    if (!testAuthorizedBy.trim()) { toast.error('Enter your name for the confirmation record'); return; }
    await sendCommand(testTarget, 'test_print', { printerId: testTarget.id, authorizedBy: testAuthorizedBy.trim() });
    setTestTarget(null);
    setTestAuthorizedBy('');
  }, [sendCommand, testAuthorizedBy, testTarget]);

  const busyKey = (a: string, b: string, c?: string) => (busy === `${a}:${b}${c ? ':' + c : ''}`);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Printers"
        description="Every printer discovered by your linked Windows devices — grouped by the PC that owns it."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={refreshing}>
              <RefreshCw className={cn('h-4 w-4 mr-2', refreshing && 'animate-spin')} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="space-y-4">
          {[0, 1, 2].map((i) => <CardSkeleton key={i} />)}
        </div>
      ) : error ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" />}
          title="Could not load printers"
          description={error}
          action={<Button size="sm" onClick={() => void load()}>Try again</Button>}
        />
      ) : (printers ?? []).length === 0 ? (
        <EmptyState
          icon={<PrinterIcon className="h-8 w-8" />}
          title="No printers yet"
          description="Install PrintEXE on a Windows PC, link it from the Devices page, and its printers will appear here automatically."
          action={<Button size="sm" asChild><a href="/shop/devices">Go to Devices</a></Button>}
        />
      ) : (
        <div className="space-y-8">
          {groups.map(({ device, printers: devicePrinters }) => (
            <section key={device?.id ?? 'none'} aria-label={device ? `Printers on ${device.name}` : 'Ungrouped printers'}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  {device?.isOnline ? <Wifi className="h-4 w-4 text-emerald-600" /> : <WifiOff className="h-4 w-4 text-muted-foreground" />}
                  <h2 className="text-sm font-semibold flex items-center gap-2">
                    <Monitor className="h-4 w-4" aria-hidden />
                    {device ? device.name : 'Ungrouped (no device)'}
                  </h2>
                  <Badge variant={device?.isOnline ? 'default' : 'secondary'} className="text-[10px]">
                    {device?.isOnline ? 'Online' : 'Offline'}
                  </Badge>
                  {device?.lastSeenAt && (
                    <span className="text-xs text-muted-foreground flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden />
                      Last seen {timeAgo(device.lastSeenAt)}
                    </span>
                  )}
                </div>
                {device && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void refreshDiscovery(device.id)}
                    disabled={!device.isOnline || busyKey(device.id, 'refresh_printers')}
                    title={!device.isOnline ? 'Device is offline — discovery unavailable' : 'Ask this PC to re-scan its printers'}
                  >
                    <RefreshCw className={cn('h-4 w-4 mr-2', busyKey(device.id, 'refresh_printers') && 'animate-spin')} />
                    Refresh discovery
                  </Button>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {devicePrinters.map((p) => (
                  <PrinterCard
                    key={p.id}
                    printer={p}
                    deviceOnline={device?.isOnline ?? false}
                    busy={busy}
                    onCommand={sendCommand}
                    onTest={() => { setTestTarget(p); setTestAuthorizedBy(''); }}
                    onConfig={() => {
                      setConfigTarget(p);
                      setConfigDraft({
                        colorMode: (p.reportedDefaults.colorMode as string) ?? '',
                        duplex: (p.reportedDefaults.duplex as string) ?? '',
                        paperSize: (p.reportedDefaults.paperSize as string) ?? '',
                      });
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Test print confirmation (program brief §9.5: explicit confirmation + authorizedBy) */}
      <Dialog open={!!testTarget} onOpenChange={(o) => !o && setTestTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Print a test page?</DialogTitle>
            <DialogDescription>
              This prints one test page on <strong>{testTarget?.displayName ?? testTarget?.systemName}</strong>
              {testTarget?.owningDevice ? ` via ${testTarget.owningDevice.name}` : ''}. The confirmation is recorded in the audit trail.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="authorizedBy">Confirmed by</Label>
            <Input
              id="authorizedBy"
              value={testAuthorizedBy}
              onChange={(e) => setTestAuthorizedBy(e.target.value)}
              placeholder="Your name (recorded with the command)"
              maxLength={120}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTestTarget(null)}>Cancel</Button>
            <Button onClick={() => void sendTestPrint()} disabled={!!testTarget && busyKey(testTarget.owningDevice?.id ?? '', 'test_print', testTarget.id)}>
              <Send className="h-4 w-4 mr-2" /> Print test page
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Desired configuration editor (ADR-10) */}
      <Dialog open={!!configTarget} onOpenChange={(o) => !o && setConfigTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Printer configuration</DialogTitle>
            <DialogDescription>
              Desired settings for <strong>{configTarget?.displayName ?? configTarget?.systemName}</strong>. The device confirms when each change is applied.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Color mode</Label>
              <Select value={configDraft.colorMode || 'none'} onValueChange={(v) => setConfigDraft((d) => ({ ...d, colorMode: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="No preference" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No preference</SelectItem>
                  <SelectItem value="color">Color</SelectItem>
                  <SelectItem value="monochrome">Monochrome</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Duplex</Label>
              <Select value={configDraft.duplex || 'none'} onValueChange={(v) => setConfigDraft((d) => ({ ...d, duplex: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="No preference" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No preference</SelectItem>
                  <SelectItem value="one-sided">One-sided</SelectItem>
                  <SelectItem value="two-sided-long-edge">Two-sided (long edge)</SelectItem>
                  <SelectItem value="two-sided-short-edge">Two-sided (short edge)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Paper size</Label>
              <Select value={configDraft.paperSize || 'none'} onValueChange={(v) => setConfigDraft((d) => ({ ...d, paperSize: v === 'none' ? '' : v }))}>
                <SelectTrigger><SelectValue placeholder="No preference" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No preference</SelectItem>
                  {(configTarget?.capabilities.paperSizes ?? ['a4', 'letter']).map((s) => (
                    <SelectItem key={s} value={s}>{s.toUpperCase()}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {configTarget && configTarget.configuration.desiredVersion > configTarget.configuration.appliedVersion && (
              <p className="text-xs text-amber-600 flex items-center gap-1">
                <Clock className="h-3 w-3" aria-hidden />
                Configuration v{configTarget.configuration.desiredVersion} is pending — the device has applied v{configTarget.configuration.appliedVersion} so far.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfigTarget(null)}>Cancel</Button>
            <Button onClick={() => void saveConfig()} disabled={!!configTarget && busyKey(configTarget.id, 'config')}>
              <Settings2 className="h-4 w-4 mr-2" /> Save configuration
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PrinterCard({
  printer, deviceOnline, busy, onCommand, onTest, onConfig,
}: {
  printer: PrinterDto;
  deviceOnline: boolean;
  busy: string | null;
  onCommand: (p: PrinterDto, commandType: string, payload?: Record<string, unknown>) => Promise<void>;
  onTest: () => void;
  onConfig: () => void;
}) {
  const p = printer;
  const isLive = deviceOnline && p.status.state === 'ONLINE';
  const pendingConfig = p.configuration.desiredVersion > p.configuration.appliedVersion;
  const cmdBusy = (t: string) => busy === `${p.owningDevice?.id}:${t}:${p.id}`;
  const disabledReason = !p.owningDevice
    ? 'No owning device for this printer'
    : !deviceOnline
      ? 'Owning PC is offline — remote controls unavailable'
      : undefined;

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="truncate text-sm flex items-center gap-2">
              <PrinterIcon className="h-4 w-4 shrink-0" aria-hidden />
              {p.displayName || p.systemName}
            </CardTitle>
            <CardDescription className="truncate">{p.systemName}</CardDescription>
          </div>
          <StatusBadge state={p.status.state} reasons={p.status.reasons} live={isLive} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap gap-1">
          {p.capabilities.supportsColor && <Badge variant="outline" className="text-[10px]">Color</Badge>}
          {p.capabilities.supportsDuplex && <Badge variant="outline" className="text-[10px]">Duplex</Badge>}
          {p.capabilities.paperSizes.slice(0, 4).map((s) => (
            <Badge key={s} variant="outline" className="text-[10px] uppercase">{s}</Badge>
          ))}
          {!p.enabled && <Badge variant="destructive" className="text-[10px]">Disabled</Badge>}
        </div>
        {p.status.reasons.length > 0 && (
          <p className="text-amber-600 flex items-start gap-1">
            <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" aria-hidden />
            {p.status.reasons.join(', ')}
          </p>
        )}
        <div className="text-muted-foreground space-y-0.5">
          <div className="flex items-center justify-between">
            <span>Status reported</span>
            <span className="flex items-center gap-1">{p.status.lastSeenAt ? timeAgo(p.status.lastSeenAt) : 'never'}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Configuration</span>
            <span className="flex items-center gap-1">
              {pendingConfig ? (
                <><FileCheck2 className="h-3 w-3 text-amber-600" aria-hidden /> v{p.configuration.appliedVersion} → v{p.configuration.desiredVersion} pending</>
              ) : (
                <><FileCheck2 className="h-3 w-3 text-emerald-600" aria-hidden /> v{p.configuration.appliedVersion} applied</>
              )}
            </span>
          </div>
        </div>
        <Separator />
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline" size="sm" className="h-7 text-[11px]" disabled={!!disabledReason || cmdBusy('set_default_printer')}
            title={disabledReason ?? 'Set as the default Printelyx printer on this PC'}
            onClick={() => void onCommand(p, 'set_default_printer', { printerId: p.id })}
          >
            {cmdBusy('set_default_printer') ? 'Sending…' : 'Set default'}
          </Button>
          <Button
            variant="outline" size="sm" className="h-7 text-[11px]" disabled={!!disabledReason || cmdBusy('get_printer_status')}
            title={disabledReason ?? 'Ask this PC for a fresh status report'}
            onClick={() => void onCommand(p, 'get_printer_status', { printerId: p.id })}
          >
            {cmdBusy('get_printer_status') ? 'Asking…' : 'Refresh status'}
          </Button>
          <Button
            variant="outline" size="sm" className="h-7 text-[11px]"
            disabled={!!disabledReason || !p.owningDevice}
            title={disabledReason ?? 'Edit desired configuration (color/duplex/paper)'}
            onClick={onConfig}
          >
            <Settings2 className="h-3 w-3 mr-1" /> Configure
          </Button>
          <Button
            variant="outline" size="sm" className="h-7 text-[11px]" disabled={!!disabledReason || cmdBusy('test_print')}
            title={disabledReason ?? 'Print one test page (confirmation required)'}
            onClick={onTest}
          >
            {cmdBusy('test_print') ? 'Printing…' : 'Test print'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function StatusBadge({ state, reasons, live }: { state: string; reasons: string[]; live: boolean }) {
  if (!live) {
    return <Badge variant="secondary" className="text-[10px] shrink-0" title={reasons.join(', ') || 'Not currently reachable'}>{state}</Badge>;
  }
  const variant = state === 'ONLINE' ? 'default' : state === 'PAUSED' ? 'secondary' : state === 'ERROR' ? 'destructive' : 'secondary';
  return <Badge variant={variant} className="text-[10px] shrink-0" title={reasons.join(', ')}>{state}</Badge>;
}
