import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { getQueue } from '@/lib/queue/queue-service';

/**
 * Integration program Phase 4 — the queue list used to report the FILE id in
 * the `orderId` field (a TODO left in the code). `orderId` must be resolved
 * through the file row (PrintFile.orderId), null when the file is gone.
 */

function taskRow(id: string, fileId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    shopId: 'shop-queue-1',
    fileId,
    status: 'queued',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    isHeld: false,
    priority: 0,
    position: 'a0',
    executorMode: 'AUTO',
    attempts: 0,
    updatedAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

describe('getQueue — orderId resolution through the file', () => {
  it('reports the file\'s orderId, not the fileId', async () => {
    const db = getContainer().db;
    const taskId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const orderId = crypto.randomUUID();

    await db.insert('printFile', {
      id: fileId,
      orderId,
      shopId: 'shop-queue-1',
      originalFilename: 'doc.pdf',
      storageKey: 'shops/shop-queue-1/orders/o1/orig/doc.pdf',
      copies: 1,
      colorMode: 'bw',
      duplex: false,
      paperSize: 'a4',
      status: 'ready',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db.insert('PrintJob', taskRow(taskId, fileId));

    const queue = await getQueue('shop-queue-1');
    const item = queue.find((q) => q.id === taskId);

    expect(item).toBeDefined();
    expect(item!.orderId).toBe(orderId);
    expect(item!.orderId).not.toBe(fileId);
    expect(item!.fileId).toBe(fileId);
  });

  it('reports null orderId when the file row is gone (deleted document)', async () => {
    const db = getContainer().db;
    const taskId = crypto.randomUUID();
    const ghostFileId = crypto.randomUUID();

    await db.insert('PrintJob', taskRow(taskId, ghostFileId));

    const queue = await getQueue('shop-queue-1');
    const item = queue.find((q) => q.id === taskId);

    expect(item).toBeDefined();
    expect(item!.orderId).toBeNull();
    expect(item!.fileId).toBe(ghostFileId);
  });
});
