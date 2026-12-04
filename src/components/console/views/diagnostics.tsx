'use client';

/**
 * PRINTELYX operator console — Diagnostics.
 *
 * Operational forensics: device sync health (agent heartbeat, version,
 * machine identity, platform), the remote command history issued from the
 * console, and the full audit trail of operator actions.
 */

import type { ReactNode } from 'react';
import { MonitorSmartphone, ScrollText, SquareTerminal } from 'lucide-react';
import {
  ActivityTimeline, Chip, EmptyState, ErrorState, PageHeader, RelativeTime,
  SectionCard, TableSkeleton,
} from '../kit';
import { CommandStatus, DeviceStatus } from '../status';
import { useConsole, useConsoleFetch } from '../data';
import type { AuditResponse } from '../types';

// ─── Humanizers ───────────────────────────────────────────────────────

const COMMAND_LABELS: Record<string, string> = {
  set_default_printer: 'Set default printer',
  refresh_printers: 'Refresh printers',
  rename_printer: 'Rename printer',
  cancel_job: 'Cancel job',
  diagnostics: 'Diagnostics',
  pause: 'Pause',
  resume: 'Resume',
  // ── Phase C.1 additions ──
  rename_device: 'Rename device',
  enable_printer: 'Enable printer',
  disable_printer: 'Disable printer',
  apply_printer_settings: 'Apply printer settings',
  restart_sync: 'Restart sync',
  refresh_cloud_connection: 'Refresh cloud connection',
  restart_application: 'Restart app',
};

function commandLabel(commandType: string): string {
  return (
    COMMAND_LABELS[commandType] ??
    commandType.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
  );
}

const AUDIT_TITLES: Record<string, string> = {
  'order.confirm_payment': 'Order payment confirmed',
  'printer.update': 'Printer updated',
  'device.command': 'Device command',
  'device.command.restart_application_sent': 'App restart command sent',
  'device.update': 'Device updated',
  'printer.config_acked': 'Printer config confirmed by device',
  'printer.config_ack_failed': 'Printer config application failed',
  'auth.login': 'Signed in',
  'order.refund': 'Order refunded',
  'device.token.rotate': 'Device token rotated',
  'staff.create': 'Staff member added',
  'queue.hold': 'Job held',
  'queue.retry': 'Job retried',
  'queue.cancel': 'Job cancelled',
  'queue.release': 'Job released',
  'pricing.update': 'Pricing updated',
  'shop.update': 'Shop settings updated',
  'account.update': 'Profile updated',
  'order.cancel': 'Order cancelled',
};

/** Fallback for actions outside the map, e.g. printer.rename → "Printer renamed". */
const ENTITY_LABELS: Record<string, string> = {
  order: 'Order', printer: 'Printer', device: 'Device', queue: 'Queue',
  staff: 'Staff', shop: 'Shop', pricing: 'Pricing', account: 'Account', auth: 'Auth',
};
const VERB_PAST: Record<string, string> = {
  rename: 'renamed', disable: 'disabled', enable: 'enabled', create: 'created',
  update: 'updated', delete: 'deleted', remove: 'removed',
};

function auditTitle(action: string): string {
  const known = AUDIT_TITLES[action];
  if (known) return known;
  const [entity, verb] = action.split('.');
  const entityLabel = entity
    ? (ENTITY_LABELS[entity] ?? entity.charAt(0).toUpperCase() + entity.slice(1))
    : '';
  const verbLabel = verb ? (VERB_PAST[verb] ?? verb.replace(/_/g, ' ')) : '';
  return [entityLabel, verbLabel].filter(Boolean).join(' ') || action;
}

/** Compact "key: value · key: value" summary of audit metadata (~80 chars). */
function auditDetail(metadata: unknown): string | undefined {
  if (metadata == null || typeof metadata !== 'object') return undefined;
  const entries = Object.entries(metadata as Record<string, unknown>);
  if (entries.length === 0) return undefined;
  const summary = entries
    .map(([k, v]) => `${k}: ${v === null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
  return summary.length > 80 ? `${summary.slice(0, 79)}…` : summary;
}

// ─── Small pieces ─────────────────────────────────────────────────────

function SyncRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="flex-none text-[12px] text-[var(--px-ink-3)]">{label}</dt>
      <dd className="min-w-0 truncate text-right text-[12px] font-bold text-[var(--px-ink-2)]">
        {children}
      </dd>
    </div>
  );
}

/** Compact command outcome: OK / truncated error / —. */
function CommandResult({ result }: { result: unknown }) {
  if (result == null || typeof result !== 'object' || !('ok' in result)) {
    return <span className="text-[var(--px-ink-4)]">—</span>;
  }
  const r = result as { ok?: boolean; error?: string };
  if (r.ok === true) {
    return <span className="text-[12px] font-bold text-[var(--px-success-ink)]">OK</span>;
  }
  if (typeof r.error === 'string' && r.error.length > 0) {
    return (
      <span
        className="block max-w-[200px] truncate text-[12px] text-[var(--px-danger-ink)]"
        title={r.error}
      >
        {r.error}
      </span>
    );
  }
  return <span className="text-[var(--px-ink-4)]">—</span>;
}

// ─── View ─────────────────────────────────────────────────────────────

export function DiagnosticsView() {
  const { bootstrap } = useConsole();
  const { data, error, loading, refetch } = useConsoleFetch<AuditResponse>('/api/console/audit');

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="px-skeleton h-7 w-56" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="px-card space-y-2.5 p-4">
              <div className="px-skeleton h-4 w-1/2" />
              <div className="px-skeleton h-3 w-2/3" />
              <div className="px-skeleton h-3 w-3/5" />
              <div className="px-skeleton h-3 w-1/2" />
            </div>
          ))}
        </div>
        <div className="px-card overflow-hidden">
          <div className="border-b border-[var(--px-border)] px-4 py-3">
            <div className="px-skeleton h-4 w-44" />
          </div>
          <TableSkeleton rows={4} cols={5} />
        </div>
        <div className="px-card overflow-hidden">
          <div className="border-b border-[var(--px-border)] px-4 py-3">
            <div className="px-skeleton h-4 w-28" />
          </div>
          <div className="space-y-4 p-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex gap-3">
                <div className="px-skeleton mt-1 size-[11px] flex-none rounded-full" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="px-skeleton h-3.5 w-2/5" />
                  <div className="px-skeleton h-3 w-3/4" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return <ErrorState message={error} onRetry={() => void refetch()} />;
  }

  if (!data) return null;

  const deviceById = new Map((bootstrap?.devices ?? []).map((d) => [d.id, d]));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Diagnostics"
        description="Device connectivity, remote command history and the audit trail."
      />

      {/* ── Device sync status ── */}
      <section className="space-y-3" aria-labelledby="diagnostics-sync-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="diagnostics-sync-heading" className="text-[13px] font-bold leading-5">
            Device sync status
          </h2>
          <p className="text-[12px] text-[var(--px-ink-3)]">Agent heartbeat, version and identity</p>
        </div>
        {data.syncState.length === 0 ? (
          <div className="px-card">
            <EmptyState
              icon={<MonitorSmartphone className="size-5" />}
              title="No devices paired"
              description="Pair the desktop agent or mobile app to start syncing printers."
            />
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {data.syncState.map((d) => {
              const device = deviceById.get(d.deviceId);
              const machineId = device?.machineId ?? `${d.deviceId.slice(0, 8)}…`;
              const platform = device?.os ?? device?.platform ?? null;
              return (
                <li key={d.deviceId} className="px-card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 truncate text-[13px] font-bold leading-5">{d.deviceName}</p>
                    <DeviceStatus isOnline={d.isOnline} />
                  </div>
                  <dl className="mt-3 space-y-1.5" aria-label={`${d.deviceName} sync details`}>
                    <SyncRow label="Last seen">
                      <RelativeTime iso={d.lastSeenAt} />
                    </SyncRow>
                    <SyncRow label="App version">
                      {d.appVersion ? `v${d.appVersion}` : <span className="text-[var(--px-ink-4)]">—</span>}
                    </SyncRow>
                    <SyncRow label="Machine ID">
                      <Chip title={device?.machineId ?? d.deviceId}>
                        <span className="font-mono">{machineId}</span>
                      </Chip>
                    </SyncRow>
                    <SyncRow label="Platform">
                      {platform ?? <span className="text-[var(--px-ink-4)]">—</span>}
                    </SyncRow>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── Remote command history ── */}
      <SectionCard
        title="Remote command history"
        description="Commands issued from this console to paired devices"
      >
        {data.commands.length === 0 ? (
          <EmptyState
            icon={<SquareTerminal className="size-5" />}
            title="No remote commands yet"
            description="Printer and job commands issued from the console appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="px-table">
              <caption className="sr-only">Remote command history</caption>
              <thead>
                <tr>
                  <th scope="col">Command</th>
                  <th scope="col">Device</th>
                  <th scope="col">Status</th>
                  <th scope="col">Issued</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {data.commands.map((c) => (
                  <tr key={c.id}>
                    <td className="font-bold text-[var(--px-ink)]">{commandLabel(c.commandType)}</td>
                    <td>{c.deviceName}</td>
                    <td>
                      <CommandStatus status={c.status} />
                    </td>
                    <td>
                      <RelativeTime iso={c.createdAt} />
                    </td>
                    <td>
                      <CommandResult result={c.result} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* ── Audit trail ── */}
      <SectionCard title="Audit trail" description="Every operator action, newest first">
        {data.entries.length === 0 ? (
          <EmptyState
            icon={<ScrollText className="size-5" />}
            title="No audit entries yet"
            description="Actions taken in the console are recorded here."
          />
        ) : (
          <div className="p-4">
            <ActivityTimeline
              items={data.entries.map((e) => ({
                id: e.id,
                title: auditTitle(e.action),
                detail: auditDetail(e.metadata),
                actor: e.userName ?? undefined,
                at: e.createdAt,
                tone: /refund|cancel|fail/.test(e.action) ? ('danger' as const) : undefined,
              }))}
            />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
