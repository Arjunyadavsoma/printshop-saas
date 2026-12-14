import { describe, expect, it, beforeEach, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';
process.env.REALTIME_PROVIDER = 'memory';
process.env.APP_BASE_URL = 'https://shop.example.com';

import { getContainer } from '@/lib/container';
import { claimTask, renewLease, releaseClaim } from '@/lib/queue/claim-service';

/**
 * Integration program Phase 4 — the claim response's `signedFileUrl` used to
 * return the RAW storage key (which no client can GET). It must now be a
 * real presigned URL resolved against APP_BASE_URL (900s TTL, same policy as
 * the PC pending route), with a graceful empty-string fallback.
 */

beforeEach(() => {
  // Fresh APP_BASE_URL guard (set above; in-memory adapters already selected).
});

async function insertTask(overrides: Record<string, unknown> = {}): Promise<string> {
  const id = crypto.randomUUID();
  await getContainer().db.insert('PrintJob', {
    id,
    shopId: 'shop-claim-1',
    fileId: `file-${id}`,
    status: 'queued',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    isHeld: false,
    priority: 0,
    position: 'a0',
    executorMode: 'AUTO',
    attempts: 0,
    taskPdfStorageKey: null,
    updatedAt: new Date(),
    ...overrides,
  });
  return id;
}

describe('claimTask — signedFileUrl', () => {
  it('returns a real presigned URL resolved against APP_BASE_URL (not the raw key)', async () => {
    const key = 'shops/shop-claim-1/orders/order-1/tasks/file-1_color_set.pdf';
    const id = await insertTask({ taskPdfStorageKey: key });

    const result = await claimTask(id, 'agent-mobile-1', 'shop-claim-1');

    expect(result.signedFileUrl).not.toBe(key);
    expect(result.signedFileUrl).toMatch(/^https:\/\/shop\.example\.com\/api\/v1\/storage\/get\?/);
    expect(result.signedFileUrl).toContain(`key=${encodeURIComponent(key)}`);
    expect(result.taskDetails.taskPdfStorageKey).toBe(key);
  });

  it('returns an empty signedFileUrl when the task has no imposed task PDF', async () => {
    const id = await insertTask({ taskPdfStorageKey: null });

    const result = await claimTask(id, 'agent-mobile-2', 'shop-claim-1');

    expect(result.signedFileUrl).toBe('');
    expect(result.taskDetails.taskPdfStorageKey).toBeNull();
  });

  it('claims atomically and sets the lease + dispatched status', async () => {
    const id = await insertTask({ taskPdfStorageKey: null });

    const result = await claimTask(id, 'agent-mobile-3', 'shop-claim-1');

    expect(result.taskId).toBe(id);
    expect(result.leaseExpiresAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(result.leaseExpiresAt))).toBe(false);

    const after = await getContainer().db.findOne('PrintJob', { id });
    expect((after as Record<string, unknown>).status).toBe('dispatched');
    expect((after as Record<string, unknown>).claimedByAgentId).toBe('agent-mobile-3');
  });

  it('renews and releases the lease (round-trip back to queued)', async () => {
    const id = await insertTask({ taskPdfStorageKey: null });
    await claimTask(id, 'agent-mobile-4', 'shop-claim-1');

    const renewed = await renewLease(id, 'agent-mobile-4');
    expect(Date.parse(renewed.leaseExpiresAt)).toBeGreaterThan(Date.now());

    await releaseClaim(id, 'agent-mobile-4');
    const after = await getContainer().db.findOne('PrintJob', { id });
    expect((after as Record<string, unknown>).status).toBe('queued');
    expect((after as Record<string, unknown>).claimedByAgentId).toBeNull();
  });
});

describe('claimTask — Phase 7 PC executor support (gap G-3)', () => {
  it('a PC agent can claim (no longer MOBILE-only)', async () => {
    const id = await insertTask({ taskPdfStorageKey: null });

    const result = await claimTask(id, 'agent-pc-1', 'shop-claim-1', 'PC');

    expect(result.taskId).toBe(id);
    expect(result.claimVersion).toBe(2); // version was 1 → incremented to 2
    const after = await getContainer().db.findOne('PrintJob', { id });
    expect((after as Record<string, unknown>).claimedByAgentId).toBe('agent-pc-1');
    expect((after as Record<string, unknown>).lastExecutorKind).toBe('PC');
    expect((after as Record<string, unknown>).status).toBe('dispatched');
  });

  it('claimVersion in the response enables stale-status-report rejection (C-4)', async () => {
    const id = await insertTask({ taskPdfStorageKey: null, version: 7 });

    const result = await claimTask(id, 'agent-pc-2', 'shop-claim-1', 'PC');

    expect(result.claimVersion).toBe(8); // the post-claim version — status reports carry this
  });

  it('two concurrent claims — exactly one wins (exclusivity)', async () => {
    const id = await insertTask({ taskPdfStorageKey: null });

    const [a, b] = await Promise.allSettled([
      claimTask(id, 'agent-pc-a', 'shop-claim-1', 'PC'),
      claimTask(id, 'agent-pc-b', 'shop-claim-1', 'PC'),
    ]);

    // Exactly one succeeds; the other gets a version-mismatch rejection.
    const winners = [a, b].filter((r) => r.status === 'fulfilled');
    expect(winners.length).toBe(1);

    const after = await getContainer().db.findOne('PrintJob', { id });
    const winner = (winners[0] as PromiseFulfilledResult<{ taskId: string }>).value.taskId;
    expect((after as Record<string, unknown>).claimedByAgentId).toBe(
      winner === id ? 'agent-pc-a' : 'agent-pc-b',
    );
  });
});
