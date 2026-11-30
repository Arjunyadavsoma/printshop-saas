import { NextResponse } from 'next/server';
import { withRateLimit } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';

/**
 * GET /api/v1/shops/me/jobs?status=needs_review — shopkeeper-authed (JWT).
 *
 * Lists this shop's print jobs (most recent first, capped at 100) with their
 * file names. `?status=` filters by job status; the primary operator use is
 * `status=needs_review` — the website surface for uncertain physical
 * outcomes parked by devices (spec §6 invariant 10). Resolution itself is
 * POST /api/v1/shops/me/jobs/{jobId}/resolve.
 */
export const GET = withRateLimit('jobs-list', 60, 60, async (req): Promise<NextResponse> => {
  try {
    const header = req.headers.get('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return fail(toAppError(new AppError('Missing bearer token', 'UNAUTHORIZED', 401)));
    const container = getContainer();
    const claims = await container.auth.verifyAccessToken(token);
    if (!claims || (claims.role !== 'owner' && claims.role !== 'staff')) {
      return fail(toAppError(new AppError('Shopkeeper authentication required', 'UNAUTHORIZED', 401)));
    }
    const shopId = claims.shopId;
    if (!shopId) return fail(toAppError(new AppError('No shop scope on token', 'UNAUTHORIZED', 401)));

    const url = new URL(req.url);
    const status = url.searchParams.get('status');
    // Full TaskStatus set (state-machine.ts) — the list route returns
    // status verbatim, so filtering must accept every state the queue can
    // produce. `uncertain` was missing (Phase 10): the UI could not filter
    // to the operator-review states that need attention.
    const allowed = [
      'queued', 'dispatched', 'received', 'printing', 'spooled', 'printed',
      'completed', 'uncertain', 'failed', 'cancelled', 'needs_review', 'assigned',
    ];
    if (status && !allowed.includes(status)) {
      return fail(toAppError(new AppError(`Unknown job status filter '${status}'`, 'VALIDATION_ERROR', 400)));
    }

    const filter: Record<string, unknown> = { shopId };
    if (status) filter.status = status;
    const rows = await container.db.findMany<{
      id: string; fileId: string; status: string; attempts: number;
      lastError: string | null; startedAt: Date | null; completedAt: Date | null;
      createdAt: Date;
    }>('printJob', filter);
    const sorted = rows
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, 100);

    const jobs: Array<{
      jobId: string; fileId: string; fileName: string | null; status: string;
      attempts: number; lastError: string | null; startedAt: Date | null;
      completedAt: Date | null; createdAt: Date; queuedAt: Date | null;
      deviceId: string | null;
      deviceName: string | null; devicePrinterName: string | null;
    }> = [];
    for (const j of sorted) {
      const file = await container.db.findOne<{ id: string; originalFilename: string }>('printFile', { id: j.fileId });
      // Device + selected-printer context for the operator-resolution view
      // (Phase 3 §3: the operator reviews printer/delivery evidence).
      // deviceId is needed by the web dashboard to target per-job commands
      // (retry_job / cancel_job) at the owning device.
      const agentId = (j as { agentId?: string }).agentId;
      const agent = agentId
        ? await container.db.findOne<{ id: string; name: string; printerName: string | null }>('printAgent', { id: agentId })
        : null;
      jobs.push({
        jobId: j.id,
        fileId: j.fileId,
        fileName: file?.originalFilename ?? null,
        status: j.status,
        attempts: j.attempts,
        lastError: j.lastError,
        startedAt: j.startedAt,
        completedAt: j.completedAt,
        createdAt: j.createdAt,
        queuedAt: (j as { queuedAt?: Date }).queuedAt ?? null,
        deviceId: agentId ?? null,
        deviceName: agent?.name ?? null,
        devicePrinterName: agent?.printerName ?? null,
      });
    }
    return ok({ jobs, count: jobs.length });
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
