'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Print Queue view.
 *
 * Queue tabs (Waiting / Processing / Completed / Failed / Outcome
 * uncertain) with honest per-job status. Outcome-unknown jobs show a
 * reconciliation notice instead of a retry button — never blindly reprint.
 */

import { useMemo, useState } from 'react';
import {
  AlertOctagon, Ban, ChevronRight, HelpCircle, ListOrdered, Pause, Play, RotateCcw,
} from 'lucide-react';
import {
  Chip, ColorModeChip, ConfirmDialog, CountTabs, EmptyState, ErrorState,
  PageHeader, RelativeTime, SectionCard, TableSkeleton, useApiAction,
} from '../kit';
import { JobStatus } from '../status';
import { fetchJson, useConsole, useConsoleFetch } from '../data';
import { OrderDetailDrawer } from './order-detail';
import type { JobDTO, QueueResponse } from '../types';

type QueueTab = 'all' | 'waiting' | 'processing' | 'completed' | 'failed' | 'unknown';

export function QueueView() {
  const { refreshBootstrap } = useConsole();
  const [tab, setTab] = useState<QueueTab>('waiting');
  const url = useMemo(() => `/api/console/queue?tab=${tab}`, [tab]);
  const { data, error, loading, refetch } = useConsoleFetch<QueueResponse>(url);
  const [confirm, setConfirm] = useState<{ job: JobDTO; action: 'retry' | 'cancel' } | null>(null);
  const { busy, run } = useApiAction();
  const [openOrder, setOpenOrder] = useState<string | null>(null);

  const act = (job: JobDTO, action: 'retry' | 'hold' | 'release' | 'cancel') =>
    run(async () => {
      const res = await authFetch(`/api/console/jobs/${job.id}/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      return res;
    }, { onDone: () => { void refetch(); void refreshBootstrap(); } });

  const counts = data?.counts;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Print Queue"
        description="Jobs waiting for, moving through, or finished on your printers"
      />

      <CountTabs
        aria-label="Queue filter"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'waiting', label: 'Waiting', count: counts?.waiting },
          { id: 'processing', label: 'Processing', count: counts?.processing },
          { id: 'completed', label: 'Completed', count: counts?.completed },
          { id: 'failed', label: 'Failed', count: counts?.failed, tone: 'danger' },
          { id: 'unknown', label: 'Outcome uncertain', count: counts?.unknown, tone: 'violet' },
          { id: 'all', label: 'All', count: counts?.all },
        ]}
      />

      <SectionCard>
        {loading && !data ? (
          <TableSkeleton rows={7} cols={6} />
        ) : error ? (
          <ErrorState message={error} onRetry={refetch} />
        ) : !data || data.jobs.length === 0 ? (
          <EmptyState
            icon={<ListOrdered className="size-5" />}
            title={
              tab === 'waiting' ? 'Nothing waiting'
                : tab === 'processing' ? 'Nothing printing right now'
                  : tab === 'failed' ? 'No failed jobs'
                    : tab === 'unknown' ? 'No uncertain jobs'
                      : 'Queue is empty'
            }
            description={
              tab === 'unknown'
                ? 'Jobs appear here when a device loses connection mid-print and the physical result must be verified.'
                : 'Paid orders automatically queue jobs for your default printers.'
            }
          />
        ) : (
          <>
            {/* Mobile: stacked cards — 7 columns do not fit 390px */}
            <ul className="divide-y divide-[var(--px-border)] md:hidden">
              {data.jobs.map((j) => (
                <li key={j.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-bold text-[var(--px-ink)]">
                          {j.filename ?? 'Job'}
                        </span>
                        {j.priority >= 10 && (
                          <span className="flex-none rounded-full px-1.5 text-[10px] font-bold leading-4"
                            style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
                            URGENT
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 truncate text-[12px] text-[var(--px-ink-3)]">
                        {j.orderNumber ?? '—'} · {j.customerName ?? ''} · {j.printerName ?? 'Unassigned'}
                      </p>
                      <p className="mt-1 flex items-center gap-1.5">
                        <JobStatus status={j.status} isHeld={j.isHeld} />
                        <ColorModeChip mode={j.colorMode} />
                        {j.pageCount != null && <Chip>{j.pageCount} pg</Chip>}
                      </p>
                      {j.lastError && (
                        <p className="mt-1.5 text-[11px] leading-4" style={{ color: 'var(--px-danger-ink)' }}>
                          {j.lastError}
                        </p>
                      )}
                    </div>
                    <RelativeTime iso={j.updatedAt} className="flex-none text-[11px] text-[var(--px-ink-4)]" />
                  </div>
                  <div className="mt-2 flex items-center justify-end gap-1 border-t border-dashed border-[var(--px-border)] pt-2">
                    {j.status === 'outcome_unknown' ? (
                      <span
                        className="flex items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-2 py-1 text-[11px] font-bold"
                        style={{ background: 'var(--px-violet-soft)', borderColor: 'var(--px-violet-soft-border)', color: 'var(--px-violet)' }}
                      >
                        <AlertOctagon className="size-3.5" aria-hidden="true" />
                        Verify physical output before reprinting
                      </span>
                    ) : (
                      <>
                        {j.status === 'queued' && !j.isHeld && (
                          <IconAction label="Hold job" icon={<Pause className="size-3.5" />} disabled={busy} onClick={() => void act(j, 'hold')} />
                        )}
                        {j.isHeld && (
                          <IconAction label="Release job" icon={<Play className="size-3.5" />} disabled={busy} onClick={() => void act(j, 'release')} />
                        )}
                        {j.status === 'failed' && (
                          <IconAction label="Retry job" icon={<RotateCcw className="size-3.5" />} disabled={busy} onClick={() => setConfirm({ job: j, action: 'retry' })} />
                        )}
                        {(j.status === 'queued' || j.status === 'failed') && (
                          <IconAction label="Cancel job" icon={<Ban className="size-3.5" />} disabled={busy} danger onClick={() => setConfirm({ job: j, action: 'cancel' })} />
                        )}
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {/* Desktop: full table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="px-table">
                <caption className="sr-only">Print queue</caption>
                <thead>
                  <tr>
                    <th scope="col">Job</th>
                    <th scope="col">Order</th>
                    <th scope="col">Printer</th>
                    <th scope="col">Specs</th>
                    <th scope="col">Status</th>
                    <th scope="col">Updated</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.jobs.map((j) => (
                    <JobRow
                      key={j.id}
                      job={j}
                      busy={busy}
                      onOrderClick={() => setOpenOrder(j.orderId)}
                      onAction={(action) => {
                        if (action === 'retry' || action === 'cancel') setConfirm({ job: j, action });
                        else void act(j, action);
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </SectionCard>

      {/* Info note about the queue model */}
      <p className="flex items-start gap-2 text-[12px] leading-5 text-[var(--px-ink-3)]">
        <HelpCircle className="mt-0.5 size-3.5 flex-none text-[var(--px-ink-4)]" aria-hidden="true" />
        Queue status tracks the cloud job. Physical printing is confirmed by the Windows device
        acknowledgement — jobs with unknown outcome must be reconciled, not retried blindly.
      </p>

      {confirm && (
        <ConfirmDialog
          open
          onOpenChange={(v) => { if (!v) setConfirm(null); }}
          title={
            confirm.action === 'retry'
              ? `Retry ${confirm.job.filename ?? 'job'}?`
              : `Cancel ${confirm.job.filename ?? 'job'}?`
          }
          description={
            confirm.action === 'retry'
              ? `The job will re-queue for the next available printer (attempt ${confirm.job.attempts + 1}).`
              : 'The job stops here. The order itself stays untouched.'
          }
          confirmLabel={confirm.action === 'retry' ? 'Re-queue job' : 'Cancel job'}
          destructive={confirm.action === 'cancel'}
          busy={busy}
          onConfirm={async () => {
            const c = confirm;
            setConfirm(null);
            if (c) await act(c.job, c.action);
          }}
        />
      )}

      <OrderDetailDrawer
        orderId={openOrder}
        open={openOrder != null}
        onOpenChange={(v) => { if (!v) setOpenOrder(null); }}
        onChanged={() => { void refetch(); void refreshBootstrap(); }}
      />
    </div>
  );
}

function JobRow({
  job, busy, onOrderClick, onAction,
}: {
  job: JobDTO;
  busy: boolean;
  onOrderClick: () => void;
  onAction: (action: 'retry' | 'hold' | 'release' | 'cancel') => void;
}) {
  const isUnknown = job.status === 'outcome_unknown';

  return (
    <tr className="align-top">
      <td className="py-2.5">
        <span className="flex max-w-[220px] items-center gap-2 font-bold text-[var(--px-ink)]">
          <span className="truncate">{job.filename ?? 'Job'}</span>
          {job.priority >= 10 && (
            <span className="flex-none rounded-full px-1.5 text-[10px] font-bold leading-4"
              style={{ background: 'var(--px-danger-soft)', color: 'var(--px-danger-ink)' }}>
              URGENT
            </span>
          )}
        </span>
        {job.lastError && (
          <p className="mt-0.5 max-w-[240px] text-[11px] leading-4"
            style={{ color: 'var(--px-danger-ink)' }} title={job.lastError}>
            {job.lastError}
          </p>
        )}
      </td>
      <td>
        <button
          type="button"
          onClick={onOrderClick}
          disabled={!job.orderId}
          className="text-left font-bold text-[var(--px-primary)] hover:underline disabled:no-underline disabled:text-[var(--px-ink-2)]"
        >
          {job.orderNumber ?? '—'}
        </button>
        <span className="block max-w-[130px] truncate text-[11px] text-[var(--px-ink-4)]">
          {job.customerName ?? ''}
        </span>
      </td>
      <td>
        <span className="block max-w-[150px] truncate">{job.printerName ?? 'Unassigned'}</span>
        <span className="block max-w-[150px] truncate text-[11px] text-[var(--px-ink-4)]">
          {job.deviceName ?? 'No device'}
        </span>
      </td>
      <td>
        <div className="flex flex-wrap items-center gap-1.5">
          <ColorModeChip mode={job.colorMode} />
          {job.pageCount != null && <Chip>{job.pageCount} pg</Chip>}
          {job.copies != null && job.copies > 1 && <Chip>×{job.copies}</Chip>}
          {job.duplex && <Chip>Duplex</Chip>}
          {job.sheetCount != null && <Chip>{job.sheetCount} sheets</Chip>}
        </div>
      </td>
      <td>
        <JobStatus status={job.status} isHeld={job.isHeld} />
        {job.attempts > 1 && (
          <span className="px-num mt-0.5 block text-[11px] text-[var(--px-ink-4)]">
            Attempt {job.attempts}
          </span>
        )}
      </td>
      <td><RelativeTime iso={job.updatedAt} /></td>
      <td>
        <div className="flex items-center justify-end gap-1">
          {job.status === 'queued' && !job.isHeld && (
            <IconAction label="Hold job" icon={<Pause className="size-3.5" />} disabled={busy} onClick={() => onAction('hold')} />
          )}
          {job.isHeld && (
            <IconAction label="Release job" icon={<Play className="size-3.5" />} disabled={busy} onClick={() => onAction('release')} />
          )}
          {job.status === 'failed' && (
            <IconAction label="Retry job" icon={<RotateCcw className="size-3.5" />} disabled={busy} onClick={() => onAction('retry')} />
          )}
          {(job.status === 'queued' || job.status === 'failed') && !isUnknown && (
            <IconAction label="Cancel job" icon={<Ban className="size-3.5" />} disabled={busy} danger onClick={() => onAction('cancel')} />
          )}
          {isUnknown && (
            <span
              className="flex items-center gap-1.5 rounded-[var(--px-radius-sm)] border px-2 py-1 text-[11px] font-bold"
              style={{ background: 'var(--px-violet-soft)', borderColor: 'var(--px-violet-soft-border)', color: 'var(--px-violet)' }}
              title="Verify the physical output at the printer before reprinting — a retry could duplicate pages."
            >
              <AlertOctagon className="size-3.5" aria-hidden="true" />
              Verify first
            </span>
          )}
        </div>
      </td>
    </tr>
  );
}

function IconAction({
  label, icon, onClick, disabled, danger,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={
        'flex size-7 items-center justify-center rounded-[var(--px-radius-sm)] border border-transparent text-[var(--px-ink-3)] transition-colors hover:border-[var(--px-border)] hover:bg-[var(--px-surface-2)] hover:text-[var(--px-ink)] disabled:opacity-40 ' +
        (danger ? 'hover:text-[var(--px-danger-ink)]' : '')
      }
    >
      {icon}
    </button>
  );
}
