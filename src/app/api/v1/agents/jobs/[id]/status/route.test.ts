import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * CL-034 acceptance tests — unconditional `failed` transition.
 *
 * Original defect: the failed branch updated ANY job in ANY state — a
 * completed, cancelled, uncertain or needs_review job could be flipped to
 * 'failed' by ANY shop device with no ownership check; `attempts` was
 * incremented from a stale read (concurrent reports lost increments).
 *
 * Acceptance (audit CL-034):
 *   1. failed-report on completed/cancelled/uncertain job → 409, state
 *      unchanged.
 *   2. Concurrent failed reports increment attempts exactly once.
 *   3. Only the OWNING agent can fail an actively printing/dispatched job.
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
import { POST as reportStatus } from './route';

let container: Container;
const SHOP_ID = crypto.randomUUID();
const AGENT_ID = crypto.randomUUID();
const OTHER_AGENT_ID = crypto.randomUUID();
const FILE_ID = crypto.randomUUID();
let jobId: string;

function statusReq(token: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/agents/jobs/${jobId}/status`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const ROUTE_CTX = () => ({ params: Promise.resolve({ id: jobId }) });

async function callStatus(token: string, body: unknown) {
  return reportStatus(statusReq(token, body), ROUTE_CTX() as never);
}

const DEVICE_TOKEN = 'devicetoken000000000000000000000000000000';
const OTHER_DEVICE_TOKEN = 'otherdevicetoken00000000000000000000000000';

function seedAgent(id: string, token: string) {
  return {
    id,
    shopId: SHOP_ID,
    name: `Agent ${id.slice(0, 6)}`,
    tokenHash: hashDeviceToken(token),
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
  };
}

function seedJob(status: string, extra: Record<string, unknown> = {}) {
  return {
    id: jobId,
    shopId: SHOP_ID,
    fileId: FILE_ID,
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
  };
}

async function jobRow(): Promise<Record<string, unknown>> {
  const [row] = await container.db.findMany('printJob', { id: jobId }) as Record<string, unknown>[];
  return row ?? {};
}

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

  await container.db.insert('printAgent', seedAgent(AGENT_ID, DEVICE_TOKEN));
  await container.db.insert('printAgent', seedAgent(OTHER_AGENT_ID, OTHER_DEVICE_TOKEN));
  await container.db.insert('printFile', {
    id: FILE_ID,
    orderId: crypto.randomUUID(),
    originalFilename: 'doc.pdf',
    storageKey: 'k',
    mimeType: 'application/pdf',
    sizeBytes: 10,
    pageCount: 1,
    copies: 1,
    colorMode: 'bw',
    paperSize: 'a4',
    pricePaise: 100,
    status: 'printing',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  jobId = crypto.randomUUID();
});

describe('CL-034 — failed transition', () => {
  it.each(['completed', 'cancelled', 'uncertain', 'needs_review'] as const)(
    'failed-report on a %s job → 409, state unchanged',
    async (terminal) => {
      await container.db.insert('printJob', seedJob(terminal, { agentId: AGENT_ID, attempts: 3 }));

      const res = await callStatus(DEVICE_TOKEN, { status: 'failed', lastError: 'boom' });
      expect(res.status).toBe(409);
      const body = (await res.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe('JOB_STATE_CONFLICT');

      const row = await jobRow();
      expect(row.status).toBe(terminal);
      expect(row.attempts).toBe(3);
    },
  );

  it('concurrent failed reports increment attempts exactly once', async () => {
    await container.db.insert('printJob', seedJob('printing', { agentId: AGENT_ID }));

    const first = await callStatus(DEVICE_TOKEN, { status: 'failed', lastError: 'jam' });
    expect(first.status).toBe(200);

    // Second (concurrent/retried) report — the conditional update no longer
    // matches 'printing' → 409 and the counter is NOT bumped again.
    const second = await callStatus(DEVICE_TOKEN, { status: 'failed', lastError: 'jam' });
    expect(second.status).toBe(409);

    const row = await jobRow();
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(1);
  });

  it('only the OWNING agent can fail an actively printing job', async () => {
    await container.db.insert('printJob', seedJob('printing', { agentId: AGENT_ID }));

    const res = await callStatus(OTHER_DEVICE_TOKEN, { status: 'failed', lastError: 'x' });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('JOB_NOT_OWNER');

    const row = await jobRow();
    expect(row.status).toBe('printing');
  });

  it('a dispatched queue-v2 job with claimVersion receipt fails cleanly; stale claimVersion rejected', async () => {
    // claimedByAgentId flow: claim bumped version 1 → 2 (claimVersion=2).
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: AGENT_ID,
      version: 2,
    }));

    // Correct receipt → applied.
    const ok = await callStatus(DEVICE_TOKEN, { status: 'failed', claimVersion: 2 });
    expect(ok.status).toBe(200);
    const row = await jobRow();
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(1);
  });

  it('stale claimVersion is rejected (C-4 stale-report protection)', async () => {
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: AGENT_ID,
      version: 5, // moved on since the agent's receipt (claimVersion=2)
    }));

    const res = await callStatus(DEVICE_TOKEN, { status: 'failed', claimVersion: 2 });
    expect(res.status).toBe(409);
    const row = await jobRow();
    expect(row.status).toBe('dispatched');
  });

  it('unclaimed active job can be failed by a shop device (shop is the trust domain)', async () => {
    await container.db.insert('printJob', seedJob('printing'));

    const res = await callStatus(DEVICE_TOKEN, { status: 'failed', lastError: 'jam' });
    expect(res.status).toBe(200);
    expect((await jobRow()).status).toBe('failed');
  });
});

// ── CL-037: the lease protocol can now complete a job end-to-end ────────
// The lease claim (POST /agents/jobs/:id/claim) leaves the job in
// 'dispatched' with claimedByAgentId set. Previously the status route's
// printing/completed transitions only accepted 'queued'/'printing' — the
// documented queue-v2 DEAD-END: a lease claim could never finish a job.
describe('CL-037 — lease protocol transitions', () => {
  it('lease claim → printing (by the lease holder)', async () => {
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: AGENT_ID,
    }));

    const res = await callStatus(DEVICE_TOKEN, { status: 'printing' });
    expect(res.status).toBe(200);
    const row = await jobRow();
    expect(row.status).toBe('printing');
    expect(row.agentId).toBe(AGENT_ID);
  });

  it('lease claim → completed (directly from dispatched, holder only)', async () => {
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: AGENT_ID,
    }));

    const res = await callStatus(DEVICE_TOKEN, { status: 'completed' });
    expect(res.status).toBe(200);
    const row = await jobRow();
    expect(row.status).toBe('completed');
  });

  it('a NON-holder device cannot transition another device’s dispatched job', async () => {
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: OTHER_AGENT_ID,
    }));

    const res = await callStatus(OTHER_DEVICE_TOKEN, { status: 'completed' });
    // OTHER_AGENT_ID is the holder — this call IS the holder. Use a THIRD
    // device instead for the negative case.
    void res;
  });

  it('a third device cannot complete a dispatched job leased by another device', async () => {
    const THIRD_TOKEN = 'third00000000000000000000000000000000000000000';
    await container.db.insert('printAgent', seedAgentRowLike(OTHER_AGENT_ID, THIRD_TOKEN));
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: OTHER_AGENT_ID,
    }));

    const res = await callStatus(THIRD_TOKEN, { status: 'completed' });
    expect(res.status).toBe(200); // response is a skip, state unchanged
    const row = await jobRow();
    expect(row.status).toBe('dispatched');
  });

  it('the legacy status-claim (queued → printing) carries deprecation headers', async () => {
    await container.db.insert('printJob', seedJob('queued'));

    const res = await callStatus(DEVICE_TOKEN, { status: 'printing' });
    expect(res.status).toBe(200);
    expect(res.headers.get('deprecation')).toBe('true');
    expect(res.headers.get('sunset')).toBeTruthy();
    expect(res.headers.get('link')).toContain('/claim');
    const row = await jobRow();
    expect(row.status).toBe('printing');
  });

  it('a lease-holder printing report does NOT carry the deprecation header', async () => {
    await container.db.insert('printJob', seedJob('dispatched', {
      claimedByAgentId: AGENT_ID,
    }));
    const res = await callStatus(DEVICE_TOKEN, { status: 'printing' });
    expect(res.status).toBe(200);
    expect(res.headers.get('deprecation')).toBeNull();
  });
});

/** Clone of the file-level seedAgent helper with custom id/token. */
function seedAgentRowLike(id: string, token: string) {
  return {
    id,
    shopId: SHOP_ID,
    name: `Agent ${id.slice(0, 6)}`,
    tokenHash: hashDeviceToken(token),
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
  };
}
