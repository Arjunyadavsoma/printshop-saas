import { describe, expect, it, vi, beforeEach } from 'vitest';

/**
 * CL-032 regression test — Gen-1 sync pull must never leak sensitive
 * fields on the wire.
 *
 * The original pull returned full Prisma rows, so any paired (or
 * compromised) shop device pulling from the epoch cursor harvested:
 *   - Order.customerToken  (per-order customer credential)
 *   - PrintFile.storageKey / pdfStorageKey (cloud object keys)
 *   - PrintJob.taskPdfStorageKey / idempotencyKey
 *   - Shop.paymentCredentials / upiQrStorageKey
 *   - PrintAgent.tokenHash / prevTokenHash (credential hashes)
 *
 * This test seeds rows that contain ALL of those fields (plus decoys) and
 * asserts none of them survive serialization into the pull result.
 */

// Mock the Prisma client BEFORE importing the repository.
const rows = {
  order: [] as Record<string, unknown>[],
  printFile: [] as Record<string, unknown>[],
  printJob: [] as Record<string, unknown>[],
  shop: null as Record<string, unknown> | null,
  printAgent: [] as Record<string, unknown>[],
  customer: [] as Record<string, unknown>[],
  deviceSyncState: {} as Record<string, unknown>,
};

vi.mock('@/lib/db', () => ({
  db: {
    order: {
      findMany: vi.fn(async () => rows.order),
    },
    printFile: {
      findMany: vi.fn(async () => rows.printFile),
    },
    printJob: {
      findMany: vi.fn(async () => rows.printJob),
    },
    shop: {
      findUnique: vi.fn(async () => rows.shop),
    },
    printAgent: {
      findMany: vi.fn(async () => rows.printAgent),
    },
    customer: {
      findMany: vi.fn(async () => rows.customer),
    },
    deviceSyncState: {
      upsert: vi.fn(async () => ({
        id: 'state-1',
        syncCursor: '1970-01-01T00:00:00Z',
        lastSyncAt: null,
        lastPushAt: null,
      })),
    },
  },
}));

import { pullSince } from './sync.repository';

const NOW = new Date('2026-12-15T00:00:00Z');
const SENSITIVE_FIELDS = [
  'customerToken',
  'paymentTxnId',
  'storageKey',
  'pdfStorageKey',
  'taskPdfStorageKey',
  'taskPdfSha256',
  'idempotencyKey',
  'tokenHash',
  'prevTokenHash',
  'paymentCredentials',
  'upiQrStorageKey',
];

function sensitiveHits(value: unknown): string[] {
  const hits: string[] = [];
  const scan = (v: unknown, path: string) => {
    if (v && typeof v === 'object') {
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        const key = path ? `${path}.${k}` : k;
        if (SENSITIVE_FIELDS.includes(k)) hits.push(`${key}=${JSON.stringify(child)}`);
        scan(child, key);
      }
    }
  };
  scan(value, '');
  return hits;
}

beforeEach(() => {
  rows.order = [
    {
      id: 'order-1',
      shopId: 'shop-1',
      customerToken: 'SECRET123',
      paymentTxnId: 'pay_txn_secret',
      status: 'paid',
      totalAmountPaise: 100000,
      currency: 'INR',
      orderNumber: '1001',
      pickupCode: '5555',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
  rows.printFile = [
    {
      id: 'file-1',
      orderId: 'order-1',
      originalFilename: 'doc.pdf',
      storageKey: 'shops/shop-1/orders/order-1/files/SECRET.pdf',
      pdfStorageKey: 'normalized/SECRET.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1234,
      copies: 1,
      colorMode: 'bw',
      paperSize: 'a4',
      pricePaise: 500,
      status: 'ready',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
  rows.printJob = [
    {
      id: 'job-1',
      shopId: 'shop-1',
      fileId: 'file-1',
      status: 'queued',
      taskPdfStorageKey: 'tasks/SECRET-task.pdf',
      idempotencyKey: 'idem-secret',
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
  rows.shop = {
    id: 'shop-1',
    name: 'Test Shop',
    slug: 'test-shop',
    ownerUserId: 'owner-1',
    paymentCredentials: '{"secret":".payment.creds"}',
    upiQrStorageKey: 'upi/SECRET.png',
    upiId: 'shop@upi',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
  rows.printAgent = [
    {
      id: 'agent-1',
      shopId: 'shop-1',
      name: 'Front Desk',
      tokenHash: 'hash-of-current-secret',
      prevTokenHash: 'hash-of-previous-secret',
      isEnabled: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
  rows.customer = [
    {
      id: 'cust-1',
      shopId: 'shop-1',
      name: 'A. Customer',
      phone: '9999999999',
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];
});

describe('pullSince — CL-032 sensitive-field allowlist', () => {
  it('serializes every entity with zero sensitive fields on the wire', async () => {
    const result = await pullSince('shop-1', '1970-01-01T00:00:00Z');

    // Every entity made it through the pull.
    const entities = result.changes.map((c) => c.entity);
    expect(entities).toEqual(
      expect.arrayContaining(['Order', 'PrintFile', 'PrintJob', 'Shop', 'PrintAgent', 'Customer']),
    );

    const hits = sensitiveHits(result.changes);
    expect(hits).toEqual([]);
  });

  it('keeps the non-sensitive operational fields the companion needs', async () => {
    const result = await pullSince('shop-1', '1970-01-01T00:00:00Z');
    const order = result.changes.find((c) => c.entity === 'Order')!;
    expect(order.data.id).toBe('order-1');
    expect(order.data.status).toBe('paid');
    expect(order.data.orderNumber).toBe('1001');
    expect(order.data.pickupCode).toBe('5555');
    expect(order.data.totalAmountPaise).toBe(100000);

    const file = result.changes.find((c) => c.entity === 'PrintFile')!;
    expect(file.data.id).toBe('file-1');
    expect(file.data.originalFilename).toBe('doc.pdf');
    expect(file.data.mimeType).toBe('application/pdf');

    const shop = result.changes.find((c) => c.entity === 'Shop')!;
    expect(shop.data.name).toBe('Test Shop');
    expect(shop.data.upiId).toBe('shop@upi');

    const agent = result.changes.find((c) => c.entity === 'PrintAgent')!;
    expect(agent.data.name).toBe('Front Desk');
    expect(agent.data.isEnabled).toBe(true);
  });

  it('drops storage keys even when only they changed (delete action carries none)', async () => {
    rows.order[0].deletedAt = NOW;
    const result = await pullSince('shop-1', '1970-01-01T00:00:00Z');
    const deleted = result.changes.find((c) => c.entity === 'Order')!;
    expect(deleted.action).toBe('delete');
    expect(sensitiveHits(result.changes)).toEqual([]);
    expect(deleted.data.customerToken).toBeUndefined();
  });
});
