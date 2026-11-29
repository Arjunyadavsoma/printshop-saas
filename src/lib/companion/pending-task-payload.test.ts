import { describe, expect, it, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';
process.env.REALTIME_PROVIDER = 'memory';
process.env.APP_BASE_URL = 'https://shop.example.com';

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { hashDeviceToken } from '@/lib/api/device-token';

/**
 * Integration program Phase 6 — v1.2 task-aware pending payload.
 *
 * The pending endpoint used to report ONLY file-level settings, which stay at
 * their defaults ('bw', copies 1, simplex) for studio-order tasks built by
 * the planner — a customer's duplex/color/copies selection silently printed
 * wrong on the PC. The payload now ALSO carries the task object (truthful
 * settings), the imposed task PDF's presigned URL, and its checksum —
 * additive, so legacy companions keep working unchanged.
 */

let shopId: string;
let deviceToken: string;
let testIp: string;

function deviceReq(method: string, path: string, token: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
  } as never);
}

beforeEach(async () => {
  testIp = `10.12.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  const container = getContainer();
  const auth = container.auth;
  const owner = await repos.users.create(
    { email: `v12-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  shopId = crypto.randomUUID();
  await repos.shops.create({
    id: shopId, name: 'V12 Shop', slug: `v12-${shopId.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId } as never);

  deviceToken = crypto.randomUUID() + '-' + crypto.randomUUID();
  await container.db.insert('printAgent', {
    id: crypto.randomUUID(), shopId, name: 'V12 PC',
    tokenHash: hashDeviceToken(deviceToken),
    prevTokenHash: null, tokenRotatedAt: null,
    lastSeenAt: null, printerName: 'Shop LaserJet', isOnline: true, isEnabled: true,
    version: '1.2.0-test', os: 'win32', createdAt: new Date(), updatedAt: new Date(),
  });
});

async function seedFile(overrides: Record<string, unknown> = {}): Promise<string> {
  const fileId = crypto.randomUUID();
  await getContainer().db.insert('printFile', {
    id: fileId,
    orderId: 'order-v12-' + fileId.slice(0, 8),
    shopId,
    originalFilename: 'studio-doc.pdf',
    storageKey: `shops/${shopId}/orders/o1/orig/studio-doc.pdf`,
    copies: 1,
    colorMode: 'bw',
    duplex: false,
    paperSize: 'a4',
    pageRange: null,
    sha256: 'c1c2c3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2',
    status: 'ready',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as never);
  return fileId;
}

async function seedTask(fileId: string, overrides: Record<string, unknown> = {}): Promise<string> {
  const taskId = crypto.randomUUID();
  await getContainer().db.insert('printJob', {
    id: taskId,
    shopId,
    fileId,
    status: 'queued',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    isHeld: false,
    executorMode: 'AUTO',
    priority: 0,
    position: 'a0',
    attempts: 0,
    kind: null,
    copies: null,
    colorMode: null,
    paperSize: null,
    duplex: null,
    taskPdfStorageKey: null,
    taskPdfSha256: null,
    updatedAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  } as never);
  return taskId;
}

async function callPending() {
  const { GET } = await import('@/app/api/v1/agents/jobs/pending/route');
  const res = await GET(deviceReq('GET', '/api/v1/agents/jobs/pending', deviceToken), { params: Promise.resolve({}) } as never);
  return { status: res.status, body: await res.json() };
}

describe('GET /agents/jobs/pending — v1.2 task-aware payload', () => {
  it('exposes the truthful task settings + task PDF URL + checksum for planner tasks', async () => {
    const fileId = await seedFile();
    const taskKey = `shops/${shopId}/orders/o1/tasks/${fileId}_color_set.pdf`;
    await seedTask(fileId, {
      kind: 'color_set',
      copies: 2,
      colorMode: 'color',
      paperSize: 'a4',
      duplex: true,
      sheetCount: 3,
      pagesPerSheet: 1,
      setLabel: 'Color pages',
      sourcePages: [1, 2, 5],
      taskPdfStorageKey: taskKey,
      taskPdfSha256: 'd1d2d3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
    });

    const { status, body } = await callPending();
    expect(status).toBe(200);
    expect(body.data.jobs).toHaveLength(1);

    const job = body.data.jobs[0];
    // File-level fields remain the LEGACY fallback (unchanged semantics).
    expect(job.copies).toBe(1);
    expect(job.colorMode).toBe('bw');
    expect(job.duplex).toBe(false);
    // v1.2 task fields carry the TRUTH.
    expect(job.task).toMatchObject({
      kind: 'color_set',
      copies: 2,
      colorMode: 'color',
      paperSize: 'a4',
      duplex: true,
      sheetCount: 3,
      pagesPerSheet: 1,
      setLabel: 'Color pages',
      pageRange: '1-2,5',
    });
    expect(job.taskDownloadUrl).toMatch(/^https:\/\/shop\.example\.com\/api\/v1\/storage\/get\?/);
    expect(job.taskPdfSha256).toBe('d1d2d3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2');
    // The original URL + checksum remain (legacy fallback path).
    expect(job.downloadUrl).toMatch(/^https:\/\/shop\.example\.com\/api\/v1\/storage\/get\?/);
    expect(job.pdfSha256).toBe('c1c2c3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2');
  });

  it('legacy jobs (no task-level fields) keep the payload shape with null task fields', async () => {
    const fileId = await seedFile();
    await seedTask(fileId); // all task fields null

    const { body } = await callPending();
    expect(body.data.jobs).toHaveLength(1);
    const job = body.data.jobs[0];
    expect(job.task).toBeNull();
    expect(job.taskDownloadUrl).toBeNull();
    expect(job.taskPdfSha256).toBeNull();
    expect(job.downloadUrl).toBeTruthy();
  });

  it('page ranges derived from sourcePages are compacted (1-3,5)', async () => {
    const fileId = await seedFile();
    await seedTask(fileId, { kind: 'bw_set', sourcePages: [2, 1, 3, 5], duplex: false });

    const { body } = await callPending();
    expect(body.data.jobs[0].task.pageRange).toBe('1-3,5');
  });
});
