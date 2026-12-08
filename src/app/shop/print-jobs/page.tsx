'use client';

/**
 * /shop/print-jobs — the LIVE PRINT QUEUE board.
 *
 * The single screen a shopkeeper watches while printing happens:
 *
 *   - Live: WebSocket (socket.io relay via /?XTransformPort=3003) with
 *     auth re-establishment; every order/job/queue/device event triggers a
 *     silent refetch, so the board updates the moment an agent claims,
 *     prints, fails, or a customer pays. A 20s poll is the fallback when
 *     the relay is unreachable.
 *   - Stats: in-flight / needs attention / done today / failed.
 *   - Devices strip: every shop PC agent with online/offline + last seen.
 *   - Queue controls per job: hold/release, urgent priority, move to top,
 *     reprint (POST /api/v1/shop/queue/{taskId}/action — the queue-service
 *     mutations, fanned out to every open board via queue events).
 *   - Operator resolution (spec §6 invariant 10): needs_review / uncertain
 *     jobs park here — the operator checks the paper and records the true
 *     outcome. Resolution never re-queues; it is final.
 *
 * Data: GET /api/v1/shops/me/jobs (100 most recent) +
 *       GET /api/v1/shops/me/devices.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useApiClient } from '@/components/portal/use-api-client';
import { timeAgoShort } from '@/components/portal/order-format';
import { useShopRealtime } from '@/lib/hooks/use-shop-realtime';
import {
  Group,
  SegmentedControl,
  TintedButton,
  PrimaryButton,
  EmptyState,
  ShopPageHeader,
  SkeletonSecondary,
} from '@/components/clear';
import {
  Printer, Check, X, Pause, Play, ArrowUpToLine, RotateCcw, Zap, MonitorCheck,
} from 'lucide-react';

interface PrintJob {
  jobId: string;
  fileId: string;
  fileName: string | null;
  status: string;
  attempts: number;
  lastError: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  queuedAt: string | null;
  deviceId: string | null;
  deviceName: string | null;
  devicePrinterName: string | null;
}

interface DeviceRow {
  id: string;
  name: string;
  isOnline: boolean;
  isEnabled: boolean;
  lastSeenAt: string | null;
  printerName: string | null;
  version: string | null;
  os: string | null;
}

/** Queue snapshot row (GET /api/v1/shop/queue) — joined by task id to give
 * the board hold/priority state the jobs endpoint does not expose. */
interface QueueTask {
  id: string;
  isHeld: boolean;
  priority: number;
  status: string;
}

/** Job statuses the shopkeeper must review (unknown physical outcome —
 * never auto-retried; the operator records what actually happened). */
const REVIEW_STATUSES = ['needs_review', 'uncertain'];
const ACTIVE_STATUSES = ['queued', 'dispatched', 'assigned', 'received', 'printing', 'spooled', 'printed'];
const DONE_STATUSES = ['completed'];

function isReviewStatus(s: string): boolean {
  return REVIEW_STATUSES.includes(s);
}

type Filter = 'active' | 'needs_review' | 'done' | 'failed' | 'all';

/* Complete TaskStatus coverage (12 backend states) + safe fallback so an
 * unknown value can never render an empty/uncoloured pill. Status Trinity:
 * sky tint = in flight toward/inside the printer, success = printed,
 * warning = unknown outcome needing the operator, danger = failed,
 * muted = neutral/terminal-no-op. Every pill carries a text label. */
const STATUS_LABEL: Record<string, string> = {
  queued: 'Queued',
  dispatched: 'Dispatched',
  assigned: 'Assigned',
  received: 'Received',
  printing: 'Printing',
  spooled: 'Sent to printer',
  printed: 'Printed',
  completed: 'Completed',
  uncertain: 'Uncertain — needs review',
  needs_review: 'Needs review',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

const STATUS_TONE: Record<string, string> = {
  queued: 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]',
  dispatched: 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]',
  assigned: 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]',
  received: 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]',
  printing: 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]',
  spooled: 'bg-[var(--accent-tint)] text-[var(--accent-tint-text)]',
  printed: 'bg-[var(--success-tint)] text-[var(--success-text)]',
  completed: 'bg-[var(--success-tint)] text-[var(--success-text)]',
  uncertain: 'bg-[var(--warning-tint)] text-[var(--warning-text)]',
  needs_review: 'bg-[var(--warning-tint)] text-[var(--warning-text)]',
  failed: 'bg-[var(--danger-tint)] text-[var(--danger-text)]',
  cancelled: 'bg-[var(--fill)] text-[var(--label-2)]',
};

export default function ShopPrintJobsPage() {
  const api = useApiClient();
  const router = useRouter();
  const [jobs, setJobs] = useState<PrintJob[]>([]);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [queueById, setQueueById] = useState<Map<string, QueueTask>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('active');
  const [search, setSearch] = useState('');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionOk, setActionOk] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Print queue · Printelyx';
  }, []);

  // ── Data loading ────────────────────────────────────────────────────
  const load = useCallback(
    async (opts?: { silent?: boolean }) => {
      // Silent refresh keeps the current rows on screen (realtime reloads
      // must not blank the list to "Loading jobs…").
      if (!opts?.silent) setLoading(true);
      if (!opts?.silent) setError(null);
      try {
        const r = await api.request<{ data?: { jobs?: PrintJob[] } | PrintJob[] }>(
          'GET',
          '/api/v1/shops/me/jobs',
        );
        if (r.status === 200 && r.data?.data) {
          const payload = r.data.data;
          setJobs(Array.isArray(payload) ? payload : (payload.jobs ?? []));
        }
        else if (r.status === 401) {
          router.replace('/shop/login');
          return;
        } else if (!opts?.silent) setError('Could not load print jobs.');
        // Devices ride along on every refresh (cheap) so the online strip
        // stays truthful even when only agent.status events arrive.
        const d = await api.request<{ data?: { devices?: DeviceRow[] } }>(
          'GET',
          '/api/v1/shops/me/devices',
        );
        if (d.status === 200 && d.data?.data?.devices) setDevices(d.data.data.devices);
        // Queue snapshot for hold/priority state (joined onto the job rows).
        const q = await api.request<{ data?: { tasks?: QueueTask[] } }>(
          'GET',
          '/api/v1/shop/queue',
        );
        if (q.status === 200 && q.data?.data?.tasks) {
          setQueueById(new Map(q.data.data.tasks.map((t) => [t.id, t])));
        }
      } catch (err) {
        if (!opts?.silent) setError(err instanceof Error ? err.message : 'Network error');
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [api, router],
  );

  useEffect(() => {
    if (!api.token) return;
    void load();
  }, [api.token, load]);

  // ── Realtime: every shop event triggers an idempotent silent refetch ─
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; }, [load]);
  const realtime = useShopRealtime(api.token, () => { void loadRef.current({ silent: true }); });

  // Polling fallback while the relay is unreachable (20s).
  useEffect(() => {
    if (!api.token || realtime.authed) return;
    const t = setInterval(() => { void loadRef.current({ silent: true }); }, 20000);
    return () => clearInterval(t);
  }, [api.token, realtime.authed]);

  // ── Derived stats ───────────────────────────────────────────────────
  const stats = useMemo(() => {
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    return {
      active: jobs.filter((j) => ACTIVE_STATUSES.includes(j.status)).length,
      attention: jobs.filter((j) => isReviewStatus(j.status)).length,
      doneToday: jobs.filter((j) => DONE_STATUSES.includes(j.status)
        && j.completedAt && new Date(j.completedAt).getTime() >= startOfDay.getTime()).length,
      failed: jobs.filter((j) => j.status === 'failed').length,
    };
  }, [jobs]);

  const counts = useMemo(() => ({
    active: stats.active,
    needs_review: stats.attention,
    done: jobs.filter((j) => DONE_STATUSES.includes(j.status)).length,
    failed: stats.failed,
    all: jobs.length,
  }), [jobs, stats]);

  const visible = useMemo(() => {
    let list: PrintJob[];
    switch (filter) {
      case 'active': list = jobs.filter((j) => ACTIVE_STATUSES.includes(j.status) && !queueById.get(j.jobId)?.isHeld); break;
      case 'needs_review': list = jobs.filter((j) => isReviewStatus(j.status)); break;
      case 'done': list = jobs.filter((j) => DONE_STATUSES.includes(j.status)); break;
      case 'failed': list = jobs.filter((j) => j.status === 'failed'); break;
      default: list = jobs;
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((j) =>
        (j.fileName ?? '').toLowerCase().includes(q)
        || (j.deviceName ?? '').toLowerCase().includes(q)
        || (j.devicePrinterName ?? '').toLowerCase().includes(q)
        || j.jobId.toLowerCase().includes(q));
    }
    return list;
  }, [jobs, filter, search, queueById]);

  const onlineDevices = devices.filter((d) => d.isOnline && d.isEnabled);
  const offlineDevices = devices.filter((d) => !(d.isOnline && d.isEnabled));

  // ── Operator resolution (unchanged semantics — final, never re-queues) ─
  const resolve = useCallback(
    async (job: PrintJob, outcome: 'completed' | 'failed') => {
      setResolvingId(job.jobId);
      setActionError(null);
      setActionOk(null);
      try {
        const r = await api.request<{ error?: { message?: string } }>(
          'POST',
          `/api/v1/shops/me/jobs/${job.jobId}/resolve`,
          { body: { outcome } },
        );
        if (r.status >= 400) {
          setActionError(
            r.data?.error?.message ??
              `Could not resolve (HTTP ${r.status}). The job may already have been resolved elsewhere.`,
          );
          return;
        }
        setActionOk(
          outcome === 'completed'
            ? `"${job.fileName ?? 'Job'}" recorded as printed.`
            : `"${job.fileName ?? 'Job'}" recorded as not printed.`,
        );
        await load({ silent: true });
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setResolvingId(null);
      }
    },
    [api, load],
  );

  // ── Queue actions (hold/release/urgent/toTop/reprint) ────────────────
  const queueAction = useCallback(
    async (job: PrintJob, action: 'hold' | 'release' | 'priority' | 'reprint' | 'toTop', priority?: 0 | 10) => {
      setActingId(job.jobId);
      setActionError(null);
      setActionOk(null);
      try {
        const r = await api.request<{ error?: { message?: string } }>(
          'POST',
          `/api/v1/shop/queue/${job.jobId}/action`,
          { body: { action, priority } },
        );
        if (r.status >= 400) {
          setActionError(r.data?.error?.message ?? `Queue action failed (HTTP ${r.status}).`);
          return;
        }
        const labels: Record<string, string> = {
          hold: 'held', release: 'released', reprint: 're-queued for printing',
          toTop: 'moved to the top of the queue',
          priority: priority === 10 ? 'marked urgent' : 'priority set to normal',
        };
        setActionOk(`"${job.fileName ?? 'Job'}" ${labels[action]}.`);
        await load({ silent: true });
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setActingId(null);
      }
    },
    [api, load],
  );

  const liveBadge = realtime.authed ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--success-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--success-text)]" title="Live updates connected — the board refreshes itself" aria-label="Live updates connected">
      <span className="relative flex size-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-current" /></span>
      Live
    </span>
  ) : realtime.connected ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-tint-text)]" title="Connecting live updates…">
      Connecting…
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--label-2)]" title="Live relay unreachable — refreshing every 20s" aria-label="Live updates offline, polling every 20 seconds">
      20s refresh
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <ShopPageHeader
        title="Print queue"
        description={
          <>
            The live board for everything printing now — device status, queue order and
            every outcome. Orders live at{' '}
            <Link href="/shop/orders" className="font-medium text-[var(--accent)]">
              Orders
            </Link>
            ; pair a shop PC at{' '}
            <Link href="/shop/devices" className="font-medium text-[var(--accent)]">
              Devices
            </Link>
            .
          </>
        }
        actions={liveBadge}
      />

      {/* ── Stats row ───────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-[var(--label-2)]">In flight</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--label)]">{stats.active}</p>
          <p className="text-xs text-[var(--label-2)]">queued + printing</p>
        </div>
        <button
          type="button"
          onClick={() => setFilter('needs_review')}
          className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--accent)]"
        >
          <p className="text-xs font-medium uppercase tracking-wide text-[var(--label-2)]">Needs attention</p>
          <p className={`mt-1 text-2xl font-semibold tabular-nums ${stats.attention > 0 ? 'text-[var(--warning-text)]' : 'text-[var(--label)]'}`}>{stats.attention}</p>
          <p className="text-xs text-[var(--label-2)]">unconfirmed outcomes</p>
        </button>
        <div className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-[var(--label-2)]">Done today</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--success-text)]">{stats.doneToday}</p>
          <p className="text-xs text-[var(--label-2)]">completed since midnight</p>
        </div>
        <button
          type="button"
          onClick={() => setFilter('failed')}
          className="rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--accent)]"
        >
          <p className="text-xs font-medium uppercase tracking-wide text-[var(--label-2)]">Failed</p>
          <p className={`mt-1 text-2xl font-semibold tabular-nums ${stats.failed > 0 ? 'text-[var(--danger-text)]' : 'text-[var(--label)]'}`}>{stats.failed}</p>
          <p className="text-xs text-[var(--label-2)]">needs a reprint</p>
        </button>
      </div>

      {/* ── Devices strip ───────────────────────────────────────────── */}
      <Group>
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--label)]">
            <MonitorCheck className="size-4" aria-hidden="true" /> Shop PCs
          </p>
          <Link href="/shop/devices" className="text-xs font-medium text-[var(--accent)]">
            Manage devices →
          </Link>
        </div>
        {devices.length === 0 ? (
          <p className="py-2 text-sm text-[var(--label-2)]">
            No shop PC paired yet. Pair the PrintEXE agent from{' '}
            <Link href="/shop/devices" className="font-medium text-[var(--accent)]">Devices</Link>{' '}
            so queued jobs print automatically.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {[...onlineDevices, ...offlineDevices].map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={`size-2 shrink-0 rounded-full ${d.isOnline && d.isEnabled ? 'bg-[var(--success-text)]' : 'bg-[var(--label-3)]'}`}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium text-[var(--label)]">{d.name}</span>
                  {d.printerName ? (
                    <span className="hidden truncate text-[var(--label-2)] sm:inline">· {d.printerName}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-xs text-[var(--label-2)]">
                  {d.isOnline && d.isEnabled
                    ? 'Online'
                    : d.isEnabled
                      ? `Last seen ${d.lastSeenAt ? timeAgoShort(d.lastSeenAt) : 'never'}`
                      : 'Disabled'}
                </span>
              </div>
            ))}
          </div>
        )}
      </Group>

      {error ? (
        <Group>
          <p className="text-sm text-[var(--danger-text)]" role="alert">{error}</p>
          <div className="mt-3">
            <TintedButton onClick={() => void load()}>Try again</TintedButton>
          </div>
        </Group>
      ) : null}
      {actionError ? (
        <Group>
          <p className="text-sm text-[var(--danger-text)]" role="alert">{actionError}</p>
        </Group>
      ) : null}
      {actionOk ? (
        <Group>
          <p className="text-sm text-[var(--success-text)]" role="status">{actionOk}</p>
        </Group>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl
          ariaLabel="Queue filter"
          value={filter}
          onChange={(v) => setFilter(v as Filter)}
          options={[
            { value: 'active', label: `Active ${counts.active}` },
            { value: 'needs_review', label: `Attention ${counts.needs_review}` },
            { value: 'done', label: `Done ${counts.done}` },
            { value: 'failed', label: `Failed ${counts.failed}` },
            { value: 'all', label: `All ${counts.all}` },
          ]}
        />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search file, device, job id…"
          aria-label="Search print jobs"
          className="h-9 w-full rounded-lg border border-[var(--hairline)] bg-[var(--surface)] px-3 text-sm text-[var(--label)] placeholder:text-[var(--label-3)] focus:border-[var(--accent)] focus:outline-none sm:w-64"
        />
      </div>

      <Group padding="rows">
        {loading ? (
          <div className="flex flex-col gap-3 py-3" role="status">
            <SkeletonSecondary />
            <SkeletonSecondary />
            <SkeletonSecondary />
          </div>
        ) : visible.length === 0 ? (
          <div className="px-1 py-4">
            <EmptyState
              icon={<Printer className="size-7" />}
              title={
                search.trim() ? 'No matching jobs'
                  : filter === 'active' ? 'Nothing printing right now'
                    : filter === 'needs_review' ? 'Nothing needs review'
                      : filter === 'failed' ? 'No failed jobs'
                        : 'No print jobs yet'
              }
              description={
                search.trim() ? 'Try a different search.'
                  : filter === 'active'
                    ? 'Paid orders queue here automatically and print on the paired shop PC.'
                    : 'Every print outcome is accounted for.'
              }
            />
          </div>
        ) : (
          <div className="max-h-[32rem] overflow-y-auto">
            {visible.map((j) => {
              const qTask = queueById.get(j.jobId);
              const isHeld = qTask?.isHeld ?? false;
              const isUrgent = (qTask?.priority ?? 0) >= 10;
              return (
              <div
                key={j.jobId}
                className={`flex flex-col gap-2 border-b border-[var(--hairline)] py-3 last:border-b-0 ${isHeld ? 'opacity-75' : ''}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-medium text-[var(--label)]">
                        {j.fileName ?? 'Unnamed file'}
                      </span>
                      {isUrgent ? (
                        <span className="shrink-0 rounded-full bg-[var(--warning-tint)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--warning-text)]">Urgent</span>
                      ) : null}
                      {isHeld ? (
                        <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--label-2)]">Held</span>
                      ) : null}
                    </span>
                    <span className="block text-sm text-[var(--label-2)]">
                      {j.devicePrinterName ?? j.deviceName ?? 'Waiting for a shop PC'}
                      {j.attempts > 1 ? ` · ${j.attempts} attempts` : ''} ·{' '}
                      {timeAgoShort(j.createdAt)}
                    </span>
                    {j.lastError ? (
                      <span className="mt-1 block text-sm text-[var(--danger-text)]">
                        Device reported: {j.lastError}
                      </span>
                    ) : null}
                    {j.status === 'uncertain' ? (
                      <span className="mt-1 block text-sm text-[var(--warning-text)]">
                        The device never reported back — the paper may or may not
                        have printed. Check the tray before recording the outcome.
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${
                      STATUS_TONE[j.status] ?? 'bg-[var(--fill)] text-[var(--label-2)]'
                    }`}
                    title={j.status}
                  >
                    {STATUS_LABEL[j.status] ?? j.status.replace(/_/g, ' ')}
                  </span>
                </div>

                {/* Operator resolution — final, never re-queues */}
                {isReviewStatus(j.status) ? (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <PrimaryButton
                      size="compact"
                      disabled={resolvingId === j.jobId}
                      onClick={() => void resolve(j, 'completed')}
                    >
                      <Check className="size-4" aria-hidden="true" />
                      {resolvingId === j.jobId ? 'Saving…' : 'It printed'}
                    </PrimaryButton>
                    <TintedButton
                      size="compact"
                      disabled={resolvingId === j.jobId}
                      onClick={() => void resolve(j, 'failed')}
                    >
                      <X className="size-4" aria-hidden="true" />
                      It did not print
                    </TintedButton>
                  </div>
                ) : null}

                {/* Queue controls — hold/release, urgent, order, reprint */}
                {!isReviewStatus(j.status) && j.status !== 'cancelled' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {isHeld ? (
                      <PrimaryButton
                        size="compact"
                        disabled={actingId === j.jobId}
                        onClick={() => void queueAction(j, 'release')}
                      >
                        <Play className="size-4" aria-hidden="true" /> Release
                      </PrimaryButton>
                    ) : (j.status === 'queued' || j.status === 'dispatched' || j.status === 'assigned') ? (
                      <>
                        <TintedButton
                          size="compact"
                          disabled={actingId === j.jobId}
                          onClick={() => void queueAction(j, 'priority', isUrgent ? 0 : 10)}
                          title={isUrgent ? 'Return this job to normal priority' : 'Print this job before everything else'}
                        >
                          <Zap className="size-4" aria-hidden="true" /> {isUrgent ? 'Normal' : 'Urgent'}
                        </TintedButton>
                        <TintedButton
                          size="compact"
                          disabled={actingId === j.jobId}
                          onClick={() => void queueAction(j, 'toTop')}
                          title="Move to the top of the queue"
                        >
                          <ArrowUpToLine className="size-4" aria-hidden="true" /> Top
                        </TintedButton>
                        <TintedButton
                          size="compact"
                          disabled={actingId === j.jobId}
                          onClick={() => void queueAction(j, 'hold')}
                          title="Hold this job until released"
                        >
                          <Pause className="size-4" aria-hidden="true" /> Hold
                        </TintedButton>
                      </>
                    ) : null}
                    {j.status === 'printing' || j.status === 'received' || j.status === 'spooled' ? (
                      <span className="text-xs text-[var(--label-2)]">On the printer — actions resume once it reports back.</span>
                    ) : null}
                    {j.status === 'failed' ? (
                      <PrimaryButton
                        size="compact"
                        disabled={actingId === j.jobId}
                        onClick={() => void queueAction(j, 'reprint')}
                      >
                        <RotateCcw className="size-4" aria-hidden="true" />
                        {actingId === j.jobId ? 'Re-queuing…' : 'Reprint'}
                      </PrimaryButton>
                    ) : null}
                    {j.status === 'completed' ? (
                      <TintedButton
                        size="compact"
                        disabled={actingId === j.jobId}
                        onClick={() => void queueAction(j, 'reprint')}
                        title="Send this job to the printer again"
                      >
                        <RotateCcw className="size-4" aria-hidden="true" /> Print again
                      </TintedButton>
                    ) : null}
                  </div>
                ) : null}
              </div>
              );
            })}
          </div>
        )}
      </Group>
      <p className="text-xs text-[var(--label-2)]">
        Resolving a review job is final — it never re-queues; reprint instead.
        Held jobs stay parked until you release them. Every queue action is
        audit-logged.
      </p>
    </div>
  );
}
