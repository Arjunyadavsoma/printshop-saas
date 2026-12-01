import { describe, expect, it, beforeEach, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import {
  appendSyncEvent,
  getEventsSince,
  currentShopRev,
  pruneSyncEvents,
  SYNC_EVENT_RETENTION_DAYS,
} from './outbox';
import { inTransaction } from '@/lib/db/tx-scope';

/**
 * Device-sync outbox (Phase 6) — the transactional-outbox invariant and the
 * monotonic-cursor semantics.
 *
 * The outbox exists because `updatedAt > cursor` timestamps collide under
 * concurrent writes (research A9): every mutation appends a SyncEvent in the
 * SAME transaction, taking a strictly monotonic per-shop rev. These tests
 * pin: monotonicity, delta safety (pruned window / future cursor), the
 * join-vs-open transaction behavior, rollback atomicity, and the retention
 * sweep's never-prune-newest rule.
 */

async function seedShop(id: string, syncRev = 0): Promise<void> {
  await getContainer().db.insert('Shop', {
    id,
    name: `Shop ${id}`,
    slug: `shop-${id}`,
    ownerUserId: 'u1',
    syncRev,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

beforeEach(() => {
  // The in-memory adapter is process-global; every test uses fresh unique
  // ids, so no teardown is needed.
});

describe('appendSyncEvent — rev allocation', () => {
  it('allocates strictly monotonic revs per shop (1, 2, 3, …)', async () => {
    const db = getContainer().db;
    const shopId = crypto.randomUUID();
    await seedShop(shopId);

    const r1 = await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o1', payload: { id: 'o1' } });
    const r2 = await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o2', payload: { id: 'o2' } });
    const r3 = await appendSyncEvent({ shopId, kind: 'job.updated', entityId: 'j1' });

    expect(r1).toBe(1);
    expect(r2).toBe(2);
    expect(r3).toBe(3);
    expect(await currentShopRev(shopId)).toBe(3);

    // The rows carry the exact revs (the UNIQUE (shopId, rev) contract).
    const events = await db.findMany('SyncEvent', { shopId }, { order: ['rev', 'asc'] });
    expect(events.map((e) => e.rev)).toEqual([1, 2, 3]);
  });

  it('keeps revs independent per shop (tenant isolation)', async () => {
    const shopA = crypto.randomUUID();
    const shopB = crypto.randomUUID();
    await seedShop(shopA);
    await seedShop(shopB);

    const a1 = await appendSyncEvent({ shopId: shopA, kind: 'order.updated', entityId: 'o1' });
    const b1 = await appendSyncEvent({ shopId: shopB, kind: 'order.updated', entityId: 'o1' });
    const a2 = await appendSyncEvent({ shopId: shopA, kind: 'order.updated', entityId: 'o2' });

    expect(a1).toBe(1);
    expect(b1).toBe(1); // per-shop counter — not global
    expect(a2).toBe(2);
  });

  it('normalizes Date payloads to JSON (ISO strings), never raw Dates', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    await appendSyncEvent({
      shopId,
      kind: 'order.updated',
      entityId: 'o1',
      payload: { id: 'o1', paidAt: new Date('2026-12-01T10:00:00Z') },
    });
    const [event] = await getContainer().db.findMany('SyncEvent', { shopId });
    const payload = event.payload as Record<string, unknown>;
    expect(payload.paidAt).toBe('2026-12-01T10:00:00.000Z');
  });

  it('throws for an unknown shop (never fabricate a rev)', async () => {
    await expect(
      appendSyncEvent({ shopId: 'no-such-shop', kind: 'order.updated', entityId: 'o1' }),
    ).rejects.toThrow(/not found/);
  });

  it('joins an ambient transaction — the event commits with the caller, not after it', async () => {
    const db = getContainer().db;
    const shopId = crypto.randomUUID();
    await seedShop(shopId);

    // Inside a transaction: both writes visible in-flight, rolled back together.
    await db.transaction(async (tx) => {
      await db.insert('Order', { id: 'o-tx', shopId, status: 'awaiting_payment', createdAt: new Date(), updatedAt: new Date() });
      await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o-tx' });
      // Visible inside the unit of work (joined the same tables)…
      const events = await db.findMany('SyncEvent', { shopId });
      expect(events.length).toBe(1);
      expect(inTransaction()).toBe(true);
      // …and rolled back with it.
      await tx.rollback();
    }).catch(() => {
      // rollback() throws by contract — the sentinel we expect.
    });

    const eventsAfter = await db.findMany('SyncEvent', { shopId });
    const ordersAfter = await db.findMany('Order', { id: 'o-tx' });
    expect(eventsAfter.length).toBe(0); // event rolled back WITH the order
    expect(ordersAfter.length).toBe(0);
    expect(await currentShopRev(shopId)).toBe(0); // rev counter rolled back too
  });
});

describe('getEventsSince — delta safety', () => {
  it('returns events after the cursor, oldest first, with the advanced cursor', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o1' });
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o2' });
    await appendSyncEvent({ shopId, kind: 'job.updated', entityId: 'j1' });

    const delta = await getEventsSince(shopId, 1);
    expect(delta.deltaSafe).toBe(true);
    expect(delta.events.map((e) => e.entityId)).toEqual(['o2', 'j1']);
    expect(delta.nextCursor).toBe(3);
    expect(delta.hasMore).toBe(false);
  });

  it('an empty delta advances the cursor and stays delta-safe', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o1' });

    const delta = await getEventsSince(shopId, 1);
    expect(delta.deltaSafe).toBe(true);
    expect(delta.events).toEqual([]);
    expect(delta.nextCursor).toBe(1);
  });

  it('a shop with no events ever is delta-safe (currentRev === 0)', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    const delta = await getEventsSince(shopId, 0);
    expect(delta.deltaSafe).toBe(true);
    expect(delta.events).toEqual([]);
    expect(delta.nextCursor).toBe(0);
  });

  it('a future cursor is NOT delta-safe (stale client state → full snapshot)', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o1' });
    const delta = await getEventsSince(shopId, 99);
    expect(delta.deltaSafe).toBe(false);
    expect(delta.reason).toBe('future-cursor');
    expect(delta.nextCursor).toBe(1);
  });

  it('a pruned window (gap before the oldest retained event) is NOT delta-safe', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    // Simulate history: revs 1..5 existed, 1..3 pruned (only 4,5 retained).
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o4' });
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'o5' });
    // Manually simulate pruning of revs 1-3 by rewriting history: shop's
    // counter says 5, but the earliest retained event is rev 4.
    const db = getContainer().db;
    await db.insert('SyncEvent', {
      id: 'old-1', shopId, rev: 4, kind: 'order.updated', entityId: 'o4x', payload: null, createdAt: new Date(),
    }).catch(() => {/* rev collision in this synthetic setup is fine */});
    // Easier: directly craft the retained-window state.
    await db.delete('SyncEvent', { shopId });
    await db.insert('SyncEvent', {
      id: crypto.randomUUID(), shopId, rev: 4, kind: 'order.updated', entityId: 'o4', payload: null, createdAt: new Date(),
    });
    await db.insert('SyncEvent', {
      id: crypto.randomUUID(), shopId, rev: 5, kind: 'order.updated', entityId: 'o5', payload: null, createdAt: new Date(),
    });
    await db.update('Shop', { id: shopId }, { syncRev: 5 });

    // Client at cursor 0: gap (oldest retained 4 > 0+1) → full snapshot.
    const from0 = await getEventsSince(shopId, 0);
    expect(from0.deltaSafe).toBe(false);
    expect(from0.reason).toBe('pruned');

    // Client at cursor 3 (saw everything pruned): contiguous → delta-safe.
    const from3 = await getEventsSince(shopId, 3);
    expect(from3.deltaSafe).toBe(true);
    expect(from3.events.map((e) => e.entityId)).toEqual(['o4', 'o5']);
  });

  it('hasMore + nextCursor paginate large batches', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    for (let i = 0; i < 5; i++) {
      await appendSyncEvent({ shopId, kind: 'order.updated', entityId: `o${i}` });
    }
    const page1 = await getEventsSince(shopId, 0, 3);
    expect(page1.hasMore).toBe(true);
    expect(page1.events.length).toBe(3);
    expect(page1.nextCursor).toBe(3);
    const page2 = await getEventsSince(shopId, page1.nextCursor, 3);
    expect(page2.hasMore).toBe(false);
    expect(page2.events.map((e) => e.entityId)).toEqual(['o3', 'o4']);
    expect(page2.nextCursor).toBe(5);
  });
});

describe('pruneSyncEvents — retention sweep', () => {
  it('prunes events older than the retention window but never the newest per shop', async () => {
    const shopId = crypto.randomUUID();
    await seedShop(shopId);
    const db = getContainer().db;

    // Two stale events + one fresh event.
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'old-1' });
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'old-2' });
    const staleIds = (await db.findMany('SyncEvent', { shopId }, { order: ['rev', 'asc'] })).map((e) => e.id);
    await db.update('SyncEvent', { id: staleIds[0] }, { createdAt: new Date(Date.now() - (SYNC_EVENT_RETENTION_DAYS + 2) * 86400_000) });
    await db.update('SyncEvent', { id: staleIds[1] }, { createdAt: new Date(Date.now() - (SYNC_EVENT_RETENTION_DAYS + 2) * 86400_000) });
    await appendSyncEvent({ shopId, kind: 'order.updated', entityId: 'fresh' });

    const pruned = await pruneSyncEvents();
    expect(pruned).toBe(2);
    const remaining = await db.findMany('SyncEvent', { shopId });
    expect(remaining.length).toBe(1);
    expect(remaining[0].entityId).toBe('fresh');
  });
});
