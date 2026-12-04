import { db } from '@/lib/db';
import { fail, handle, ok } from '@/lib/console/http';
import { withConsoleAuth, requireConsoleShop, TIER_OPERATOR } from '@/lib/console/guard';
import { audit } from '@/lib/console/service';

export const dynamic = 'force-dynamic';

type Action = 'retry' | 'hold' | 'release' | 'cancel';

/**
 * POST /api/console/jobs/[id]/action — queue operations (operator tier).
 *
 * retry: only for `failed` jobs. Jobs in `outcome_unknown` are REFUSED —
 * the physical outcome must be reconciled first (never blindly reprint).
 * hold/release: only for queued jobs. cancel: queued/failed jobs.
 */
export const POST = withConsoleAuth<{ id: string }>(
  async (req, principal, { params }) => {
    return handle(async () => {
      const shop = await requireConsoleShop(principal);
      const { id } = await params;
      const body = (await req.json().catch(() => ({}))) as { action?: Action };
      const action = body.action;
      if (!action || !['retry', 'hold', 'release', 'cancel'].includes(action)) {
        return fail('Unknown action');
      }

      const job = await db.printJob.findFirst({
        where: { id, shopId: shop.id },
        include: { file: { include: { order: true } } },
      });
      if (!job) return fail('Job not found', 404, 'NOT_FOUND');

      const num = job.file.order.orderNumber ?? job.id.slice(0, 8);
      const file = job.file.originalFilename;

      if (action === 'retry') {
        if (job.status === 'outcome_unknown') {
          return fail('This job\'s physical outcome is unknown. Verify the printer output before reprinting — a blind retry can produce a duplicate.', 409);
        }
        if (job.status !== 'failed') return fail('Only failed jobs can be retried', 409);
        const updated = await db.printJob.update({
          where: { id: job.id },
          data: {
            status: 'queued',
            attempts: job.attempts + 1,
            lastError: null,
            dispatchedAt: null,
            startedAt: null,
            completedAt: null,
            queuedAt: new Date(),
            isHeld: false,
          },
        });
        await audit(shop.id, principal.userId, 'queue.retry', 'print_job', job.id, { orderNumber: num, file, attempt: updated.attempts });
        return ok({ message: `Job re-queued (attempt ${updated.attempts}) for ${num} · ${file}` });
      }

      if (action === 'hold') {
        if (job.status !== 'queued') return fail('Only queued jobs can be held', 409);
        await db.printJob.update({ where: { id: job.id }, data: { isHeld: true } });
        await audit(shop.id, principal.userId, 'queue.hold', 'print_job', job.id, { orderNumber: num, file });
        return ok({ message: `Held: ${num} · ${file}` });
      }

      if (action === 'release') {
        if (!job.isHeld) return fail('Job is not held', 409);
        await db.printJob.update({ where: { id: job.id }, data: { isHeld: false } });
        await audit(shop.id, principal.userId, 'queue.release', 'print_job', job.id, { orderNumber: num, file });
        return ok({ message: `Released: ${num} · ${file}` });
      }

      // cancel
      if (!['queued', 'failed'].includes(job.status)) {
        return fail('Only queued or failed jobs can be cancelled here — cancel the order instead', 409);
      }
      await db.printJob.update({ where: { id: job.id }, data: { status: 'cancelled' } });
      await audit(shop.id, principal.userId, 'queue.cancel', 'print_job', job.id, { orderNumber: num, file });
      return ok({ message: `Cancelled: ${num} · ${file}` });
    });
  },
  { minTier: TIER_OPERATOR, rateLimit: { limit: 60, windowSeconds: 60 } },
);
