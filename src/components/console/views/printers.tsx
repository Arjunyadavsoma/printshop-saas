'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Printers view.
 *
 * Fleet metrics, the Shop → Device → Printer hierarchy, and per-printer
 * management: rename, set default, enable/disable and device refresh.
 * Remote operations enqueue real DeviceCommands and display their actual
 * lifecycle — nothing is claimed done before the device acknowledges.
 */

import { useMemo, useState } from 'react';
import {
  AlertTriangle, Check, MonitorSmartphone, PauseCircle, PlayCircle, Printer as PrinterIcon,
  RotateCw, Smartphone, Star, SlidersHorizontal,
} from 'lucide-react';
import {
  Chip, ConfirmDialog, DetailDrawer, EmptyState, ErrorState, KeyValue, MetricCard,
  PageHeader, RelativeTime, SectionCard, TableSkeleton, dateTime, useApiAction,
} from '../kit';
import { DeviceStatus, PrinterStatus } from '../status';
import { useConsoleFetch } from '../data';
import type { DeviceDTO, PrinterDTO } from '../types';

export function PrintersView() {
  const { data, error, loading, refetch } = useConsoleFetch<{ printers: PrinterDTO[]; devices: DeviceDTO[] }>(
    '/api/console/printers',
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const printers = data?.printers ?? [];
  const devices = data?.devices ?? [];
  const selected = printers.find((p) => p.id === selectedId) ?? null;

  const groups = useMemo<{ device: DeviceDTO | null; printers: PrinterDTO[] }[]>(() => {
    const byDevice: { device: DeviceDTO | null; printers: PrinterDTO[] }[] = devices.map((d) => ({
      device: d,
      printers: printers.filter((p) => p.agentId === d.id),
    }));
    byDevice.push({ device: null, printers: printers.filter((p) => !p.agentId) });
    return byDevice;
  }, [devices, printers]);

  const stats = useMemo(() => ({
    total: printers.length,
    ready: printers.filter((p) => p.enabled && p.status === 'ONLINE').length,
    warnings: printers.filter((p) => p.enabled && p.statusDetail).length,
    offline: printers.filter((p) => p.enabled && p.status !== 'ONLINE').length,
  }), [printers]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Printers"
        description="Your fleet across every connected device"
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <MetricCard label="Total printers" value={stats.total} icon={<PrinterIcon className="size-4" />} />
        <MetricCard label="Ready" value={stats.ready} tone="success" icon={<Check className="size-4" />} />
        <MetricCard label="With warnings" value={stats.warnings} tone={stats.warnings > 0 ? 'warning' : 'default'} icon={<AlertTriangle className="size-4" />} />
        <MetricCard label="Offline / disabled" value={stats.offline + printers.filter((p) => !p.enabled).length} icon={<PauseCircle className="size-4" />} />
      </div>

      <SectionCard
        title="Fleet by device"
        description="Printers are discovered by their owning Windows device or mobile executor"
      >
        {loading && !data ? (
          <TableSkeleton rows={6} cols={5} />
        ) : error ? (
          <ErrorState message={error} onRetry={refetch} />
        ) : printers.length === 0 ? (
          <EmptyState
            icon={<PrinterIcon className="size-5" />}
            title="No printers yet"
            description="Connect the PrintEXE desktop app on a Windows PC — it discovers local printers and syncs them here automatically."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="px-table">
              <caption className="sr-only">Printers by device</caption>
              <thead>
                <tr>
                  <th scope="col">Printer</th>
                  <th scope="col">Status</th>
                  <th scope="col">Capabilities</th>
                  <th scope="col">Default</th>
                  <th scope="col">Pages today</th>
                  <th scope="col">Last sync</th>
                  <th scope="col"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {groups.map(({ device, printers: list }, gi) => (
                  <DeviceGroup key={device?.id ?? `unassigned-${gi}`} device={device} printers={list} onSelect={setSelectedId} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <PrinterDetailDrawer
        printer={selected}
        onOpenChange={(v) => { if (!v) setSelectedId(null); }}
        onChanged={() => void refetch()}
      />
    </div>
  );
}

function DeviceGroup({
  device, printers: list, onSelect,
}: {
  device: DeviceDTO | null;
  printers: PrinterDTO[];
  onSelect: (id: string) => void;
}) {
  if (!device && list.length === 0) return null;
  return (
    <>
      <tr className="bg-[var(--px-surface-2)]">
        <td colSpan={7} className="!py-2">
          <span className="flex items-center gap-2">
            {device ? (
              <>
                {device.kind === 'MOBILE' ? (
                  <Smartphone className="size-3.5" style={{ color: 'var(--px-violet)' }} aria-hidden="true" />
                ) : (
                  <MonitorSmartphone className="size-3.5 text-[var(--px-ink-3)]" aria-hidden="true" />
                )}
                <span className="text-[12px] font-bold text-[var(--px-ink-2)]">{device.name}</span>
                <DeviceStatus isOnline={device.isOnline} isEnabled={device.isEnabled} />
                <span className="text-[11px] text-[var(--px-ink-4)]">
                  {device.os ?? device.platform ?? ''} · v{device.appVersion ?? '?'}
                </span>
              </>
            ) : (
              <span className="text-[12px] font-bold text-[var(--px-ink-3)]">Unassigned printers</span>
            )}
          </span>
        </td>
      </tr>
      {list.length === 0 && (
        <tr>
          <td colSpan={7} className="!h-9 text-[12px] italic text-[var(--px-ink-4)]">
            No printers discovered on this device
          </td>
        </tr>
      )}
      {list.map((p) => (
        <tr
          key={p.id}
          role="button"
          tabIndex={0}
          onClick={() => onSelect(p.id)}
          onKeyDown={(e) => { if (e.key === 'Enter') onSelect(p.id); }}
        >
          <td>
            <span className="flex items-center gap-2 font-bold text-[var(--px-ink)]">
              <PrinterIcon className="size-3.5 flex-none text-[var(--px-ink-4)]" aria-hidden="true" />
              <span className="max-w-[200px] truncate">{p.displayName}</span>
            </span>
            <span className="block max-w-[200px] truncate pl-[22px] text-[11px] text-[var(--px-ink-4)]">
              {p.systemName}
            </span>
          </td>
          <td>
            <PrinterStatus status={p.status} enabled={p.enabled} warning={!!p.statusDetail} />
            {p.statusDetail && (
              <span className="mt-0.5 block max-w-[170px] text-[11px] leading-4" style={{ color: 'var(--px-warning-ink)' }} title={p.statusDetail}>
                {p.statusDetail}
              </span>
            )}
          </td>
          <td>
            <div className="flex flex-wrap gap-1">
              {p.supportsColor
                ? <Chip title="Color printing">Color</Chip>
                : <Chip title="Black & white only">B&W</Chip>}
              {p.supportsDuplex && <Chip>Duplex</Chip>}
              {p.paperSizes.slice(0, 2).map((s) => <Chip key={s}>{s}</Chip>)}
            </div>
          </td>
          <td>
            {(p.isDefaultBw || p.isDefaultColor) ? (
              <span className="flex flex-wrap gap-1">
                {p.isDefaultBw && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
                    style={{ background: 'var(--px-primary-soft)', color: 'var(--px-primary)' }}>
                    <Star className="size-3" aria-hidden="true" /> B&W
                  </span>
                )}
                {p.isDefaultColor && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
                    style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
                    <Star className="size-3" aria-hidden="true" /> Color
                  </span>
                )}
              </span>
            ) : (
              <span className="text-[var(--px-ink-4)]">—</span>
            )}
          </td>
          <td className="px-num">{p.pagesPrintedToday}</td>
          <td><RelativeTime iso={p.lastSeenAt} /></td>
          <td aria-hidden="true" className="text-right text-[var(--px-ink-4)]">›</td>
        </tr>
      ))}
    </>
  );
}

function PrinterDetailDrawer({
  printer, onOpenChange, onChanged,
}: {
  printer: PrinterDTO | null;
  onOpenChange: (v: boolean) => void;
  onChanged: () => void;
}) {
  const { busy, run } = useApiAction();
  const [renameValue, setRenameValue] = useState('');
  const [renameInit, setRenameInit] = useState<string | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [pendingCommand, setPendingCommand] = useState<{ type: string; deviceName: string | null } | null>(null);
  // ── Phase C.2: desired-config push state ──
  // JSON draft for the apply_printer_settings push + a client-side parse
  // error (the server re-validates; this only prevents obviously broken
  // JSON from leaving the browser).
  const [settingsDraft, setSettingsDraft] = useState('');
  const [settingsInit, setSettingsInit] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Seed rename input + settings draft when the printer changes.
  if (printer && renameInit !== printer.id) {
    setRenameInit(printer.id);
    setRenameValue(printer.displayName);
    setPendingCommand(null);
  }
  if (printer && settingsInit !== printer.id) {
    setSettingsInit(printer.id);
    // Seed the draft with `{}` — the actual desired config blob is device-
    // facing; the console push is deliberately a fresh object (a settings
    // push is a full replacement at a new revision, never a merge).
    setSettingsDraft('{\n  \n}');
    setSettingsError(null);
  }

  const patch = (body: Record<string, unknown>) =>
    run(async () => {
      const res = await authFetch(`/api/console/printers/${printer!.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return res;
    }, {
      onDone: (d) => {
        const data = d as { command?: { type: string; deviceName: string | null } } | null;
        if (data?.command) setPendingCommand(data.command);
        onChanged();
      },
    });

  const sendDeviceCommand = (op: string) =>
    run(async () => {
      const res = await authFetch(`/api/console/devices/${printer!.agentId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op }),
      });
      return res;
    });

  // Phase C.2: parse the JSON draft client-side, then push via the printer
  // PATCH (`settings` field) — the server bumps desiredConfigRev, enqueues
  // the apply_printer_settings command and fans out printer.config_changed.
  const applySettings = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(settingsDraft);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Invalid JSON');
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      setSettingsError('Settings must be a JSON object, e.g. { "defaultDuplex": "single" }');
      return;
    }
    setSettingsError(null);
    return patch({ settings: parsed });
  };

  if (!printer) {
    return <DetailDrawer open={false} onOpenChange={onOpenChange} title="">{null}</DetailDrawer>;
  }

  const renameDirty = renameValue.trim() !== printer.displayName && renameValue.trim().length >= 2;

  return (
    <>
      <DetailDrawer
        open={printer != null}
        onOpenChange={onOpenChange}
        eyebrow="Printer"
        title={printer.displayName}
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <PrinterStatus status={printer.status} enabled={printer.enabled} warning={!!printer.statusDetail} />
            {printer.isDefaultBw && <Chip title="Default for B&W jobs">Default B&W</Chip>}
            {printer.isDefaultColor && <Chip title="Default for color jobs">Default color</Chip>}
          </div>

          {printer.statusDetail && (
            <p className="flex items-start gap-2 rounded-[var(--px-radius)] border px-3 py-2.5 text-[12px] leading-4"
              style={{ background: 'var(--px-warning-soft)', borderColor: 'var(--px-warning-border)', color: 'var(--px-warning-ink)' }}
              role="status">
              <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
              {printer.statusDetail}
            </p>
          )}

          {/* Remote command state */}
          {pendingCommand && (
            <p className="flex items-start gap-2 rounded-[var(--px-radius)] border px-3 py-2.5 text-[12px] leading-4"
              style={{ background: 'var(--px-info-soft)', borderColor: 'var(--px-info-border)', color: 'var(--px-info-ink)' }}
              role="status">
              <RotateCw className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
              <span>
                <strong>{pendingCommand.type.replace(/_/g, ' ')}</strong> command queued on{' '}
                {pendingCommand.deviceName ?? 'the device'} — it executes when the device acknowledges.
                Track it in Diagnostics → Command history.
              </span>
            </p>
          )}

          <section aria-label="Printer details">
            <h3 className="px-eyebrow mb-2">Details</h3>
            <div className="px-card px-4 py-1">
              <dl className="my-1">
                <KeyValue label="Owning device">
                  {printer.deviceName ?? 'Unassigned'}
                  {printer.deviceName && (
                    <span className="ml-1.5 font-normal text-[var(--px-ink-3)]">
                      ({printer.deviceOnline ? 'online' : 'offline'})
                    </span>
                  )}
                </KeyValue>
                <KeyValue label="System queue name">{printer.systemName}</KeyValue>
                <KeyValue label="Color">{printer.supportsColor ? 'Yes' : 'No — B&W only'}</KeyValue>
                <KeyValue label="Duplex">{printer.supportsDuplex ? 'Yes' : 'No'}</KeyValue>
                <KeyValue label="Paper sizes">{printer.paperSizes.join(', ') || '—'}</KeyValue>
                <KeyValue label="Speed">{printer.speedPpm} ppm</KeyValue>
                <KeyValue label="Pages printed today">{printer.pagesPrintedToday}</KeyValue>
                <KeyValue label="Last sync">{dateTime(printer.lastSeenAt)}</KeyValue>
                <KeyValue label="Stable ID">{printer.printerUuid ?? '—'}</KeyValue>
              </dl>
            </div>
          </section>

          {/* Rename */}
          <section aria-label="Rename printer">
            <h3 className="px-eyebrow mb-2">Display name</h3>
            <div className="flex items-center gap-2">
              <input
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                aria-label="Printer display name"
                className="h-[var(--px-control-h)] flex-1 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-2.5 text-[13px] text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none focus:ring-[3px] focus:ring-[rgb(48_86_211_/_0.18)]"
              />
              <button
                type="button"
                disabled={!renameDirty || busy}
                onClick={() => void patch({ displayName: renameValue.trim() })}
                className="h-[var(--px-control-h)] rounded-[var(--px-radius-sm)] px-3 text-[13px] font-bold text-white disabled:opacity-40"
                style={{ background: 'var(--px-primary)' }}
              >
                Save
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-[var(--px-ink-4)]">
              This name shows across the console. The Windows queue name stays unchanged.
            </p>
          </section>

          {/* Defaults */}
          <section aria-label="Default routing">
            <h3 className="px-eyebrow mb-2">Default routing</h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={printer.isDefaultBw || busy}
                onClick={() => void patch({ makeDefaultBw: true })}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)] disabled:opacity-40"
              >
                <Star className="size-3.5" aria-hidden="true" /> Default for B&W
              </button>
              <button
                type="button"
                disabled={printer.isDefaultColor || busy}
                onClick={() => void patch({ makeDefaultColor: true })}
                className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)] disabled:opacity-40"
              >
                <Star className="size-3.5" aria-hidden="true" /> Default for color
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-[var(--px-ink-4)]">
              New jobs route to defaults automatically. Changing a default also sends a command to
              the owning device so the physical default follows.
            </p>
          </section>

          {/* ── Phase C.2: desired-config push + ack status ── */}
          <section aria-label="Printer settings">
            <h3 className="px-eyebrow mb-2">Printer settings</h3>
            {/* Ack status — honest desired-vs-reported state. A push that the
                device has not confirmed (or failed to apply) shows as
                pending; the actual error is in the audit trail. */}
            <p className="mb-2 flex items-center gap-1.5 text-[12px] text-[var(--px-ink-3)]">
              <SlidersHorizontal className="size-3.5 flex-none text-[var(--px-ink-4)]" aria-hidden="true" />
              {printer.desiredConfigRev === 0
                ? 'No settings pushed yet.'
                : printer.desiredConfigRev > printer.configAckRev
                  ? `Revision ${printer.desiredConfigRev} pending on the device — it applies when the device acknowledges.`
                  : `Revision ${printer.desiredConfigRev} confirmed by the device${printer.configAckAt ? ` (${dateTime(printer.configAckAt)})` : ''}.`}
            </p>
            <textarea
              value={settingsDraft}
              onChange={(e) => setSettingsDraft(e.target.value)}
              aria-label="Printer settings JSON"
              rows={4}
              spellCheck={false}
              className="w-full rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] p-2.5 font-mono text-[12px] leading-5 text-[var(--px-ink)] focus:border-[var(--px-primary)] focus:outline-none focus:ring-[3px] focus:ring-[rgb(48_86_211_/_0.18)]"
            />
            {settingsError && (
              <p className="mt-1 text-[11px] leading-4" style={{ color: 'var(--px-danger-ink)' }} role="alert">
                {settingsError}
              </p>
            )}
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                disabled={busy || !!settingsError}
                onClick={() => void applySettings()}
                className="h-[var(--px-control-h)] rounded-[var(--px-radius-sm)] px-3 text-[13px] font-bold text-white disabled:opacity-40"
                style={{ background: 'var(--px-primary)' }}
              >
                Push settings
              </button>
              <span className="text-[11px] leading-4 text-[var(--px-ink-4)]">
                A JSON object — replaces the printer's desired settings at a new revision.
                {printer.agentId
                  ? ' The device applies and confirms it.'
                  : ' No device owns this printer — the settings are stored cloud-side only.'}
              </span>
            </div>
          </section>

          {/* Availability */}
          <section aria-label="Printer availability">
            <h3 className="px-eyebrow mb-2">Availability</h3>
            <div className="flex flex-wrap items-center gap-2">
              {printer.enabled ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDisable(true)}
                  className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-3 text-[13px] font-bold"
                  style={{ borderColor: 'var(--px-danger-border)', color: 'var(--px-danger-ink)' }}
                >
                  <PauseCircle className="size-4" aria-hidden="true" /> Disable printer
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void patch({ enabled: true })}
                  className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-3 text-[13px] font-bold text-white"
                  style={{ background: 'var(--px-success-ink)' }}
                >
                  <PlayCircle className="size-4" aria-hidden="true" /> Enable printer
                </button>
              )}
              {printer.agentId && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void sendDeviceCommand('refresh_printers')}
                  className="flex h-[var(--px-control-h)] items-center gap-1.5 rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] px-3 text-[13px] font-bold text-[var(--px-ink-2)] hover:bg-[var(--px-surface-2)]"
                >
                  <RotateCw className="size-3.5" aria-hidden="true" /> Refresh on device
                </button>
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-4 text-[var(--px-ink-4)]">
              {printer.enabled
                ? 'Disabling keeps the printer installed but stops job routing to it.'
                : 'Enable to route jobs to this printer again.'}
              {printer.agentId && ' Refresh asks the device to re-scan its local printers.'}
            </p>
          </section>
        </div>
      </DetailDrawer>

      <ConfirmDialog
        open={confirmDisable}
        onOpenChange={setConfirmDisable}
        title={`Disable ${printer.displayName}?`}
        description="New jobs will stop routing to this printer. The printer stays installed on the device and can be re-enabled anytime."
        confirmLabel={busy ? 'Disabling…' : 'Disable printer'}
        destructive
        busy={busy}
        onConfirm={async () => {
          setConfirmDisable(false);
          await patch({ enabled: false });
        }}
      />
    </>
  );
}
