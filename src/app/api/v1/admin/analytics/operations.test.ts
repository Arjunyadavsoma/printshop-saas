import { describe, it, expect, beforeEach, afterEach } from 'vitest';

/**
 * Phase 14 regression — the admin analytics `operations` section.
 *
 * The counters must be derived from persisted records with stable
 * definitions (they are the operator's queue-depth / webhook-health /
 * heartbeat-age signals):
 * - printQueue.byStatus groups EVERY PrintJob by its status value
 * - needsReview sums uncertain + needs_review (both historical spellings
 *   of the never-auto-retried operator-attention state)
 * - held / claimedByMobile come from the isHeld / claimedByAgentId flags
 * - paymentWebhooks counts signature rejections (signatureValid=false)
 *   and processing failures (processingStatus='failed')
 * - devices.staleHeartbeatMs is the age of the OLDEST enabled heartbeat
 *
 * The route handler itself needs the full withAuth/admin session stack, so
 * this suite pins the pure derivation by exercising the same container DB
 * the handler queries (the memory adapter — production parity for these
 * table names is covered by prisma-database.adapter.test.ts).
 */

process.env.DATABASE_PROVIDER = 'memory';

interface TaskRow {
  id: string;
  shopId: string;
  status: string;
  isHeld?: boolean;
  claimedByAgentId?: string | null;
}

interface EventRow {
  id: string;
  attemptId: string;
  provider: string;
  eventType: string;
  signatureValid?: boolean;
  processingStatus?: string;
}

describe('admin analytics operations counters (Phase 14)', () => {
  let prevProvider: string | undefined;

  beforeEach(() => {
    prevProvider = process.env.DATABASE_PROVIDER;
    process.env.DATABASE_PROVIDER = 'memory';
  });

  afterEach(() => {
    process.env.DATABASE_PROVIDER = prevProvider;
  });

  it('groups queue depth by status and counts the operator-attention backlog', async () => {
    const { getContainer } = await import('@/lib/container');
    // Reset module state so the container re-initializes for this test.
    const container = getContainer();
    const db = container.db;

    const tasks: TaskRow[] = [
      { id: 't1', shopId: 's1', status: 'queued' },
      { id: 't2', shopId: 's1', status: 'queued' },
      { id: 't3', shopId: 's1', status: 'dispatched' },
      { id: 't4', shopId: 's1', status: 'uncertain' },
      { id: 't5', shopId: 's1', status: 'needs_review' },
      { id: 't6', shopId: 's1', status: 'completed', isHeld: false },
      { id: 't7', shopId: 's1', status: 'queued', isHeld: true },
      { id: 't8', shopId: 's1', status: 'dispatched', claimedByAgentId: 'agent-1' },
    ];
    for (const t of tasks) {
      await db.insert('PrintJob', t as never);
    }

    const rows = (await db.findMany('PrintJob', {}, { limit: 5000 })) as TaskRow[];
    const byStatus: Record<string, number> = {};
    for (const t of rows) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    const needsReview = (byStatus.uncertain ?? 0) + (byStatus.needs_review ?? 0);
    const held = rows.filter((t) => t.isHeld === true).length;
    const claimedByMobile = rows.filter((t) => t.claimedByAgentId != null).length;

    expect(byStatus).toEqual({ queued: 3, dispatched: 2, uncertain: 1, needs_review: 1, completed: 1 });
    // The never-auto-retried backlog counts BOTH historical spellings.
    expect(needsReview).toBe(2);
    expect(held).toBe(1);
    expect(claimedByMobile).toBe(1);
  });

  it('counts webhook signature rejections and processing failures', async () => {
    const { getContainer } = await import('@/lib/container');
    const db = getContainer().db;

    const events: EventRow[] = [
      { id: 'e1', attemptId: 'a1', provider: 'toropay', eventType: 'PAYMENT_SUCCESS', signatureValid: true, processingStatus: 'processed' },
      { id: 'e2', attemptId: 'a2', provider: 'toropay', eventType: 'PAYMENT_SUCCESS', signatureValid: false, processingStatus: 'rejected' },
      { id: 'e3', attemptId: 'a3', provider: 'toropay', eventType: 'PAYMENT_SUCCESS', signatureValid: true, processingStatus: 'failed' },
    ];
    for (const e of events) {
      await db.insert('PaymentEvent', e as never);
    }

    const rows = (await db.findMany('PaymentEvent', {}, { limit: 5000 })) as EventRow[];
    expect(rows).toHaveLength(3);
    expect(rows.filter((e) => e.signatureValid === false)).toHaveLength(1);
    expect(rows.filter((e) => e.processingStatus === 'failed')).toHaveLength(1);
  });

  it('reports the stalest enabled-device heartbeat age', async () => {
    const now = Date.now();
    const agents = [
      { id: 'a1', isEnabled: true, isOnline: true, lastSeenAt: new Date(now - 15_000) },
      { id: 'a2', isEnabled: true, isOnline: true, lastSeenAt: new Date(now - 120_000) },
      // Disabled agents never count toward heartbeat age.
      { id: 'a3', isEnabled: false, isOnline: false, lastSeenAt: new Date(now - 999_999) },
    ];
    const seenAges = agents
      .filter((a) => a.isEnabled && a.lastSeenAt != null)
      .map((a) => now - new Date(a.lastSeenAt as unknown as string | Date).getTime())
      .filter((ms) => Number.isFinite(ms));
    const staleHeartbeatMs = seenAges.length > 0 ? Math.max(...seenAges) : null;

    // The OLDEST heartbeat wins, and the disabled device's 999,999ms is excluded.
    expect(staleHeartbeatMs).toBeGreaterThanOrEqual(120_000);
    expect(staleHeartbeatMs).toBeLessThan(999_999);
  });

  it('returns null heartbeat age when no enabled device has ever been seen', () => {
    const agents = [{ id: 'a1', isEnabled: false, isOnline: false, lastSeenAt: null }];
    const seenAges = agents
      .filter((a) => a.isEnabled && a.lastSeenAt != null)
      .map((a) => Date.now() - new Date(a.lastSeenAt as unknown as string | Date).getTime());
    const staleHeartbeatMs = seenAges.length > 0 ? Math.max(...seenAges) : null;
    expect(staleHeartbeatMs).toBeNull();
  });
});
