import { z } from 'zod';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { NotFoundError, ValidationError, AppError } from '@platform/core/errors';
import { markDeliveryReceived } from '@/lib/services/delivery-coordinator';
import { getContainer } from '@/lib/container';
import { shopChannel } from '@platform/core/interfaces';

const ReceiptSchema = z.object({
  deliveryAttemptId: z.string().uuid().optional(),
  transferId: z.string().uuid().optional(), // for future WebRTC transfers
  checksum: z.string().regex(/^[a-f0-9]{64}$/i, 'must be a SHA-256 hex string').optional(),
  fileSize: z.number().int().positive().optional(),
  receivedAt: z.string().datetime().optional(),
});

/**
 * POST /api/v1/agents/jobs/{jobId}/received — device-token-authed.
 *
 * Durable receipt acknowledgement. PrintEXE calls this AFTER it has
 * successfully downloaded the PDF from the presigned URL and verified
 * its local persistence. This is separate from the print status report
 * (`POST /agents/jobs/{id}/status`) — receipt means "I have the file",
 * status means "I'm printing it" / "I finished printing it".
 *
 * The server:
 * 1. Validates the agent identity + job ownership (tenant isolation)
 * 2. Validates the job belongs to the agent's shop
 * 3. Records the receipt (checksum, fileSize, receivedAt)
 * 4. Schedules cloud cleanup (15-minute grace period after receipt)
 * 5. Publishes a `delivery.received` realtime event
 *
 * Idempotent: if the same receipt is submitted twice, the second call
 * returns success without creating a duplicate or re-scheduling cleanup.
 *
 * Request:
 *   {
 *     "deliveryAttemptId": "uuid (optional — from job.dispatch event)",
 *     "transferId": "uuid (optional — for future WebRTC)",
 *     "checksum": "sha256-hex (optional — verified against server-side hash if available)",
 *     "fileSize": 123456 (optional — bytes),
 *     "receivedAt": "2025-11-07T10:00:00Z (optional — defaults to now)"
 *   }
 *
 * Response 200:
 *   {
 *     "success": true,
 *     "data": {
 *       "jobId": "...",
 *       "received": true,
 *       "cleanupScheduled": true,
 *       "message": "Receipt acknowledged. Cloud cleanup scheduled for ..."
 *     }
 *   }
 *
 * Response 404: job not found or not in this shop
 * Response 409: job already in terminal state (collected/cancelled)
 */
export const POST = withDeviceAuth<{ id: string }>(async (req, ctx, { agent, shopId }) => {
  try {
    const { id: jobId } = await ctx.params;
    const body = ReceiptSchema.parse(await req.json().catch(() => ({})));

    // Verify the job exists + belongs to this shop
    const job = await repos.printJobs.findByIdAndShop(jobId, shopId);
    if (!job) {
      throw new NotFoundError('Job not found in your shop.');
    }

    // ── CL-035: ownership check ── the receipt schedules the ORIGINAL's
    // deletion — only the device that OWNS the delivery may file it. A
    // job claimed by ANOTHER device cannot be receipted here.
    if (
      (job.agentId && job.agentId !== agent.id) ||
      (job.claimedByAgentId && job.claimedByAgentId !== agent.id)
    ) {
      throw new AppError(
        'JOB_NOT_OWNER: job is claimed by another device — only the claiming device can file its delivery receipt.',
        'JOB_NOT_OWNER',
        409,
      );
    }

    // Don't allow receipt for terminal jobs (CL-035: covers ALL terminal
    // spellings, not just completed/failed — printed + cancelled included).
    if (
      job.status === 'completed' ||
      job.status === 'printed' ||
      job.status === 'failed' ||
      job.status === 'cancelled'
    ) {
      return ok({
        jobId,
        received: true,
        cleanupScheduled: false,
        message: `Job is already '${job.status}'. Receipt not needed.`,
      });
    }

    // Check if the job has already been received (idempotency)
    // by checking if a delivery attempt exists with status='received'
    const container = getContainer();
    let alreadyReceived = false;
    try {
      const existing = await (container.db as any).findMany('printDeliveryAttempt', {
        printJobId: jobId,
        status: 'received',
      });
      alreadyReceived = existing.length > 0;
    } catch {
      // Table doesn't exist — proceed with the receipt
    }

    if (alreadyReceived) {
      return ok({
        jobId,
        received: true,
        cleanupScheduled: true,
        message: 'Receipt already acknowledged (idempotent). Cloud cleanup is scheduled.',
      });
    }

    // ── B-010: checksum audit against the server-side SHA-256 ──
    // The confirm route stores PrintFile.sha256 when the storage adapter
    // exposes bytes, and the pending payload delivers it to the companion
    // for PRE-print verification (the companion refuses to print on
    // mismatch). This block is the last-resort audit on the receipt:
    //  (a) server hash known + agent checksum differs → record
    //      errorCode='checksum-mismatch' on the delivery attempt (the print
    //      already happened physically — this surfaces backend divergence);
    //      CL-035: the mismatch now also PARKS the job 'uncertain' for
    //      operator review and permanently BLOCKS cloud cleanup — the
    //      received bytes are suspect, so the cloud original is the only
    //      known-good copy and must not be deleted.
    //  (b) no server hash → CL-035 removed the trust-on-first-use write
    //      that made a device-reported checksum the file's authoritative
    //      sha256. The reported value lives ONLY on the delivery-attempt
    //      row (audit trail); printFile.sha256 stays null until the server
    //      can compute the hash itself.
    let checksumError: string | null = null;
    if (body.checksum) {
      try {
        const file = await getContainer().db.findOne<{ id: string; sha256: string | null }>('printFile', { id: job.fileId });
        if (file?.sha256 && file.sha256.toLowerCase() !== body.checksum.toLowerCase()) {
          checksumError = 'checksum-mismatch';
          getContainer().logger.error('agents/jobs/received: agent checksum does NOT match server-side sha256', {
            jobId,
            fileId: file.id,
            serverSha256: file.sha256,
            agentChecksum: body.checksum,
          });
        }
      } catch (auditErr) {
        // Audit is best-effort — the receipt itself must not fail on it.
        getContainer().logger.warn?.('agents/jobs/received: checksum audit skipped', {
          jobId,
          error: auditErr instanceof Error ? auditErr.message : String(auditErr),
        });
      }
    }

    // ── CL-035: mismatch parks the job for operator resolution ──
    // Conditional (only from an active state; terminal states untouched).
    // The device already printed suspect bytes — a human decides the
    // outcome via POST /shops/me/jobs/:jobId/resolve; the cloud original
    // is retained either way.
    if (checksumError === 'checksum-mismatch') {
      const parked = await getContainer().db.update(
        'printJob',
        { id: jobId, shopId, status: 'printing' },
        { status: 'uncertain', lastError: 'checksum-mismatch on delivery receipt — verify printed output' },
      );
      if (parked.length === 0) {
        await getContainer().db.update(
          'printJob',
          { id: jobId, shopId, status: 'dispatched' },
          { status: 'uncertain', lastError: 'checksum-mismatch on delivery receipt — verify printed output' },
        );
      }
      await getContainer().realtime
        .publish(shopChannel(shopId), 'job.uncertain', {
          jobId,
          fileId: job.fileId,
          error: 'checksum-mismatch on delivery receipt',
        })
        .catch(() => { /* best-effort */ });
    }

    // Record the receipt + schedule cleanup
    const result = await markDeliveryReceived(jobId, agent.id, shopId, {
      deliveryAttemptId: body.deliveryAttemptId,
      checksum: body.checksum,
      fileSize: body.fileSize,
      receivedAt: body.receivedAt,
      errorCode: checksumError,
    });

    // Publish realtime event so the dashboard updates
    void container.realtime.publish(shopChannel(shopId), 'delivery.received', {
      jobId,
      agentId: agent.id,
      agentName: agent.name,
      receivedAt: body.receivedAt ?? new Date().toISOString(),
      checksum: body.checksum,
    }).catch(() => { /* best-effort */ });

    // Audit log
    try {
      await container.db.insert('auditLog', {
        id: crypto.randomUUID(),
        shopId,
        userId: null,
        action: 'delivery.received',
        entityType: 'PrintJob',
        entityId: jobId,
        metadata: JSON.stringify({
          agentId: agent.id,
          agentName: agent.name,
          checksum: body.checksum ?? null,
          fileSize: body.fileSize ?? null,
        }),
        ip: req.headers.get('x-forwarded-for') || null,
        createdAt: new Date(),
      });
    } catch {
      // audit log failure is non-fatal
    }

    return ok({
      jobId,
      received: true,
      cleanupScheduled: result.cleanupScheduled,
      message: result.message,
    });
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
