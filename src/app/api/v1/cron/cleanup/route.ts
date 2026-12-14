import { processCleanupTasks } from '@/lib/services/delivery-coordinator';
import { reconcileQueue } from '@/lib/queue/claim-service';
import { pruneSyncEvents } from '@/lib/sync/outbox';
import { sweepExpiredQuoteSnapshots } from '@/lib/subscriptions/pricing-sweep';
import { sweepRetention } from '@/lib/services/retention-sweep';
import { db } from '@/lib/db';
import { getContainer } from '@/lib/container';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';

/**
 * GET /api/v1/cron/cleanup — Vercel Cron endpoint.
 *
 * Processes pending FileCleanupTask records whose scheduledAt has passed.
 * Deletes the corresponding cloud storage objects (PDFs that have been
 * durably received by PrintEXE + 15-minute grace period elapsed).
 *
 * Integration program Phase 3/7 — this cron ALSO runs queue + device
 * reconciliation (claim-service.reconcileQueue): expired mobile-claim leases
 * become 'uncertain' (never auto-retried) so they surface for operator
 * resolution instead of starving the dispatcher gate forever; AND devices
 * whose heartbeat predates the staleness cutoff (90s) are flipped offline so
 * dashboard presence + dispatch gating stay honest.
 *
 * Authentication: CRON_SECRET env var (Authorization: Bearer <secret> header
 * ONLY). Vercel Cron automatically sends the Authorization header.
 * Phase 6.7: ?secret= query-string fallback was REMOVED — the secret MUST NOT
 * travel in the URL (logged by every proxy).
 *
 * This endpoint is SAFE:
 * - Only deletes objects with a verified receipt + grace period elapsed
 * - Only deletes the storage object (not business records)
 * - Idempotent (missing objects → marked completed)
 * - Bounded batch (max 10 per invocation, configurable via ?limit=)
 * - Never deletes shared objects without ownership verification
 *
 * Scheduling:
 *   - Vercel Hobby cron: daily at 03:00 UTC (safety net)
 *   - GitHub Actions: every 5 minutes (primary scheduler)
 * Both invoke the same idempotent endpoint — duplicate execution is safe.
 *
 * Vercel Cron automatically sends `Authorization: Bearer ${CRON_SECRET}`.
 */

const MAX_BATCH = 50; // Vercel Hobby: daily cron processes ALL due tasks in one run

export async function GET(req: Request) {
  // Authenticate — Vercel Cron sends Authorization: Bearer <CRON_SECRET>
  // Phase 6.7: ?secret= query fallback removed — secret MUST NOT travel in URL.
  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const expectedSecret = process.env.CRON_SECRET ?? process.env.SETUP_KEY ?? '';

  if (!expectedSecret || token !== expectedSecret) {
    return Response.json(
      { success: false, error: { code: 'UNAUTHORIZED', message: 'Missing or invalid Authorization header' } },
      { status: 401 },
    );
  }

  // Parse optional limit (max 50 per invocation)
  const limit = Math.min(parseInt(new URL(req.url).searchParams.get('limit') ?? String(MAX_BATCH), 10), 50);

  try {
    // Phase 3/7 — sweep expired leases (→ uncertain, never auto-retried) AND
    // stale devices (→ offline) first, so the operator sees them in the same
    // cadence as file cleanup.
    let expiredLeases = 0;
    let staleDevices = 0;
    try {
      const rec = await reconcileQueue();
      expiredLeases = rec.expiredLeases;
      staleDevices = rec.staleDevices;
    } catch {
      // Non-fatal — the startup sweep also covers this.
    }

    // Process due cleanup tasks
    const result = await processCleanupTasks(limit);

    // Sweep expired refresh-token rotation rows (serverless auth fix,
    // 2026-12-01). Rotation consumes rows on use; this removes the rows of
    // sessions that simply expired unused (30-day TTL), keeping the table
    // bounded. Bounded per invocation; failures are non-fatal.
    let expiredRefreshTokens = 0;
    try {
      const auth = getContainer().auth;
      if (auth instanceof JwtAuthAdapter) {
        const store = auth.refreshSweepTarget;
        if (store) expiredRefreshTokens = await store.sweepExpired();
      }
    } catch {
      // Non-fatal — next daily run retries.
    }

    // Device-sync Phase 6: prune SyncEvent outbox rows older than the
    // retention window (never the newest per shop — the delta-gap anchor).
    // A device offline longer than the window falls back to a full snapshot
    // by design. Failures are non-fatal — next daily run retries.
    let prunedSyncEvents = 0;
    try {
      prunedSyncEvents = await pruneSyncEvents();
    } catch {
      // Non-fatal — the outbox grows but correctness is unaffected.
    }

    // Phase F: sweep EXPIRED price-quote snapshots and release the coupon
    // redemption budget they hold (delete unconsumed redemption slots,
    // decrement the coupon/campaign counters — see
    // promotions.repository.ts for why redemption is counted at snapshot
    // time and only freed by this sweep). Failures are non-fatal.
    let sweptQuoteSnapshots = 0;
    let releasedRedemptions = 0;
    try {
      const swept = await sweepExpiredQuoteSnapshots();
      sweptQuoteSnapshots = swept.sweptSnapshots;
      releasedRedemptions = swept.releasedRedemptions;
    } catch {
      // Non-fatal — next daily run retries; abandoned quotes keep holding
      // their budget until swept (fail-closed, never fail-open).
    }

    // DB-7 retention sweep (blueprint Phases 26-27): AuditLog (180 d) /
    // Notification (90 d) / OrderEvent (365 d) previously grew unboundedly.
    // Bounded batch per table; env-overridable windows; non-fatal.
    let retentionSwept = { auditLogs: 0, notifications: 0, orderEvents: 0 };
    try {
      retentionSwept = await sweepRetention();
    } catch {
      // Non-fatal — next daily run retries.
    }

    // Gather operational stats (safe — no customer data)
    let stats = {
      pendingTasks: 0,
      failedTasks: 0,
      oldestPendingAge: null as string | null,
    };

    try {
      const pending = await (db as any).fileCleanupTask.findMany({
        where: { status: 'pending' },
        orderBy: { scheduledAt: 'asc' },
        take: 1,
        select: { scheduledAt: true },
      });
      const pendingCount = await (db as any).fileCleanupTask.count({ where: { status: 'pending' } });
      const failedCount = await (db as any).fileCleanupTask.count({ where: { status: 'failed' } });

      stats = {
        pendingTasks: pendingCount,
        failedTasks: failedCount,
        oldestPendingAge: pending.length > 0 ? pending[0].scheduledAt.toISOString() : null,
      };
    } catch {
      // FileCleanupTask table doesn't exist — stats unavailable
    }

    return Response.json({
      success: true,
      data: {
        ...result,
        expiredLeases,
        staleDevices,
        expiredRefreshTokens,
        prunedSyncEvents,
        sweptQuoteSnapshots,
        releasedRedemptions,
        retentionSwept,
        ...stats,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (err) {
    return Response.json(
      {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Unknown error',
        },
      },
      { status: 500 },
    );
  }
}
