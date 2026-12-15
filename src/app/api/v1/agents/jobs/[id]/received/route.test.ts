import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * CL-035 acceptance tests — corrupt download destroying the cloud original.
 *
 * Original defect: a receipt with a checksum mismatch was still passed to
 * markDeliveryReceived, which scheduled deletion of the cloud original 15
 * minutes later — destroying the only known-good copy of a customer's
 * file. Cleanup also ignored multi-task files and deleted by storage key
 * without re-checking current state.
 *
 * Acceptance (audit CL-035):
 *   1. Mismatch receipt → no cleanup row, job parked 'uncertain'.
 *   2. Cleanup skips files with non-terminal sibling tasks.
 *   3. Duplicate receipt is a no-op.
 */

import { setContainerForTesting } from '@/lib/container';
import type { Container } from '@/lib/container';
import {
  InMemoryDatabaseAdapter,
  InMemoryCacheAdapter,
  InMemoryStorageAdapter,
  InMemoryRealtimeAdapter,
  InMemoryQueueAdapter,
  StubEmailAdapter,
  StubSmsAdapter,
  StubLoggerAdapter,
} from '@platform/adapters';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { hashDeviceToken } from '@/lib/api/device-token';
import { markDeliveryReceived, processCleanupTasks } from '@/lib/services/delivery-coordinator';
import { POST as fileReceipt } from './route';

let container: Container;
const SHOP_ID = crypto.randomUUID();
const AGENT_ID = crypto.randomUUID();
const FILE_ID = crypto.randomUUID();
const DEVICE_TOKEN = 'devtoken0000000000000000000000000000000000000000';
let jobId: string;

beforeEach(async () => {
  container = {
    db: new InMemoryDatabaseAdapter(),
    storage: new InMemoryStorageAdapter(),
    payment: {} as never,
    paymentRegistry: {} as never,
    realtime: new InMemoryRealtimeAdapter(),
    cache: new InMemoryCacheAdapter(),
    queue: new InMemoryQueueAdapter(),
    email: new StubEmailAdapter(),
    sms: new StubSmsAdapter(),
    logger: new StubLoggerAdapter(),
    auth: new JwtAuthAdapter(
      {
        accessSecret: 'test-access-secret-min-32-chars-long',
        refreshSecret: 'test-refresh-secret-min-32-chars-long',
        accessTtlSeconds: 900,
        refreshTtlSeconds: 2592000,
      },
      new InMemoryCacheAdapter(),
    ),
  };
  setContainerForTesting(container);

  await container.db.insert('printAgent', {
    id: AGENT_ID,
    shopId: SHOP_ID,
    name: 'PC',
    tokenHash: hashDeviceToken(DEVICE_TOKEN),
    prevTokenHash: null,
    tokenRotatedAt: null,
    tokenRotationSource: null,
    lastSeenAt: null,
    printerName: null,
    isOnline: false,
    isEnabled: true,
    version: null,
    os: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    kind: 'PC',
    platform: null,
    appVersion: null,
    capabilities: '[]',
    agentName: null,
    machineId: null,
  });
  jobId = crypto.randomUUID();
});

async function seedJob(status: string, extra: Record<string, unknown> = {}, fileId = FILE_ID) {
  await container.db.insert('printJob', {
    id: crypto.randomUUID(),
    shopId: SHOP_ID,
    fileId,
    agentId: null,
    printerId: null,
    kind: null,
    sourcePages: null,
    taskPdfStorageKey: null,
    taskPdfSha256: null,
    sheetCount: null,
    copies: null,
    colorMode: null,
    paperSize: null,
    duplex: null,
    pagesPerSheet: 1,
    orientation: null,
    scale: null,
    setLabel: null,
    idempotencyKey: crypto.randomUUID(),
    dispatchedAt: null,
    printedAt: null,
    status,
    attempts: 0,
    lastError: null,
    queuedAt: new Date(),
    startedAt: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    priority: 0,
    position: 'a0',
    isHeld: false,
    executorMode: 'AUTO',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    lastExecutorKind: null,
    ...extra,
  });
}

async function seedFile(sha256: string | null, fileId = FILE_ID, storageKey = `file-${fileId}`) {
  await container.db.insert('printFile', {
    id: fileId,
    orderId: crypto.randomUUID(),
    originalFilename: 'doc.pdf',
    storageKey,
    mimeType: 'application/pdf',
    sizeBytes: 10,
    pageCount: 1,
    copies: 1,
    colorMode: 'bw',
    paperSize: 'a4',
    pricePaise: 100,
    status: 'printing',
    sha256,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await container.storage.put!(storageKey, new TextEncoder().encode('original-bytes'), 'application/pdf');
  return storageKey;
}

async function cleanupTasks(): Promise<Array<Record<string, unknown>>> {
  return (await container.db.findMany('fileCleanupTask', {})) as Array<Record<string, unknown>>;
}

async function receiptReq(body: unknown): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/agents/jobs/${jobId}/received`, {
    method: 'POST',
    headers: { authorization: `Bearer ${DEVICE_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return fileReceipt(req, { params: Promise.resolve({ id: jobId }) } as never);
}

describe('CL-035 — receipt route', () => {
  it('mismatch receipt → no cleanup row, job parked uncertain', async () => {
    await seedFile('a'.repeat(64));
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });

    const res = await receiptReq({ checksum: 'b'.repeat(64) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { cleanupScheduled?: boolean } };
    expect(body.data?.cleanupScheduled).toBe(false);

    const tasks = await cleanupTasks();
    expect(tasks.length).toBe(0);

    const [job] = (await container.db.findMany('printJob', { id: jobId })) as Array<Record<string, unknown>>;
    expect(job.status).toBe('uncertain');
  });

  it('matching-checksum receipt on an active job schedules cleanup', async () => {
    const sha = 'a'.repeat(64);
    await seedFile(sha);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });

    const res = await receiptReq({ checksum: sha });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { cleanupScheduled?: boolean } };
    expect(body.data?.cleanupScheduled).toBe(true);
    expect((await cleanupTasks()).length).toBe(1);
  });

  it('non-owner device cannot file a receipt (JOB_NOT_OWNER)', async () => {
    await seedFile('a'.repeat(64));
    await seedJob('printing', { id: jobId, agentId: 'someone-else' });

    const res = await receiptReq({ checksum: 'a'.repeat(64) });
    expect(res.status).toBe(409);
    expect((await cleanupTasks()).length).toBe(0);
  });

  it('no TOFU: a device-reported checksum does not become printFile.sha256', async () => {
    await seedFile(null);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });

    const res = await receiptReq({ checksum: 'c'.repeat(64) });
    expect(res.status).toBe(200);
    const [file] = (await container.db.findMany('printFile', { id: FILE_ID })) as Array<Record<string, unknown>>;
    expect(file.sha256).toBe(null);
  });
});

describe('CL-035 — coordinator guards', () => {
  it('schedules at receipt time; the sibling-terminality guard runs at DELETION time', async () => {
    const sha = 'a'.repeat(64);
    const key = await seedFile(sha);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });
    await seedJob('printing'); // sibling task still active

    const result = await markDeliveryReceived(jobId, AGENT_ID, SHOP_ID, { checksum: sha });
    expect(result.cleanupScheduled).toBe(true);
    expect((await cleanupTasks()).length).toBe(1);

    // Both tasks reach terminal state → deletion proceeds.
    const jobs = (await container.db.findMany('printJob', {})) as Array<Record<string, unknown>>;
    for (const j of jobs) {
      await container.db.update('printJob', { id: j.id as string }, { status: 'completed' });
    }
    const [task] = (await cleanupTasks()) as Array<Record<string, unknown>>;
    await container.db.update('fileCleanupTask', { id: task.id as string }, { scheduledAt: new Date(Date.now() - 60_000) });
    const sweep = await processCleanupTasks(10);
    expect(sweep.completed).toBe(1);
    expect(await container.storage.head(key)).toBeNull();
  });

  it('duplicate receipt is a no-op — no second cleanup task', async () => {
    const sha = 'a'.repeat(64);
    await seedFile(sha);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });

    const first = await markDeliveryReceived(jobId, AGENT_ID, SHOP_ID, { checksum: sha });
    expect(first.cleanupScheduled).toBe(true);
    expect((await cleanupTasks()).length).toBe(1);

    // Duplicate receipt (second device call or retry).
    const second = await markDeliveryReceived(jobId, AGENT_ID, SHOP_ID, { checksum: sha });
    expect(second.success).toBe(true);
    expect((await cleanupTasks()).length).toBe(1);
  });

  it('processCleanupTasks skips deletion when a sibling went non-terminal', async () => {
    const sha = 'a'.repeat(64);
    const key = await seedFile(sha);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });
    await markDeliveryReceived(jobId, AGENT_ID, SHOP_ID, { checksum: sha });
    // The scheduled task exists; a NEW sibling job was created after.
    await seedJob('queued');

    // Force the task to be due now.
    const [task] = (await cleanupTasks()) as Array<Record<string, unknown>>;
    await container.db.update('fileCleanupTask', { id: task.id as string }, { scheduledAt: new Date(Date.now() - 60_000) });

    const result = await processCleanupTasks(10);
    expect(result.skipped).toBe(1);
    expect(result.completed).toBe(0);
    // The original is still in storage.
    expect(await container.storage.head(key)).not.toBeNull();
  });

  it('processCleanupTasks skips deletion when a mismatch attempt exists', async () => {
    const sha = 'a'.repeat(64);
    const key = await seedFile(sha);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });
    await markDeliveryReceived(jobId, AGENT_ID, SHOP_ID, { checksum: sha });
    // A mismatch attempt was recorded for this job (defense-in-depth even
    // though scheduling is now blocked — existing rows must be honoured).
    await container.db.insert('printDeliveryAttempt', {
      id: crypto.randomUUID(),
      printJobId: jobId,
      agentId: AGENT_ID,
      shopId: SHOP_ID,
      attemptId: 2,
      deliveryMode: 'cloud',
      status: 'received',
      errorCode: 'checksum-mismatch',
      startedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const [task] = (await cleanupTasks()) as Array<Record<string, unknown>>;
    await container.db.update('fileCleanupTask', { id: task.id as string }, { scheduledAt: new Date(Date.now() - 60_000) });

    const result = await processCleanupTasks(10);
    expect(result.skipped).toBe(1);
    expect(await container.storage.head(key)).not.toBeNull();
  });

  it('processCleanupTasks deletes when all guards pass', async () => {
    const sha = 'a'.repeat(64);
    const key = await seedFile(sha);
    await seedJob('printing', { id: jobId, agentId: AGENT_ID });
    await markDeliveryReceived(jobId, AGENT_ID, SHOP_ID, { checksum: sha });
    // The print outcome arrived — every task over the file is now terminal.
    await container.db.update('printJob', { id: jobId }, { status: 'completed' });

    const [task] = (await cleanupTasks()) as Array<Record<string, unknown>>;
    await container.db.update('fileCleanupTask', { id: task.id as string }, { scheduledAt: new Date(Date.now() - 60_000) });

    const result = await processCleanupTasks(10);
    expect(result.completed).toBe(1);
    expect(await container.storage.head(key)).toBeNull();
  });
});
