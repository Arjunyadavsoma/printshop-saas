import { z } from 'zod';
import { NextResponse } from 'next/server';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { NotFoundError, AppError } from '@platform/core/errors';
import { shopChannel } from '@platform/core/interfaces';

const StatusSchema = z.object({
  // 'uncertain' is the queue-v2 spelling of an unknown physical outcome
  // (the lease-expiry sweep and the task state machine already use it);
  // 'needs_review' is the PrintEXE PC-agent spelling. Both park the job for
  // operator resolution — see the branch below.
  status: z.enum(['printing', 'completed', 'failed', 'needs_review', 'uncertain']),
  lastError: z.string().max(500).optional(),
  printerName: z.string().max(200).optional(),
  // ── Mobile executor / queue v2 (additive; old clients keep working) ──
  /** The 1-based attempt number this status report refers to. Used by the
   *  idempotency guard: a duplicate (taskId, attempt) report with the same
   *  status is a no-op. Without this, a retried HTTP request from a wedged
   *  mobile app could double-count a state transition. */
  attempt: z.number().int().min(1).optional(),
  /** The IPP job id assigned by the printer (for cross-reference with the
   *  printer's own job panel). Stored on the audit log only — not on the
   *  PrintJob row (the column doesn't exist; we don't want to migrate). */
  ippJobId: z.string().max(120).optional(),
  /** Free-form detail — a stack trace, an IPP status message, a paper jam
   *  description. Stored on the audit log; never auto-retried. */
  detail: z.string().max(2000).optional(),
  /** Queue-v2 claim receipt: the post-claim version number returned by
   *  POST /agents/jobs/:id/claim. When present, the failed transition binds
   * to it — a stale report (the job moved on after this claim) affects 0
   * rows and is rejected instead of overwriting newer state (C-4/CL-034). */
  claimVersion: z.number().int().min(1).optional(),
});

/**
 * POST /api/v1/agents/jobs/:id/status — device-token-authed. The agent reports
 * a status transition (queued→printing→completed|failed|needs_review|
 * uncertain). Enforces the state machine; updates the PrintJob + File;
 * publishes realtime events so the dashboard updates live. First-claim-wins:
 * a transition that isn't allowed (e.g. an agent claiming a job another
 * agent already claimed) returns 409.
 *
 * `needs_review` is reported by PrintEXE when a job was submitted to the
 * Windows spooler but its physical outcome could not be established (spooler
 * timeout, crash mid-print, ambiguous recovery). `uncertain` is the same
 * semantic in the queue-v2 vocabulary (mobile executor, lease-expiry sweep,
 * task state machine) — agents that report it are accepted and parked the
 * same way; the status value is stored verbatim so the shop console's
 * existing 'uncertain' surfaces (REVIEW_JOB_STATUSES on the dashboard, the
 * queue's 'Needs you' label, POST /shops/me/jobs/:jobId/resolve which
 * accepts both) render 'needs review' for it.
 * The job leaves the printable
 * queue and waits for operator resolution on the website; the operator's
 * decision is reported back as `completed` or `failed`. This keeps the
 * dashboard honest: paper may or may not have come out — the backend never
 * silently retries or claims success for an uncertain job.
 */
export const POST = withDeviceAuth<{ id: string }>(async (req, ctx, { agent, shopId }) => {
  try {
    const { id } = await ctx.params;
    const body = StatusSchema.parse(await req.json());
    const job = await repos.printJobs.findByIdAndShop(id, shopId);
    if (!job) throw new NotFoundError('Job not found');

    const now = new Date();
    const container = getContainer();
    const channel = shopChannel(shopId);

    // ── Idempotency guard for v2 mobile agents ──
    // If the agent sends `attempt`, dedupe on (taskId, attempt, status):
    // a retried HTTP request (e.g. the app crashed mid-flight and retried)
    // is silently absorbed so a single physical event isn't double-counted.
    // PC agents that don't send `attempt` skip this guard (legacy flow).
    if (body.attempt !== undefined) {
      const idemKey = `job:status:${id}:${body.attempt}:${body.status}`;
      const existing = await container.cache.get(idemKey);
      if (existing) {
        return ok({ jobId: id, status: body.status, applied: false, idempotent: true, reason: 'duplicate (taskId, attempt, status) report — already applied' });
      }
      // Reserve the key for 24h — long enough to absorb retries but short
      // enough that a legitimate same-attempt re-print (different attempt
      // number) still goes through.
      await container.cache.set(idemKey, new Date().toISOString(), 24 * 60 * 60);
    }

    if (body.status === 'printing') {
      // ATOMIC CLAIM: conditional update WHERE id AND status='queued'.
      // Only one concurrent agent's update will affect a row; the loser
      // gets an empty result → skipped. This is atomic at the DB level
      // (UPDATE ... WHERE id=? AND status='queued' — row-level locking).
      let claimed = await container.db.update(
        'printJob',
        { id, shopId, status: 'queued' },
        { status: 'printing', agentId: agent.id, startedAt: now },
      );
      if (claimed.length === 0) {
        // ── CL-037: lease-protocol jobs (claimed via POST /jobs/:id/claim)
        // sit in 'dispatched' with claimedByAgentId set. The lease holder
        // reporting printing is a legitimate transition — previously it was
        // silently SKIPPED (the documented queue-v2 dead-end: a lease claim
        // could never complete a job). Ownership: ONLY the lease holder.
        claimed = await container.db.update(
          'printJob',
          { id, shopId, status: 'dispatched', claimedByAgentId: agent.id },
          { status: 'printing', agentId: agent.id, startedAt: now },
        );
      }
      if (claimed.length === 0) {
        // Distinguish crash-leftover from a live multi-device race loss: the
        // job row records WHO claimed it (job.agentId). If it was THIS agent
        // in a previous process run, the physical outcome is unknown (crash
        // recovery — PrintEXE parks the job locally and reports
        // needs_review). If it was a different agent, that device is actively
        // printing — the loser simply cancels its local copy.
        const reason = job.agentId === agent.id
          ? `job is 'printing' — claimed by this device in a previous session (crash recovery: outcome unknown, do not reprint)`
          : `job is 'printing' — already claimed by another agent`;
        return ok({ jobId: id, skipped: true, reason });
      }
      await repos.files.update(job.fileId, { status: 'printing' });
      await publish(channel, 'job.printing', { jobId: id, fileId: job.fileId });
    } else if (body.status === 'completed') {
      // Idempotent: conditional update WHERE id AND status='printing'.
      // If the job is already 'completed' (duplicate ack), this is a no-op.
      let updated = await container.db.update(
        'printJob',
        { id, shopId, status: 'printing' },
        { status: 'completed', completedAt: now },
      );
      // ── CL-037: a lease-protocol job that went straight from claim
      // (dispatched) to completion reports here — the lease holder only.
      // (A device that skipped the printing report still holds the lease;
      // ownership is claimedByAgentId, NOT agentId.)
      if (updated.length === 0 && job.claimedByAgentId === agent.id) {
        updated = await container.db.update(
          'printJob',
          { id, shopId, status: 'dispatched', claimedByAgentId: agent.id },
          { status: 'completed', completedAt: now },
        );
      }
      if (updated.length === 0) {
        // Operator resolution path: a job parked in needs_review (uncertain
        // physical outcome) can be confirmed completed by the device after
        // the operator marks it resolved locally. The same path applies to a
        // job parked as 'uncertain' — the queue-v2 spelling of the same state
        // (the website-side resolve endpoint accepts both spellings too).
        updated = await container.db.update(
          'printJob',
          { id, shopId, status: 'needs_review' },
          { status: 'completed', completedAt: now },
        );
      }
      if (updated.length === 0) {
        updated = await container.db.update(
          'printJob',
          { id, shopId, status: 'uncertain' },
          { status: 'completed', completedAt: now },
        );
      }
      if (updated.length === 0) {
        return ok({ jobId: id, skipped: true, reason: `job is '${job.status}' — not in 'printing', 'needs_review' or 'uncertain' state (duplicate ack or already completed)` });
      }
      await repos.files.update(job.fileId, { status: 'completed', printedAt: now });
      await publish(channel, 'job.completed', { jobId: id, fileId: job.fileId });
      await maybeMarkOrderReady(job.fileId, shopId, channel);
    } else if (body.status === 'needs_review' || body.status === 'uncertain') {
      // Uncertain physical outcome (either spelling). Allowed from 'printing'
      // (claimed but the spooler result could not be established) or from
      // 'queued' (the device knows the paper state is unknown before a claim
      // completes — e.g. crash recovery). Both transitions are conditional so
      // a concurrent state change wins and we return skipped honestly.
      // The stored status value is the reported one: 'needs_review' (PrintEXE
      // vocabulary) and 'uncertain' (queue-v2 vocabulary — the lease-expiry
      // sweep, the task state machine and the resolve endpoint already use
      // it) are both terminal for the queue, never auto-retried, and both
      // render through the shop console's 'needs review' surfaces.
      let updated = await container.db.update(
        'printJob',
        { id, shopId, status: 'printing' },
        { status: body.status, lastError: body.lastError ?? null },
      );
      if (updated.length === 0) {
        updated = await container.db.update(
          'printJob',
          { id, shopId, status: 'queued' },
          { status: body.status, lastError: body.lastError ?? null },
        );
      }
      if (updated.length === 0) {
        return ok({ jobId: id, skipped: true, reason: `job is '${job.status}' — ${body.status} only applies to 'printing' or 'queued' jobs` });
      }
      // NOTE: the FILE's status is deliberately NOT changed here. The device
      // path previously wrote file.status='needs_review', which collides with
      // the shop/customer UIs' meaning of the same value on files ("needs a
      // page count before pricing") — a paid, already-priced file parked by
      // the device appeared in those panels and could not be resolved there.
      // The file stays 'printing' (set at claim time); the JOB row carries
      // needs_review, which is what the devices page and job state machine
      // use. The operator-resolution endpoint (POST /shops/me/jobs/{id}/resolve)
      // moves both job and file when a human decides the outcome.
      await publish(channel, 'job.needs_review', {
        jobId: id,
        fileId: job.fileId,
        error: body.lastError,
      });
      if (body.status === 'uncertain') {
        // Also emit the queue-v2 spelling so consumers that distinguish the
        // vocabularies observe it; existing dashboards listen to
        // job.needs_review above and refresh identically (both states mean
        // "outcome unknown — operator review").
        await publish(channel, 'job.uncertain', {
          jobId: id,
          fileId: job.fileId,
          error: body.lastError,
        });
      }
    } else if (body.status === 'failed') {
      // ── CL-034 fix: conditional, ownership- and version-checked failure ──
      // The old code did an UNCONDITIONAL update: any shop device could flip
      // ANY job — completed, cancelled, uncertain, needs_review — to
      // 'failed', `attempts` was incremented from a stale read (concurrent
      // reports lost increments), and the file was marked failed with no
      // state check. Now:
      //   1. Ownership — a job claimed by ANOTHER device cannot be failed
      //      here (agentId / claimedByAgentId binding).
      //   2. Conditional transition — only from an active state ('printing'
      //      or 'dispatched'); terminal states are immutable via this
      //      route → 409, state unchanged.
      //   3. Version guard — the atomic update matches the version the
      //      client's claim receipt carries (claimVersion) or the freshly
      //      loaded row version, so a concurrent mutation wins and the
      //      stale report is rejected honestly.
      //   4. `attempts` is incremented ATOMICALLY inside the UPDATE
      //      (Prisma { increment: 1 }) — concurrent failed reports
      //      increment exactly once.
      if (
        (job.agentId && job.agentId !== agent.id) ||
        (job.claimedByAgentId && job.claimedByAgentId !== agent.id)
      ) {
        throw new AppError(
          `JOB_NOT_OWNER: job is claimed by another device — only the claiming device can report it failed.`,
          'JOB_NOT_OWNER',
          409,
        );
      }
      const versionGuard = body.claimVersion ?? job.version;
      const failedPatch = {
        status: 'failed' as const,
        lastError: body.lastError ?? null,
        attempts: { increment: 1 },
        completedAt: null,
      };
      let updated = await container.db.update(
        'printJob',
        { id, shopId, status: 'printing', version: versionGuard },
        failedPatch,
      );
      if (updated.length === 0) {
        updated = await container.db.update(
          'printJob',
          { id, shopId, status: 'dispatched', version: versionGuard },
          failedPatch,
        );
      }
      if (updated.length === 0) {
        // Terminal or otherwise non-active — state unchanged, honest 409.
        throw new AppError(
          `JOB_STATE_CONFLICT: job is '${job.status}' — 'failed' only applies to 'printing' or 'dispatched' jobs (terminal states are immutable).`,
          'JOB_STATE_CONFLICT',
          409,
        );
      }
      await repos.files.update(job.fileId, { status: 'failed' });
      await publish(channel, 'job.failed', { jobId: id, fileId: job.fileId, error: body.lastError });
    }

    if (body.printerName) await repos.printAgents.update(agent.id, { printerName: body.printerName });

    // Audit (best-effort) — captures the new v2 fields (attempt, ippJobId,
    // detail) so the shopkeeper has a forensic trail when reviewing an
    // uncertain/failed task.
    try {
      await container.db.insert('auditLog', {
        id: crypto.randomUUID(),
        shopId,
        userId: null,
        action: 'job.status',
        entityType: 'PrintJob',
        entityId: id,
        metadata: JSON.stringify({
          agentId: agent.id,
          status: body.status,
          attempt: body.attempt ?? null,
          ippJobId: body.ippJobId ?? null,
          detail: body.detail ?? null,
          lastError: body.lastError ?? null,
        }),
        ip: req.headers.get('x-forwarded-for') || null,
        createdAt: now,
      });
    } catch {
      // best-effort
    }

    // ── CL-037: status-as-claim deprecation signal ──
    // A POST {status:'printing'} against a QUEUED job is the LEGACY claim
    // path. It still works (old PrintEXE builds depend on it), but every
    // such response carries the standard deprecation signalling pointing at
    // the lease protocol (POST /agents/jobs/:id/claim) that should be used
    // instead — the two systems now interoperate (see the dispatched
    // transitions above), and the claim protocol is the survivor.
    const res = ok({ jobId: id, status: body.status, applied: true });
    if (body.status === 'printing' && job.status === 'queued') {
      try {
        res.headers.set('Deprecation', 'true');
        res.headers.set('Sunset', 'Sun, 01 Mar 2027 00:00:00 GMT');
        res.headers.set('Link', '</api/v1/agents/jobs/{id}/claim>; rel="successor-version"');
      } catch { /* header mutation must never break the response */ }
    }
    return res;
  } catch (cause) {
    return fail(toAppError(cause));
  }
});

async function publish(channel: string, event: string, payload: unknown): Promise<void> {
  try { await getContainer().realtime.publish(channel, event, payload); } catch { /* best-effort */ }
}

async function maybeMarkOrderReady(fileId: string, shopId: string, channel: string): Promise<void> {
  void shopId;
  const file = await getContainer().db.findOne<{ id: string; orderId: string }>('printFile', { id: fileId });
  if (!file) return;
  const siblings = await repos.files.findByOrder(file.orderId);
  if (siblings.length > 0 && siblings.every((f) => f.status === 'completed')) {
    await repos.orders.update(file.orderId, { status: 'ready' });
    await publish(channel, 'order.ready', { orderId: file.orderId });
  }
}
