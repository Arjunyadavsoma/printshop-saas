import { withDeviceAuth } from '@/lib/api/with-auth';
import { ok, fail, toAppError } from '@/lib/api/envelope';
import { claimTask } from '@/lib/queue/claim-service';

/**
 * POST /api/v1/agents/jobs/:id/claim — device-token-authed.
 *
 * Phase 7 (device-sync): claims are now open to ALL executor kinds (PC and
 * MOBILE). Previously MOBILE-only — the PC path polled /agents/jobs/pending
 * with no exclusive claim (gap G-3: two PC agents on one shop could both
 * receive the same job). The claim is an atomic conditional UPDATE
 * (version-guarded — exactly one concurrent claimer wins); on success the
 * job's `claimedByAgentId` is set, making it invisible to the dispatcher
 * gate's `claimedByAgentId IS NULL` filter for every OTHER agent.
 *
 * The response carries `claimVersion` — the job's post-claim version number.
 * Status reports (/status, /received) SHOULD send this as `claimVersion` so
 * the server can reject stale reports (the job was taken over by another
 * agent after this claimant's lease expired — C-4 in the architecture doc).
 * Old clients that don't send it skip the guard (legacy path).
 */
export const POST = withDeviceAuth<{ id: string }>(async (_req, ctx, { agent, shopId }) => {
  try {
    const { id: taskId } = await ctx.params;
    // S-5 fix: the claim is scoped to the device's own shop — a device can
    // never claim (or receive the presigned document URL for) another shop's
    // task, even with the taskId in hand.
    const result = await claimTask(taskId, agent.id, shopId, agent.kind ?? 'PC');
    return ok(result);
  } catch (cause) {
    return fail(toAppError(cause));
  }
});
