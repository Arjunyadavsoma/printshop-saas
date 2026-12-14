/**
 * Claim/lease service — atomic task claiming with optimistic concurrency.
 *
 * Rules:
 * - A MOBILE agent may CLAIM only while task is PENDING (queued) or HELD.
 * - Claim = atomic UPDATE with version check; exactly one claimer wins.
 * - Claim sets a lease (60s, renewed by 15s heartbeats).
 * - Lease expiry before PRINTED → status UNCERTAIN (never auto-retry).
 * - "Pull back from PC": allowed only if PC reports not-yet-started.
 */

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { AppError, NotFoundError, ForbiddenError } from '@platform/core/errors';
import { resolveDownloadUrl, DEVICE_DOWNLOAD_TTL_SECONDS } from '@/lib/api/download-url';

const LEASE_DURATION_MS = 60 * 1000; // 60 seconds
const LEASE_RENEW_MS = 60 * 1000; // extend by 60s on renewal

export interface ClaimResult {
  taskId: string;
  leaseExpiresAt: string;
  /** The job's post-claim version — status reports SHOULD send this as
   *  `claimVersion` so the server can reject stale reports after a lease
   *  takeover (C-4 in DEVICE_SYNC_ARCHITECTURE.md §8). */
  claimVersion: number;
  signedFileUrl: string;
  taskDetails: {
    kind: string | null;
    copies: number | null;
    colorMode: string | null;
    paperSize: string | null;
    duplex: boolean | null;
    taskPdfStorageKey: string | null;
  };
}

/**
 * Atomically claim a task for an agent (PC or MOBILE).
 * Uses optimistic concurrency: UPDATE ... WHERE version = expected.
 * Exactly one claimer wins — the version check guarantees it.
 *
 * Phase 7: the `executorKind` parameter (PC | MOBILE) is recorded on the
 * job's `lastExecutorKind` column for dispatch telemetry. The claim sets
 * `status: 'dispatched'` so the dispatcher gate (which excludes
 * `claimedByAgentId IS NOT NULL`) hides the job from other agents —
 * the exclusivity invariant that was missing for PC (gap G-3).
 *
 * S-5 fix (Phase 3 audit): `shopId` is now REQUIRED and enforced on the
 * lookup AND the atomic update — a device may only claim tasks belonging
 * to its own shop. Previously the task was fetched by id alone: a device
 * from shop A could claim shop B's task (and receive its 900 s presigned
 * document URL) just by knowing the taskId.
 */
export async function claimTask(
  taskId: string,
  agentId: string,
  agentShopId: string,
  executorKind: string = 'MOBILE',
): Promise<ClaimResult> {
  const db = getContainer().db;

  if (!agentShopId) {
    // Defensive: withDeviceAuth always resolves a shopId; a missing one here
    // means a code path bypassed it — refuse to claim unscoped.
    throw new ForbiddenError('Device has no shop scope — claim refused');
  }

  // Load the task — S-5: scoped to the claiming agent's shop (tenant isolation)
  const task = await db.findOne('PrintJob', { id: taskId, shopId: agentShopId });
  if (!task) throw new NotFoundError('Task not found');

  const t = task as Record<string, unknown>;
  const status = t.status as string;
  const isHeld = t.isHeld as boolean;
  const claimedBy = t.claimedByAgentId as string | null;
  const version = t.version as number;

  // Precondition: task must be queued or held
  if (status !== 'queued' && !(status === 'queued' && isHeld)) {
    if (status === 'dispatched' || status === 'printing') {
      throw new ForbiddenError('Task is already being printed on the Shop PC');
    }
    if (status === 'completed') {
      throw new ForbiddenError('Task is already printed');
    }
    throw new ForbiddenError(`Task status '${status}' cannot be claimed`);
  }

  // Already claimed?
  if (claimedBy && claimedBy !== agentId) {
    throw new ForbiddenError('Task is already claimed by another device');
  }

  // Atomic claim: UPDATE with version check (+ shopId — S-5 tenant scope)
  // This ensures exactly one winner if two agents race
  const leaseExpiresAt = new Date(Date.now() + LEASE_DURATION_MS);
  const updated = await db.update('PrintJob',
    { id: taskId, shopId: agentShopId, version },
    {
      claimedByAgentId: agentId,
      claimLeaseExpiresAt: leaseExpiresAt,
      version: version + 1,
      lastExecutorKind: executorKind,
      status: 'dispatched', // mark as dispatched so PC doesn't pick it up
    }
  );

  if (!updated || (Array.isArray(updated) && updated.length === 0)) {
    // Version mismatch — someone else won the race
    throw new ForbiddenError('Task was modified by another action. Refresh and try again.');
  }

  // Phase 4 (integration program) — the claim response's `signedFileUrl` used
  // to return the RAW storage key, which no client can GET. Return a real
  // presigned URL (900s TTL, same policy as the PC pending route), resolved
  // against APP_BASE_URL for relative dev-adapter URLs. Presign failure does
  // NOT abort the claim — the task is claimed; the client re-pulls the URL
  // from the pending payload on its next poll.
  const container = getContainer();
  const taskPdfKey = t.taskPdfStorageKey as string | null;
  let signedFileUrl = '';
  if (taskPdfKey) {
    try {
      const base = process.env.APP_BASE_URL ?? 'http://localhost:3000';
      const presigned = await container.storage.getPresignedDownloadUrl(taskPdfKey, DEVICE_DOWNLOAD_TTL_SECONDS);
      signedFileUrl = resolveDownloadUrl(presigned, base);
    } catch {
      signedFileUrl = ''; // best-effort — claim still valid
    }
  }

  // Audit
  try {
    await repos.audit.log({
      shopId: t.shopId as string,
      action: 'queue.claim',
      entityType: 'PrintJob',
      entityId: taskId,
      metadata: { agentId, version: version + 1 },
    });
  } catch { /* best-effort */ }

  return {
    taskId,
    leaseExpiresAt: leaseExpiresAt.toISOString(),
    claimVersion: version + 1, // the post-claim version — status reports carry this for stale rejection (C-4)
    signedFileUrl,
    taskDetails: {
      kind: (t.kind as string) ?? null,
      copies: (t.copies as number) ?? null,
      colorMode: (t.colorMode as string) ?? null,
      paperSize: (t.paperSize as string) ?? null,
      duplex: (t.duplex as boolean) ?? null,
      taskPdfStorageKey: taskPdfKey,
    },
  };
}

/**
 * Renew the claim lease (called by the mobile agent every 15s while printing).
 *
 * Phase 7 — CRASH-RECOVERY HARDENING.
 * A stale heartbeat (device crashed, came back, retried its in-flight renew)
 * MUST NOT resurrect an 'uncertain'/'completed'/'failed' task. Two guards:
 *
 *   1. STATUS guard — the task must still be in an actively-printing state
 *      ('dispatched' or 'printing'). A task the lease-expiry sweep already
 *      moved to 'uncertain' is terminal-ish (operator review) and a renew
 *      on it is rejected, not silently applied.
 *   2. VERSION guard — the atomic UPDATE matches on (id, version,
 *      claimedByAgentId). If 0 rows match, the task state moved on (another
 *      action incremented version) and this renew is a no-op → the caller
 *      gets an explicit `stale: true` instead of silently overwriting newer
 *      state. This is the "heartbeat updates cannot overwrite newer task
 *      states" invariant.
 *
 * `claimedByAgentId` is deliberately NOT cleared by the lease-expiry sweep
 * (it stays for the audit trail), so the status+version guards are what
 * actually prevent a stale renew from matching a swept row.
 */
export async function renewLease(
  taskId: string,
  agentId: string,
): Promise<{ leaseExpiresAt: string; stale?: boolean; reason?: string }> {
  const db = getContainer().db;
  const task = await db.findOne('PrintJob', { id: taskId });
  if (!task) throw new NotFoundError('Task not found');

  const t = task as Record<string, unknown>;
  const status = t.status as string;
  const version = t.version as number;

  if (t.claimedByAgentId !== agentId) {
    throw new ForbiddenError('Only the claiming agent can renew the lease');
  }

  // STATUS guard — only actively-dispatched/printing tasks are renewable.
  // 'uncertain'/'completed'/'failed'/'queued'(released) are NOT.
  if (status !== 'dispatched' && status !== 'printing') {
    return {
      leaseExpiresAt: (t.claimLeaseExpiresAt as Date)?.toISOString?.() ?? new Date(0).toISOString(),
      stale: true,
      reason: `task is '${status}' — lease no longer renewable (state moved on; heartbeat not applied)`,
    };
  }

  // VERSION guard — atomic conditional update. If 0 rows match, a newer
  // write beat this heartbeat; do NOT overwrite it.
  const newExpiry = new Date(Date.now() + LEASE_RENEW_MS);
  const updated = await db.update(
    'PrintJob',
    { id: taskId, version, claimedByAgentId: agentId },
    { claimLeaseExpiresAt: newExpiry },
  );

  if (!updated || (Array.isArray(updated) && updated.length === 0)) {
    return {
      leaseExpiresAt: newExpiry.toISOString(),
      stale: true,
      reason: 'task version changed — a newer state write preceded this heartbeat; renew absorbed as no-op',
    };
  }

  return { leaseExpiresAt: newExpiry.toISOString() };
}

/**
 * Release the claim — return the task to the queue.
 *
 * Phase 7 — STATUS guard: only an actively-dispatched/printing task may be
 * released back to 'queued'. Releasing an 'uncertain'/'completed'/'failed'
 * task would resurrect/requeue a terminal state (e.g. requeue a job whose
 * physical outcome is unknown → possible double-print). Releasing from
 * 'queued' is a no-op. The release is atomic on (id, version, claimedByAgentId)
 * so a concurrent state change wins and the release is rejected honestly.
 */
export async function releaseClaim(taskId: string, agentId: string): Promise<void> {
  const db = getContainer().db;
  const task = await db.findOne('PrintJob', { id: taskId });
  if (!task) throw new NotFoundError('Task not found');

  const t = task as Record<string, unknown>;
  const status = t.status as string;
  const version = t.version as number;

  if (t.claimedByAgentId !== agentId) {
    throw new ForbiddenError('Only the claiming agent can release the claim');
  }

  // STATUS guard — only actively-dispatched/printing may return to queue.
  if (status !== 'dispatched' && status !== 'printing') {
    throw new ForbiddenError(
      `Task is '${status}' — cannot release a non-active task back to the queue (would resurrect a terminal/uncertain state)`,
    );
  }

  const updated = await db.update(
    'PrintJob',
    { id: taskId, version, claimedByAgentId: agentId },
    {
      claimedByAgentId: null,
      claimLeaseExpiresAt: null,
      status: 'queued', // back to queue
      version: version + 1,
    },
  );

  if (!updated || (Array.isArray(updated) && updated.length === 0)) {
    // A newer state write preceded this release — the task already moved.
    // Surface honestly instead of forcing a write.
    throw new ForbiddenError('Task version changed before release — refresh and try again');
  }

  try {
    await repos.audit.log({
      shopId: t.shopId as string,
      action: 'queue.release',
      entityType: 'PrintJob',
      entityId: taskId,
      metadata: { agentId },
    });
  } catch { /* best-effort */ }
}

/**
 * Check for expired leases — called by a cron job.
 * If a lease expired without a PRINTED status → set UNCERTAIN.
 * NEVER auto-retries.
 */
export async function checkLeaseExpiry(): Promise<number> {
  const db = getContainer().db;
  const now = new Date();

  // Find tasks where lease expired and status is not completed
  const tasks = await db.findMany('PrintJob', {
    claimLeaseExpiresAt: { lt: now },
    status: { in: ['dispatched', 'printing'] },
  });

  let count = 0;
  for (const task of tasks) {
    const t = task as Record<string, unknown>;
    await db.update('PrintJob', { id: t.id }, {
      status: 'uncertain',
      lastError: 'Lease expired without print confirmation',
      version: (t.version as number) + 1,
    });
    count++;

    try {
      await repos.audit.log({
        shopId: t.shopId as string,
        action: 'queue.lease_expired',
        entityType: 'PrintJob',
        entityId: t.id as string,
        metadata: { agentId: t.claimedByAgentId },
      });
    } catch { /* best-effort */ }
  }

  return count;
}

/**
 * Reconcile stale devices — mark devices whose last heartbeat is older than
 * the staleness threshold as offline. Does NOT touch their tasks (the
 * lease-expiry sweep handles task recovery). Detects disconnected devices
 * and stale device sessions so the dispatcher gate + dashboard presence are
 * honest.
 *
 * Phase 7 — "detect disconnected devices / stale device sessions".
 *
 * @returns the count of devices flipped offline by this sweep.
 */
export async function reconcileStaleDevices(
  staleAfterMs = DEVICE_STALE_MS,
): Promise<number> {
  const db = getContainer().db;
  const cutoff = new Date(Date.now() - staleAfterMs);

  // Devices marked online whose last heartbeat predates the cutoff.
  const agents = await db.findMany('PrintAgent', {
    isOnline: true,
    lastSeenAt: { lt: cutoff },
  });

  let count = 0;
  for (const agent of agents) {
    const a = agent as Record<string, unknown>;
    await db.update('PrintAgent', { id: a.id }, { isOnline: false });
    count++;
    try {
      await repos.audit.log({
        shopId: a.shopId as string,
        action: 'device.stale_offline',
        entityType: 'PrintAgent',
        entityId: a.id as string,
        metadata: { lastSeenAt: (a.lastSeenAt as Date)?.toISOString?.() ?? null, cutoff: cutoff.toISOString() },
      });
    } catch { /* best-effort */ }
  }

  return count;
}

/**
 * Unified queue + device reconciliation — safe to call from cron, startup,
 * or an API trigger. Runs:
 *   1. `checkLeaseExpiry` — expired mobile-claim leases → 'uncertain' (never auto-retried).
 *   2. `reconcileStaleDevices` — stale heartbeats → offline.
 *
 * Idempotent: repeated invocation finds nothing to do (uncertain/offline
 * rows fall outside both filters). Consistent across restart, cron, and API.
 *
 * Phase 7 — "make recovery behavior consistent across restart, cron, and API execution".
 */
export async function reconcileQueue(): Promise<{
  expiredLeases: number;
  staleDevices: number;
  timestamp: string;
}> {
  const expiredLeases = await checkLeaseExpiry();
  const staleDevices = await reconcileStaleDevices();
  return {
    expiredLeases,
    staleDevices,
    timestamp: new Date().toISOString(),
  };
}

/** A device is considered stale (likely disconnected) if no heartbeat for this long. */
export const DEVICE_STALE_MS = 90 * 1000; // 90s — 3× the 15s heartbeat cadence
