import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok, fail } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { shopChannel } from '@platform/core/interfaces';
import { getDispatchableTasks } from '@/lib/dispatch/dispatcher-gate';
import { resolveDownloadUrl } from '@/lib/api/download-url';

interface PendingJob {
  jobId: string;
  fileId: string;
  orderId: string;
  filename: string;
  downloadUrl: string;
  copies: number;
  colorMode: string;
  duplex: boolean;
  paperSize: string;
  pageRange: string | null;
  /** CL-039: the job's target printer (null = planner picks at claim). */
  printerId: string | null;
  /** B-010: server-side SHA-256 hex for pre-print verification (null when unavailable). */
  pdfSha256: string | null;
  // ── v1.2 task-aware fields (additive — contract v1.2) ──
  /** The TRUTHFUL print settings for planner-built tasks (studio orders).
   *  The file-level fields above remain for legacy companions and jobs
   *  built by the legacy enqueueFilePrint path; a v1.2 companion PREFERS
   *  this object when non-null. */
  task: TaskInfo | null;
  /** Presigned URL (900s) for the IMPOSED task PDF (duplex/n-up already
   *  applied). Prefer over downloadUrl when non-null; verify against
   *  taskPdfSha256 (NOT pdfSha256 — that hashes the original bytes). */
  taskDownloadUrl: string | null;
  /** SHA-256 hex of the imposed task PDF bytes (null when not computed). */
  taskPdfSha256: string | null;
}

/** Task-level print settings (contract v1.2). */
interface TaskInfo {
  /** color_set | bw_set | full */
  kind: string | null;
  copies: number | null;
  colorMode: string | null;
  paperSize: string | null;
  duplex: boolean | null;
  sheetCount: number | null;
  pagesPerSheet: number | null;
  setLabel: string | null;
  /** The original page numbers inside this task (derived from sourcePages). */
  pageRange: string | null;
}

/** Format sorted page numbers as a compact range string ("1-3,5"). */
function formatPages(pages: number[]): string {
  const sorted = [...pages].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    const p = sorted[i];
    if (p !== prev + 1) {
      parts.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = p;
    }
    prev = p;
  }
  return parts.join(',');
}

/** Machine-readable per-job failure record (Phase 3 §4 / P2-1). */
interface FailedJob {
  jobId: string;
  fileId: string | null;
  /** One of: DOCUMENT_MISSING | JOB_INVALID | STORAGE_UNAVAILABLE */
  code: string;
  /** Operator/device-actionable message — NEVER provider internals. */
  message: string;
}

const logger = () => getContainer().logger;

/**
 * GET /api/v1/agents/jobs/pending — device-token-authed. Returns queued jobs
 * for the agent's shop, each with a presigned download URL + print settings.
 * The agent claims a job by POSTing /agents/jobs/:id/status {status:'printing'}.
 *
 * PHASE 3 (P2-1) — the endpoint no longer 500s (or silently returns an empty
 * list) when storage presigning fails. Every job is prepared independently:
 *   - a job whose document cannot be presigned is reported in `failedJobs`
 *     with a machine-readable code, and is NOT marked consumed — it stays
 *     queued and will be offered again once storage recovers;
 *   - jobs that prepared fine are still returned (one unavailable document
 *     does not corrupt unrelated jobs);
 *   - if NO job could be prepared but queued jobs exist, the response is a
 *     documented 503 envelope with code STORAGE_UNAVAILABLE so the device
 *     can back off and retry instead of seeing a fake "nothing to do".
 * Provider error details go to the server log only — never in the response.
 */
export const GET = withDeviceAuth(async (_req, _ctx, { agent, shopId }) => {
  const container = getContainer();

  // ── CL-039: the pending poll is the PC dispatch surface. Mobile
  // executors use the claim protocol (POST /agents/jobs/:id/claim) — a
  // mobile token polling the PC queue is a policy violation, not an
  // empty queue (audit acceptance: mobile pending → 403).
  if ((agent.kind ?? 'PC') === 'MOBILE') {
    return fail(new AppError(
      'MOBILE_USES_CLAIM_PROTOCOL: mobile executors claim tasks via POST /api/v1/agents/jobs/:id/claim, not the PC pending poll.',
      'MOBILE_USES_CLAIM_PROTOCOL',
      403,
    ));
  }

  // Dispatcher gate: only AUTO tasks that are not held, not already claimed,
  // and whose target printer has a WINDOWS_QUEUE path from a live PC agent.
  // Tasks parked by the shopkeeper or claimed by a mobile agent are silently
  // excluded — old PrintEXE builds see no change in the response shape.
  // CL-039: the gate is scoped to THIS agent — its own printer paths make a
  // printer dispatchable; jobs for printers on OTHER PCs are excluded.
  const queued = await getDispatchableTasks(shopId, 10, agent.id);
  const base = process.env.APP_BASE_URL ?? 'http://localhost:3000';
  const jobs: PendingJob[] = [];
  const failedJobs: FailedJob[] = [];

  for (const j of queued) {
    // The job is already shop-scoped via findQueuedByShop; look the file up by id.
    const file = await container.db.findOne<{ id: string; orderId: string; originalFilename: string; storageKey: string; copies: number; colorMode: string; duplex: boolean; paperSize: string; pageRange: string | null; sha256: string | null }>('printFile', { id: j.fileId });
    if (!file) {
      // The document row is gone; the job cannot ever be delivered in this
      // form. Report it (never silently skipped) — the shopkeeper sees the
      // document-missing job in the print-jobs view and can resolve it.
      failedJobs.push({
        jobId: j.id,
        fileId: j.fileId,
        code: 'DOCUMENT_MISSING',
        message: 'The document for this job no longer exists. Ask the shop operator to resolve the job.',
      });
      continue;
    }
    if (!file.storageKey) {
      failedJobs.push({
        jobId: j.id,
        fileId: file.id,
        code: 'JOB_INVALID',
        message: 'The document for this job has no stored file to download.',
      });
      continue;
    }
    try {
      const downloadUrl = resolveDownloadUrl(
        await container.storage.getPresignedDownloadUrl(file.storageKey, 900),
        base,
      );
      // ── v1.2 task-aware payload: expose the job row's TRUTHFUL settings and
      // the imposed task PDF (additive — legacy companions ignore these). ──
      const hasTaskLevel =
        j.kind != null || j.copies != null || j.colorMode != null ||
        j.paperSize != null || j.duplex != null;
      const task: TaskInfo | null = hasTaskLevel
        ? {
            kind: j.kind ?? null,
            copies: j.copies ?? null,
            colorMode: j.colorMode ?? null,
            paperSize: j.paperSize ?? null,
            duplex: j.duplex ?? null,
            sheetCount: j.sheetCount ?? null,
            pagesPerSheet: j.pagesPerSheet ?? null,
            setLabel: j.setLabel ?? null,
            pageRange: Array.isArray(j.sourcePages) ? formatPages(j.sourcePages as number[]) : null,
          }
        : null;
      let taskDownloadUrl: string | null = null;
      if (j.taskPdfStorageKey) {
        try {
          taskDownloadUrl = resolveDownloadUrl(
            await container.storage.getPresignedDownloadUrl(j.taskPdfStorageKey, 900),
            base,
          );
        } catch {
          // Task-PDF presign failed: leave null — the companion falls back to
          // the original downloadUrl (degraded fidelity, still functional;
          // the original presign above already succeeded).
        }
      }
      jobs.push({
        jobId: j.id,
        fileId: file.id,
        orderId: file.orderId,
        filename: file.originalFilename,
        downloadUrl,
        copies: file.copies,
        colorMode: file.colorMode,
        duplex: file.duplex,
        paperSize: file.paperSize,
        pageRange: file.pageRange,
        // CL-039: the job's target printer identity rides in the payload so
        // the companion can refuse/flag a job whose printer it no longer has
        // (additive — legacy companions ignore it).
        printerId: j.printerId ?? null,
        // B-010: server-side SHA-256 (null when the storage adapter can't
        // expose bytes) so the companion verifies the download BEFORE printing.
        pdfSha256: file.sha256 ?? null,
        task,
        taskDownloadUrl,
        taskPdfSha256: j.taskPdfSha256 ?? null,
      });
    } catch (cause) {
      // Presign failure: storage misconfiguration, expired/invalid provider
      // credentials, provider outage, or a missing object. The internal
      // cause is logged server-side only; the response carries a stable,
      // machine-readable code with NO provider details.
      logger().error('agents/jobs/pending: presign failed — job left queued for retry', {
        jobId: j.id,
        fileId: file.id,
        storageProvider: process.env.STORAGE_PROVIDER ?? 'unset',
        error: cause instanceof Error ? cause.message : String(cause),
      });
      failedJobs.push({
        jobId: j.id,
        fileId: file.id,
        code: 'STORAGE_UNAVAILABLE',
        message: 'The document store is temporarily unavailable — this job stays queued and will be offered again.',
      });
    }
  }

  // Presence ping so the dashboard sees the agent polling.
  void container.realtime.publish(shopChannel(shopId), 'agent.heartbeat', { agentId: agent.id }).catch(() => {});

  const storageUnavailable = failedJobs.some((f) => f.code === 'STORAGE_UNAVAILABLE');
  if (jobs.length === 0 && failedJobs.length > 0 && storageUnavailable) {
    // Every queued job failed to prepare for a STORAGE reason: do NOT pretend
    // the queue is empty. 503 + STORAGE_UNAVAILABLE is safe to retry with
    // backoff. The per-job failure records ride in error.details — no
    // provider internals. (Document-missing / job-invalid failures return
    // 200 with failedJobs below: the queue itself is healthy, the individual
    // jobs are permanently undeliverable until an operator resolves them.)
    return fail(new AppError(
      `${failedJobs.length} queued job(s) could not be prepared — storage unavailable`,
      'STORAGE_UNAVAILABLE',
      503,
      { jobs, failedJobs, agentId: agent.id, retryable: true },
    ));
  }
  return ok({ jobs, failedJobs, agentId: agent.id });
});
