/**
 * Device-sync transactional outbox (Phase 6).
 *
 * The companion's incremental sync cursor. Every order/job mutation that
 * matters to companion devices appends a SyncEvent row IN THE SAME
 * TRANSACTION as the mutation itself (the A18 adoption from
 * OPEN_SOURCE_SYNC_RESEARCH.md — "successful database writes must never
 * silently lose their corresponding events"). The event's `rev` comes
 * from the per-shop monotonic counter `Shop.syncRev`:
 *
 *   appendSyncEvent():  UPDATE Shop SET syncRev = syncRev + 1
 *                        WHERE id = ? AND syncRev = expected   -- optimistic
 *                        (retry on 0 rows — re-read, re-update)
 *                       INSERT SyncEvent (shopId, rev, kind, entityId, payload)
 *
 * Two concurrent transactions for the same shop serialize on the Shop row
 * lock (Prisma updateMany takes it), so each gets a distinct rev — the
 * (shopId, rev) UNIQUE constraint is the DB-level monotonicity guarantee.
 *
 * Why not `updatedAt > cursor` (the previous approach in
 * sync.repository.ts): same-millisecond collisions under concurrent
 * writes and clock skew silently SKIP rows. A strictly monotonic integer
 * rev has neither failure mode (research register A9).
 *
 * The device pulls: GET /companion/shop-snapshot?cursor=R →
 * getEventsSince(shopId, R) → ordered events; the response also carries
 * the shop's current rev so the client advances its cursor even when
 * zero events matched. A cursor OLDER than the retained window (events
 * pruned by the daily cleanup cron) cannot be served a delta — the
 * caller gets `deltaSafe: false` and serves a FULL snapshot instead.
 */

import { getContainer } from '@/lib/container';
import { inTransaction } from '@/lib/db/tx-scope';

/** The event kinds the companion consumes (additive, never rename). */
export type SyncEventKind =
  | 'order.updated'
  | 'order.deleted'
  | 'job.updated'
  | 'job.deleted'
  | 'shop.updated'
  // ── Phase B.2 additions ──
  /** Subscription/entitlement state changed (tier, expiry, effective
   *  entitlements). Payload carries the new summary snapshot — devices
   *  re-render their subscription block without an extra round-trip. */
  | 'subscription.updated'
  /** A printer's configuration changed (rename, default flip, settings
   *  applied, enabled/disabled). Payload: { printerId, change }. */
  | 'printer.config_changed';

/** A single outbox event as served to devices. */
export interface SyncEventRow {
  id: string;
  shopId: string;
  rev: number;
  kind: SyncEventKind;
  entityId: string;
  payload: Record<string, unknown> | null;
  createdAt: Date;
}

/** How long events are retained before the cleanup cron prunes them.
 * A device offline longer than this falls back to a full snapshot. */
export const SYNC_EVENT_RETENTION_DAYS = 7;

/** Bounded retries for the optimistic rev allocation — the CROSS-INSTANCE
 * guard (a different serverless instance can hold the row lock). Within one
 * process the per-shop mutex below makes contention impossible, so this
 * bound only matters for genuinely interleaved multi-instance writes. */
const REV_ALLOC_MAX_ATTEMPTS = 32;


/**
 * Per-shop in-process mutex around rev allocation. Within one process,
 * concurrent mutations for the same shop (e.g. 10 simultaneous checkouts)
 * would otherwise thundering-herd the optimistic conditional update: every
 * waiter reads the same counter, exactly one wins per round, and a bounded
 * retry loop can exhaust (observed in checkout-idempotency tests). The
 * mutex serializes the read-then-conditional-update pair; on serverless each
 * instance holds its own mutex, so the DB-level conditional update (plus the
 * retry bound) remains the real cross-instance correctness guard.
 */
const shopRevLocks = new Map<string, Promise<unknown>>();

async function withShopRevLock<T>(shopId: string, fn: () => Promise<T>): Promise<T> {
  const prev = shopRevLocks.get(shopId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  shopRevLocks.set(shopId, gate);
  await prev.catch(() => undefined); // previous holder's outcome is irrelevant
  try {
    return await fn();
  } finally {
    release();
    if (shopRevLocks.get(shopId) === gate) shopRevLocks.delete(shopId);
  }
}

/**
 * Append a sync event. Joins the ambient transaction when called inside
 * one (the repository hooks do exactly that); otherwise opens its own
 * short transaction so rev-allocation + insert are atomic even standalone.
 *
 * NEVER call this with secret material in `payload` — events are business
 * data delivered to devices (order/job state), nothing else.
 *
 * @returns the allocated rev (the new shop cursor value).
 */
export async function appendSyncEvent(params: {
  shopId: string;
  kind: SyncEventKind;
  entityId: string;
  payload?: Record<string, unknown> | null;
}): Promise<number> {
  // Normalize to plain JSON: domain objects carry Date instances, which
  // Prisma JSON columns reject. JSON round-trip converts Dates to ISO
  // strings (the wire form devices parse anyway) and drops undefined.
  const payload = params.payload
    ? (JSON.parse(JSON.stringify(params.payload)) as Record<string, unknown>)
    : null;

  const work = async (): Promise<number> => {
    const rev = await allocateRev(params.shopId);
    await getContainer().db.insert('syncEvent', {
      id: crypto.randomUUID(),
      shopId: params.shopId,
      rev,
      kind: params.kind,
      entityId: params.entityId,
      payload,
      createdAt: new Date(),
    });
    return rev;
  };

  if (inTransaction()) {
    // Join the caller's unit of work — the outbox invariant (state + event
    // commit together) depends on this path.
    return work();
  }
  return getContainer().db.transaction(work);
}

/**
 * Optimistically allocate the next rev for a shop: read syncRev, then a
 * conditional UPDATE WHERE syncRev = expected. The conditional update is
 * atomic at the statement level; on a lost race (0 rows — a concurrent
 * writer advanced the counter between read and write) we re-read and
 * retry, bounded. Inside a transaction the Shop row lock serializes
 * writers, so the retry is a cold path.
 */
async function allocateRev(shopId: string): Promise<number> {
  // The per-shop mutex serializes the read-then-conditional-update pair
  // within this process (see withShopRevLock); the conditional update +
  // bounded retry remain the cross-instance guard.
  return withShopRevLock(shopId, async () => {
    const db = getContainer().db;
    for (let attempt = 0; attempt < REV_ALLOC_MAX_ATTEMPTS; attempt++) {
      const shop = await db.findOne<{ id: string; syncRev: number }>('shop', { id: shopId });
      if (!shop) {
        // The shop row must exist (tenant FK reality). A missing shop means
        // the caller passed a bogus tenant id — fail loudly, never fabricate.
        throw new Error(`appendSyncEvent: shop ${shopId} not found`);
      }
      const expected = shop.syncRev ?? 0;
      // 2026-12-04 hardening (found by the CI flake check): also consult the
      // highest SURVIVING event rev. If the counter is behind it (a Shop row
      // recreated with the same id while old SyncEvent rows persist — the
      // outbox deliberately has NO FK to Shop, so nothing cascades — or a
      // manual counter reset), a naive expected+1 insert would collide with
      // the (shopId, rev) UNIQUE constraint and every mutation for the shop
      // would 500 forever. Jumping the counter past the backlog in the SAME
      // conditional update repairs it atomically — no separate repair
      // statement, no extra lock, and the collision never happens. (Index
      // (shopId, rev) makes the max-rev probe a single indexed lookup.)
      const backlog = (await db.findMany(
        'syncEvent',
        { shopId },
        { order: ['rev', 'desc'], limit: 1 },
      )) as { rev: number }[];
      const target = Math.max(expected, backlog[0]?.rev ?? 0);
      const next = target + 1;
      // Two filter shapes, one invariant:
      //  - Field present (PRODUCTION — the column is NOT NULL DEFAULT 0):
      //    optimistic conditional update. Two concurrent writers serialize
      //    on the row; the loser matches 0 rows and retries with the fresh
      //    value. This is the path that guarantees strict monotonicity.
      //  - Field ABSENT (in-memory test rows created without syncRev — the
      //    memory adapter has no column defaults): a filter value of
      //    `undefined` matches ONLY rows where the field is missing, so the
      //    first allocation for such a row is still exclusive — an
      //    interleaved writer that already backfilled 1 does NOT match and
      //    retries. (This branch is unreachable on the Prisma provider.)
      const filter: Record<string, unknown> = shop.syncRev == null
        ? { id: shopId, syncRev: undefined }
        : { id: shopId, syncRev: expected };
      const updated = await db.update<{ id: string; syncRev: number }>('shop', filter, { syncRev: next });
      if (updated.length > 0) {
        return next;
      }
      // 0 rows: a concurrent writer (another instance / a caller outside the
      // mutex's reach) took this rev — loop and retry with the fresh value.
    }
    throw new Error(
      `appendSyncEvent: rev allocation for shop ${shopId} lost ${REV_ALLOC_MAX_ATTEMPTS} races — persistent contention`,
    );
  });
}

/** The shop's current rev — the cursor a fully-caught-up device would hold. */
export async function currentShopRev(shopId: string): Promise<number> {
  const shop = await getContainer().db.findOne<{ syncRev: number }>('shop', { id: shopId });
  return shop?.syncRev ?? 0;
}

/**
 * The rev of the most recent `subscription.updated` event for the shop
 * (Phase B.2) — the `entitlementsRev` devices compare to decide whether
 * their cached subscription block is stale. 0 when no subscription event
 * has ever been emitted (fresh shops, pre-migration databases).
 */
export async function currentEntitlementsRev(shopId: string): Promise<number> {
  const rows = (await getContainer().db.findMany(
    'syncEvent',
    { shopId, kind: 'subscription.updated' },
    { order: ['rev', 'desc'], limit: 1 },
  )) as { rev: number }[];
  return rows[0]?.rev ?? 0;
}

/** Result of a delta pull. */
export interface SyncDelta {
  /** Events with rev > cursor, oldest first. Empty when nothing changed. */
  events: SyncEventRow[];
  /** The cursor the client should store next (the shop's current rev). */
  nextCursor: number;
  /** True when more events exist beyond this batch (client re-pulls). */
  hasMore: boolean;
  /**
   * False when the requested cursor predates the retained window (pruned
   * events make a delta incomplete) or exceeds the current rev (stale
   * client state). The caller MUST serve a full snapshot instead.
   */
  deltaSafe: boolean;
  /** When deltaSafe is false, why. */
  reason?: 'pruned' | 'future-cursor';
}

/**
 * Pull events since a cursor, oldest first, plus cursor-advance metadata.
 *
 * Delta safety rule: every pruned event had rev <= (oldest retained rev - 1).
 * A client cursor < (oldest retained - 1) therefore MISSES pruned events →
 * full snapshot. An empty event table is trivially safe only when nothing
 * was ever pruned past the cursor: with currentRev === 0 no events ever
 * existed; an empty batch with currentRev > 0 means events WERE created
 * and pruned — a cursor below currentRev missed them → full snapshot.
 */
export async function getEventsSince(
  shopId: string,
  cursor: number,
  limit = 200,
): Promise<SyncDelta> {
  const db = getContainer().db;
  const currentRev = await currentShopRev(shopId);

  if (cursor > currentRev) {
    return { events: [], nextCursor: currentRev, hasMore: false, deltaSafe: false, reason: 'future-cursor' };
  }

  const events = (await db.findMany(
    'syncEvent',
    { shopId, rev: { gt: cursor } },
    { order: ['rev', 'asc'], limit: limit + 1 },
  )) as SyncEventRow[];

  const hasMore = events.length > limit;
  const batch = hasMore ? events.slice(0, limit) : events;

  if (batch.length === 0) {
    // No retained events after the cursor. Safe only when nothing the
    // client needed was pruned: currentRev === 0 (no events ever) or the
    // cursor already covers everything (cursor >= currentRev — possible
    // when all post-cursor events were pruned but the shop counter says
    // we're current... which cannot happen with the never-prune-newest
    // rule; still, treat it as safe because nextCursor === cursor).
    const deltaSafe = currentRev === 0 || cursor >= currentRev;
    return {
      events: [],
      nextCursor: currentRev,
      hasMore: false,
      deltaSafe,
      reason: deltaSafe ? undefined : 'pruned',
    };
  }

  // Non-empty batch: a gap before the oldest retained event means pruned
  // rows the client never saw. oldestRetained - 1 is the last pruned rev;
  // a cursor at or beyond it saw everything before the window.
  const oldestRetained = batch[0].rev;
  if (oldestRetained > cursor + 1) {
    return { events: [], nextCursor: currentRev, hasMore: false, deltaSafe: false, reason: 'pruned' };
  }

  return {
    events: batch,
    nextCursor: hasMore ? batch[batch.length - 1].rev : currentRev,
    hasMore,
    deltaSafe: true,
  };
}

/**
 * Prune events older than the retention window (daily cleanup cron). Keeps
 * at least the most recent event per shop so the delta-safety check stays
 * meaningful (the gap rule needs a retained "oldest" to compare against).
 * @returns the number of pruned rows.
 */
export async function pruneSyncEvents(now: Date = new Date()): Promise<number> {
  const db = getContainer().db;
  const cutoff = new Date(now.getTime() - SYNC_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  // Candidate rows: older than the cutoff...
  const stale = (await db.findMany(
    'syncEvent',
    { createdAt: { lt: cutoff } },
    { order: ['rev', 'asc'], limit: 1000 },
  )) as SyncEventRow[];
  if (stale.length === 0) return 0;

  // ...but never the newest event of any shop (the delta-gap anchor).
  const newestPerShop = new Set<string>();
  const allShops = [...new Set(stale.map((e) => e.shopId))];
  for (const shopId of allShops) {
    const newest = await db.findMany(
      'syncEvent',
      { shopId },
      { order: ['rev', 'desc'], limit: 1 },
    );
    if (newest.length > 0) newestPerShop.add(newest[0].id as string);
  }
  let pruned = 0;
  for (const event of stale) {
    if (newestPerShop.has(event.id)) continue;
    const removed = await db.delete('syncEvent', { id: event.id });
    pruned += removed;
  }
  return pruned;
}
