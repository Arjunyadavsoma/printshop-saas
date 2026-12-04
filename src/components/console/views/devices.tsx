'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Devices view.
 *
 * Every Windows PC and mobile executor linked to the shop: live status,
 * workload, and management (rename, enable/disable, remote commands with
 * their real lifecycle). Device detail includes per-device command history.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Monitor, RefreshCw, Smartphone, Stethoscope, Activity as ActivityIcon, Pencil,
  RotateCw, Signal, PowerOff,
} from 'lucide-react';
import {
  Chip, ConfirmDialog, DetailDrawer, EmptyState, ErrorState, KeyValue, MetricCard,
  PageHeader, RelativeTime, SectionCard, TableSkeleton, dateTime, useApiAction,
} from '../kit';
import { CommandStatus, DeviceStatus, PrinterStatus } from '../status';
import { fetchJson, useConsoleFetch } from '../data';
import type { CommandDTO, DeviceDTO, PrinterDTO } from '../types';

export function DevicesView() {
  const { data, error, loading, refetch } = useConsoleFetch<{ devices: DeviceDTO[]; printers: PrinterDTO[] }>(
    '/api/console/devices',
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const devices = data?.devices ?? [];
  const online = devices.filter((d) => d.isOnline).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Devices"
        description="Windows PCs running PrintEXE and mobile executors linked to this shop"
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <MetricCard label="Linked devices" value={devices.length} icon={<Monitor className="size-4" />} />
        <MetricCard label="Online now" value={online} tone="success" icon={<ActivityIcon className="size-4" />} />
        <MetricCard label="Offline" value={devices.length - online} tone={devices.length - online > 0 ? 'warning' : 'default'} icon={<Monitor className="size-4" />} />
        <MetricCard
          label="Active jobs"
          value={devices.reduce((s, d) => s + d.activeJobs, 0)}
          icon={<ActivityIcon className="size-4" />}
        />
      </div>

      <SectionCard title="All devices" description="Tap a device to manage it">
        {loading && !data ? (
          <TableSkeleton rows={3} cols={5} />
        ) : error ? (
          <ErrorState message={error} onRetry={refetch} />
        ) : devices.length === 0 ? (
          <EmptyState
            icon={<Monitor className="size-5" />}
            title="No devices linked"
            description="Install the PrintEXE desktop app on a Windows PC and pair it with a registration code to get started."
          />
        ) : (
          <ul className="divide-y divide-[var(--px-border)]">
            {devices.map((d) => {
              const printers = (data?.printers ?? []).filter((p) => p.agentId === d.id);
              return (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(d.id)}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--px-surface-2)]"
                    aria-label={`Manage ${d.name}`}
                  >
                    <span
                      className="flex size-10 flex-none items-center justify-center rounded-[var(--px-radius)]"
                      style={
                        d.kind === 'MOBILE'
                          ? { background: 'var(--px-violet-soft)', color: 'var(--px-violet)' }
                          : { background: 'var(--px-primary-soft)', color: 'var(--px-primary)' }
                      }
                      aria-hidden="true"
                    >
                      {d.kind === 'MOBILE' ? <Smartphone className="size-5" /> : <Monitor className="size-5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[14px] font-bold">{d.name}</span>
                        {d.kind === 'MOBILE' && <Chip>Mobile</Chip>}
                      </span>
                      <span className="mt-0.5 block truncate text-[12px] text-[var(--px-ink-3)]">
                        {d.os ?? d.platform ?? 'Unknown platform'} · v{d.appVersion ?? '?'} · {d.printerCount} printer{d.printerCount === 1 ? '' : 's'}
                        {d.activeJobs > 0 ? ` · ${d.activeJobs} active job${d.activeJobs === 1 ? '' : 's'}` : ''}
                      </span>
                      {printers.length > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {printers.slice(0, 3).map((p) => (
                            <span key={p.id} className="inline-flex items-center gap-1 text-[11px] text-[var(--px-ink-3)]">
                              <PrinterStatus status={p.status} enabled={p.enabled} warning={!!p.statusDetail} />
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-col items-end gap-0.5">
                      <DeviceStatus isOnline={d.isOnline} isEnabled={d.isEnabled} />
                      <span className="text-[11px] text-[var(--px-ink-4)]">
                        <RelativeTime iso={d.lastSeenAt} />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <DeviceDetailDrawer
        deviceId={selectedId}
        devices={devices}
        printers={data?.printers ?? []}
        onOpenChange={(v) => { if (!v) setSelectedId(null); }}
        onChanged={() => void refetch()}
      />
    </div>
  );
}

function DeviceDetailDrawer({
  deviceId, devices, printers, onOpenChange, onChanged,
}: {
  deviceId: string | null;
  devices: DeviceDTO[];
  printers: PrinterDTO[];
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const device = devices.find((d) => d.id === deviceId) ?? null;
  const [commands, setCommands] = useState<CommandDTO[]>([]);
  const [commandsLoading, setCommandsLoading] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameInit, setRenameInit] = useState<string | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false);
  // Phase C: restart_application is HIGH-RISK — the button only fires after
  // this explicit confirmation dialog (the API requires payload.confirm=true
  // regardless, so a stray click can never restart the app).
  const [confirmRestart, setConfirmRestart] = useState(false);
  const { busy, run } = useApiAction();

  const loadCommands = useCallback(async () => {
    if (!deviceId) return;
    setCommandsLoading(true);
    try {
      const data = await fetchJson<{ commands: CommandDTO[] }>(`/api/console/commands?deviceId=${deviceId}&limit=15`);
      setCommands(data.commands);
    } catch {
      setCommands([]);
    } finally {
      setCommandsLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    if (deviceId) void loadCommands();
  }, [deviceId, loadCommands]);

  if (device && renameInit !== device.id) {
    setRenameInit(device.id);
    setRenameValue(device.name);
  }

  const patch = (body: Record<string, unknown>) =>
    run(async () => {
      const res = await authFetch(`/api/console/devices/${device!.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return res;
    }, {
      // A rename also enqueues a rename_device command (Phase C) — refresh
      // the history so the command's real lifecycle is visible immediately.
      onDone: () => {
        onChanged();
        void loadCommands();
      },
    });

  const sendCommand = (op: string, payload?: Record<string, unknown>) =>
    run(async () => {
      const res = await authFetch(`/api/console/devices/${device!.id}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload ? { op, payload } : { op }),
      });
      return res;
    }, { onDone: () => void loadCommands() });

  if (!device) {
    return <DetailDrawer open={false} onOpenChange={onOpenChange} title="">{null}</DetailDrawer>;
  }

  const devicePrinters = printers.filter((p) => p.agentId === device.id);
  const renameDirty = renameValue.trim() !== device.name && renameValue.trim().length >= 2;

  return (
    <>
      <DetailDrawer
        open={device != null}
        onOpenChange={onOpenChange}
        eyebrow={device.kind === 'MOBILE' ? 'Mobile executor' : 'Windows device'}
        title={device.name}
        wide
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <DeviceStatus isOnline={device.isOnline} isEnabled={device.isEnabled} />
            <span className="text-[12px] text-[var(--px-ink-3)]">
              Last seen <RelativeTime iso={device.lastSeenAt} />
            </span>
          </div>

          {!device.isOnline && device.isEnabled && (
            <p className="flex items-start gap-2 rounded-[var(--px-radius)] border px-3 py-2.5 text-[12px] leading-4"
              style={{ background: 'var(--px-warning-soft)', borderColor: 'var(--px-warning-border)', color: 'var(--px-warning-ink)' }}
              role="status">
              <ActivityIcon className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
              This device is offline. Commands you send are queued and will run when it reconnects.
            </p>
          )}

          <section aria-label="Device details">
            <h3 className="px-eyebrow mb-2">Details</h3>
            <div className="px-card px-4 py-1">
              <dl className="my-1">
                <KeyValue label="Platform">{device.os ?? device.platform ?? '—'}</KeyValue>
                <KeyValue label="App version">v{device.appVersion ?? '?'}</KeyValue>
                <KeyValue label="Machine ID">
                  <span className="font-mono text-[12px]">{device.machineId ?? '—'}</span>
                </KeyValue>
                <KeyValue label="Label">{device.agentName ?? '—'}</KeyValue>
                <KeyValue label="Capabilities">
                  <span className="flex flex-wrap justify-end gap-1">
                    {device.capabilities.length > 0
                      ? device.capabilities.map((c) => <Chip key={c}>{c}</Chip>)
                      : <span className="text-[var(--px-ink-4)]">None reported</span>}
                  </span>
                </KeyValue>
                <KeyValue label="Workload">
                  {device.activeJobs} active job{device.activeJobs === 1 ? '' : 's'} · {device.printerCount} printer{device.printerCount === 1 ? '' : 's'}
                </KeyValue>
              </dl>
            </div>
          </section>

          {/* Rename */}
          <section aria-label="Rename device">
            <h3 className="px-eyebrow mb-2">Name</h3>
            <div className="flex items-center gap-2">
              <input
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                aria-label="Device name"
                className="h-[var(--px-control-h)] flex-1 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-2.5 text-[13px] text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none focus:ring-[3px] focus:ring-[rgb(48_86_211_/_0.18)]"
              />
              <button
                type="button"
                disabled={!renameDirty || busy}
                onClick={() => void patch({ name: renameValue.trim() })}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] px-3 text-[13px] font-bold text-white disabled:opacity-40"
                style={{ background: 'var(--px-primary)' }}
              >
                <Pencil className="size-3.5" aria-hidden="true" /> Save
              </button>
            </div>
          </section>

          {/* Remote commands */}
          <section aria-label="Remote commands">
            <h3 className="px-eyebrow mb-2">Remote commands</h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void sendCommand('refresh_printers')}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)] disabled:opacity-40"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" /> Refresh printers
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void sendCommand('diagnostics')}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)] disabled:opacity-40"
              >
                <Stethoscope className="size-3.5" aria-hidden="true" /> Run diagnostics
              </button>
              {/* ── Phase C: device-side self-healing commands ── */}
              <button
                type="button"
                disabled={busy}
                onClick={() => void sendCommand('restart_sync')}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)] disabled:opacity-40"
              >
                <RotateCw className="size-3.5" aria-hidden="true" /> Restart sync
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void sendCommand('refresh_cloud_connection')}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)] disabled:opacity-40"
              >
                <Signal className="size-3.5" aria-hidden="true" /> Refresh connection
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRestart(true)}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-3 text-[13px] font-bold"
                style={{ borderColor: 'var(--px-danger-border)', color: 'var(--px-danger-ink)' }}
              >
                <PowerOff className="size-3.5" aria-hidden="true" /> Restart app
              </button>
              {device.isEnabled ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDisable(true)}
                  className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-3 text-[13px] font-bold"
                  style={{ borderColor: 'var(--px-danger-border)', color: 'var(--px-danger-ink)' }}
                >
                  Disable device
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void patch({ isEnabled: true })}
                  className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] px-3 text-[13px] font-bold text-white"
                  style={{ background: 'var(--px-success-ink)' }}
                >
                  Enable device
                </button>
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-[var(--px-ink-4)]">
              Commands persist immediately and run when the device acknowledges them —
              the status below is the actual command lifecycle, never assumed.
            </p>
          </section>

          {/* Printers on this device */}
          {devicePrinters.length > 0 && (
            <section aria-label="Printers on this device">
              <h3 className="px-eyebrow mb-2">Printers ({devicePrinters.length})</h3>
              <ul className="space-y-2">
                {devicePrinters.map((p) => (
                  <li key={p.id} className="px-card flex items-center gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold">{p.displayName}</p>
                      <p className="text-[11px] text-[var(--px-ink-4)]">{p.systemName}</p>
                    </div>
                    <PrinterStatus status={p.status} enabled={p.enabled} warning={!!p.statusDetail} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Command history */}
          <section aria-label="Command history">
            <h3 className="px-eyebrow mb-2">Command history</h3>
            {commandsLoading ? (
              <div className="space-y-2" aria-busy="true">
                <div className="px-skeleton h-10 w-full" />
                <div className="px-skeleton h-10 w-full" />
              </div>
            ) : commands.length === 0 ? (
              <p className="px-card-inset p-4 text-[12px] text-[var(--px-ink-3)]">
                No commands sent to this device yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {commands.map((c) => (
                  <li key={c.id} className="px-card p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold capitalize">
                        {c.commandType.replace(/_/g, ' ')}
                      </span>
                      <CommandStatus status={c.status} />
                    </div>
                    <p className="mt-1 flex items-center justify-between text-[11px] text-[var(--px-ink-4)]">
                      <span>Issued {dateTime(c.createdAt)}</span>
                      <span>{c.executedAt ? `Executed ${dateTime(c.executedAt)}` : c.deliveredAt ? `Delivered ${dateTime(c.deliveredAt)}` : 'Awaiting device'}</span>
                    </p>
                    {typeof c.result === 'object' && c.result && 'error' in (c.result as Record<string, unknown>) && (
                      <p className="mt-1.5 rounded-[var(--px-radius-sm)] px-2 py-1 text-[11px] leading-4"
                        style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
                        {String((c.result as Record<string, unknown>).error)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </DetailDrawer>

      <ConfirmDialog
        open={confirmDisable}
        onOpenChange={setConfirmDisable}
        title={`Disable ${device.name}?`}
        description="The device stops receiving jobs and commands until re-enabled. Its printers stay linked but go idle. Pairing and credentials are preserved."
        confirmLabel={busy ? 'Disabling…' : 'Disable device'}
        destructive
        busy={busy}
        onConfirm={async () => {
          setConfirmDisable(false);
          await patch({ isEnabled: false });
        }}
      />

      {/* Phase C: HIGH-RISK restart confirmation — required before the
          restart_application command is sent (the API double-checks with
          payload.confirm=true). */}
      <ConfirmDialog
        open={confirmRestart}
        onOpenChange={setConfirmRestart}
        title={`Restart PrintEXE on ${device.name}?`}
        description="This will restart PrintEXE on the device. Continue? The app closes and relaunches itself — queued jobs are preserved locally and resume after the restart."
        confirmLabel={busy ? 'Restarting…' : 'Restart app'}
        destructive
        busy={busy}
        onConfirm={async () => {
          setConfirmRestart(false);
          await sendCommand('restart_application', { confirm: true });
        }}
      />
    </>
  );
}
