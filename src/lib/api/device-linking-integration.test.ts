import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getContainer, setContainerForTesting } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { hashDeviceToken } from '@/lib/api/device-token';
import {
  InMemoryDatabaseAdapter,
  InMemoryCacheAdapter,
  InMemoryStorageAdapter,
  InMemoryRealtimeAdapter,
  InMemoryQueueAdapter,
  StubEmailAdapter,
  StubSmsAdapter,
  UpiDeepLinkPaymentAdapter,
} from '@platform/adapters';
import { JsonConsoleLogger } from '@/lib/logger/json-logger.adapter';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { DbRefreshTokenStore } from '@/lib/auth/refresh-token-store';
import { PaymentAdapterRegistry } from '@/lib/payments/registry';
import type { Container } from '@/lib/container';
import { POST as registerRoute } from '@/app/api/v1/agents/register/route';
import { GET as agentsMeRoute } from '@/app/api/v1/agents/me/route';
import { POST as heartbeatRoute } from '@/app/api/v1/agents/heartbeat/route';
import { DELETE as revokeRoute } from '@/app/api/v1/agents/[id]/route';

/**
 * Device-linking (Phase 6) — CROSS-ENDPOINT INTEGRATION coverage.
 *
 * Where device-linking-register.test.ts asserts each endpoint's contract in
 * isolation, this file proves the LIFECYCLE invariants that only hold when
 * multiple endpoints cooperate (docs/device-linking/API-CONTRACTS.md §2–§6):
 *
 *   - registration concurrency: two simultaneous "Link this device" calls
 *     from ONE machine cannot mint two rows (dedupe race, not just sequence)
 *   - revocation lifecycle: register → heartbeat OK → DELETE → heartbeat
 *     401 DEVICE_TOKEN_INVALID + /agents/me 401, the PrintEXE self-discovery
 *     contract for revocation when Socket.IO is down
 *   - queued jobs assigned to a revoked agent return to the queue
 *   - tenant isolation on revocation: another owner's DELETE is a 404
 *   - IDENTITY INDEPENDENCE (the program's core security property):
 *     (a) the device credential keeps working after the account's refresh
 *         session is destroyed — device auth never consults the account
 *     (b) the account session keeps working after the device is revoked —
 *         the shopkeeper can immediately register a replacement device
 *   - disabled device: heartbeat 403 DEVICE_DISABLED + /agents/me 403
 *   - machineId dedupe is SHOP-SCOPED: the same physical machine may be
 *     linked to two different shops (franchise chains) without a 409
 *   - revocation audit event (agent.revoke) records the action
 *
 * These tests mirror the exact PrintEXE client journey (LinkingService):
 * register → validate → operate → unlink/revoke → re-link.
 */

let auth: JwtAuthAdapter;
let shopId: string;
let userId: string;
let ownerToken: string;
let otherShopId: string;
let otherOwnerToken: string;
let testIp: string;

function authedReq(token: string, method: string, path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-forwarded-for': testIp,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function deviceReq(method: string, path: string, token: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function seedShopAndOwner(label: string): Promise<{ sid: string; uid: string; token: string }> {
  const owner = await repos.users.create(
    { email: `dlx-${label}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `LinkX Shop ${label}`, slug: `dlx-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId: sid, role: 'owner' });
  return { sid, uid: owner.id, token: access.token };
}

/** Register a device and return { agentId, deviceToken }. */
async function registerDevice(
  token: string,
  name: string,
  machineId?: string,
): Promise<{ agentId: string; deviceToken: string }> {
  const res = await registerRoute(
    authedReq(token, 'POST', '/api/v1/agents/register', {
      name, os: 'win32', version: '1.0.3', ...(machineId ? { machineId } : {}),
    }),
    { params: Promise.resolve({}) },
  );
  expect(res.status).toBe(200);
  const body = await res.json();
  return { agentId: body.data.agentId, deviceToken: body.data.deviceToken };
}

async function seedQueuedJob(sid: string, agentId: string): Promise<string> {
  const container = getContainer();
  const orderId = crypto.randomUUID();
  const fileId = crypto.randomUUID();
  await container.db.insert('printFile', {
    id: fileId, orderId, originalFilename: 'doc.pdf', storageKey: 'shop/doc.pdf',
    mimeType: 'application/pdf', sizeBytes: 1000, pageCount: 1, copies: 1,
    colorMode: 'bw', duplex: false, paperSize: 'a4', pageRange: null,
    status: 'queued', createdAt: new Date(), updatedAt: new Date(),
  } as never);
  const jobId = crypto.randomUUID();
  await container.db.insert('printJob', {
    id: jobId, shopId: sid, fileId, agentId, status: 'queued',
    attempts: 0, lastError: null, queuedAt: new Date(), startedAt: null, completedAt: null,
    createdAt: new Date(), updatedAt: new Date(),
  } as never);
  return jobId;
}

beforeEach(async () => {
  const db = new InMemoryDatabaseAdapter();
  const cache = new InMemoryCacheAdapter();
  auth = new JwtAuthAdapter(
    { accessSecret: 'test-access-secret-32-chars', refreshSecret: 'test-refresh-secret-32-chars', accessTtlSeconds: 900, refreshTtlSeconds: 2592000 },
    cache,
    new DbRefreshTokenStore(db),
  );
  const container: Container = {
    db, storage: new InMemoryStorageAdapter(),
    payment: new UpiDeepLinkPaymentAdapter(),
    paymentRegistry: new PaymentAdapterRegistry(),
    realtime: new InMemoryRealtimeAdapter(), cache,
    queue: new InMemoryQueueAdapter(),
    email: new StubEmailAdapter(), sms: new StubSmsAdapter(),
    logger: new JsonConsoleLogger({ service: 'test' }),
    auth,
  };
  setContainerForTesting(container);
  testIp = `10.11.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;

  const a = await seedShopAndOwner('alpha');
  shopId = a.sid; userId = a.uid; ownerToken = a.token;
  const b = await seedShopAndOwner('beta');
  otherShopId = b.sid; otherOwnerToken = b.token;
});

describe('Phase 6 — concurrent registration race (one machine, simultaneous links)', () => {
  it('two PARALLEL registers with the same machineId produce exactly one row — one 200, one 409', async () => {
    const machineId = 'machine-race-001';
    // Two simultaneous "Link this device" clicks (double-fire, retry race).
    // The sequential dedupe test exists (Phase 2); this proves the race path.
    const [r1, r2] = await Promise.all([
      registerRoute(
        authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Front PC', machineId }),
        { params: Promise.resolve({}) },
      ),
      registerRoute(
        authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Front PC', machineId }),
        { params: Promise.resolve({}) },
      ),
    ]);
    const statuses = [r1.status, r2.status].sort();
    // Exactly one registration wins; the loser sees 409 DEVICE_ALREADY_LINKED.
    // (Both-200 would mean a duplicate row; both-409 would mean neither linked.)
    expect(statuses).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    const errBody = await loser.json();
    expect(errBody.error.code).toBe('DEVICE_ALREADY_LINKED');
    expect(errBody.error.details.existingAgentId).toBeTruthy();

    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents).toHaveLength(1);
    expect(agents[0].machineId).toBe(machineId);
  });

  it('post-insert entitlement reconciliation closes the TOCTOU window (deterministic stale-read simulation)', async () => {
    // First device: allowed (free tier). This row is fully committed before
    // the race begins.
    await registerDevice(ownerToken, 'PC A', 'machine-a-race');

    // Simulate the exact TOCTOU window: request B's PRE-CHECK reads a stale
    // (empty) device list — the interleaving the pre-check cannot defend
    // against. The reconciliation call inside the SAME request must then see
    // the REAL state (2 enabled rows), disable B's row, audit
    // device.limit_disabled, and answer 402 (Phase H: the numeric quota
    // denial). Deterministic: within request B
    // the pre-check is listByShop call #1, the reconciliation is call #2.
    const repoAny = repos.printAgents as unknown as {
      listByShop: (sid: string) => Promise<{ isEnabled?: boolean | null }[]>;
    };
    const original = repoAny.listByShop.bind(repoAny);
    let callsInB = 0;
    repoAny.listByShop = async (sid: string) => {
      callsInB++;
      if (callsInB === 1) return []; // the stale read (both racers saw zero)
      return original(sid);          // the reconciliation read: REAL state
    };
    try {
      const r2 = await registerRoute(
        authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'PC B', machineId: 'machine-b-race' }),
        { params: Promise.resolve({}) },
      );
      // Phase H: the reconciliation denial is the numeric quota error —
      // 402 QUOTA_EXCEEDED (was 403 ENTITLEMENT_REQUIRED under the boolean
      // gate) with the upsell payload.
      expect(r2.status).toBe(402);
      const err = await r2.json();
      expect(err.error.code).toBe('QUOTA_EXCEEDED');
      expect(err.error.details).toMatchObject({ quota: 'maxDevices', limit: 1 });
    } finally {
      repoAny.listByShop = original;
    }

    // The over-limit row was disabled — exactly ONE enabled device remains.
    const agents = await repos.printAgents.listByShop(shopId);
    const enabled = agents.filter((a) => a.isEnabled !== false);
    expect(enabled).toHaveLength(1);
    expect(enabled[0].machineId).toBe('machine-a-race');

    // The reconciliation audit proves the loser was disabled by THIS guard
    // (not by the pre-check, which had passed on the stale read).
    const audits = await repos.audit.findByAction('device.limit_disabled');
    expect(audits).toHaveLength(1);
    expect(audits[0].entityId).toBe(agents.find((a) => a.isEnabled === false)!.id);
  });
});

describe('Phase 6 — revocation lifecycle (register → heartbeat → DELETE → rejected)', () => {
  it('a revoked device token is immediately rejected on heartbeat AND /agents/me with 401 DEVICE_TOKEN_INVALID', async () => {
    const { agentId, deviceToken } = await registerDevice(ownerToken, 'Shop PC', 'machine-rev-1');

    // Pre-revocation: both device-authed endpoints answer for this token.
    const hbBefore = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', deviceToken, { printerName: 'HP LaserJet' }),
      { params: Promise.resolve({}) },
    );
    expect(hbBefore.status).toBe(200);
    const meBefore = await agentsMeRoute(
      deviceReq('GET', '/api/v1/agents/me', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(meBefore.status).toBe(200);

    // Shopkeeper revokes from the dashboard (DELETE /agents/{id}).
    const del = await revokeRoute(
      authedReq(ownerToken, 'DELETE', `/api/v1/agents/${agentId}`),
      { params: Promise.resolve({ id: agentId }) },
    );
    expect(del.status).toBe(200);
    const delBody = await del.json();
    expect(delBody.data.revoked).toBe(true);

    // Post-revocation: the SAME token is dead everywhere — this is
    // PrintEXE's self-discovery path when the Socket.IO push is missed.
    const hbAfter = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', deviceToken, { printerName: 'HP LaserJet' }),
      { params: Promise.resolve({}) },
    );
    expect(hbAfter.status).toBe(401);
    const hbErr = await hbAfter.json();
    expect(hbErr.error.code).toBe('DEVICE_TOKEN_INVALID');

    const meAfter = await agentsMeRoute(
      deviceReq('GET', '/api/v1/agents/me', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(meAfter.status).toBe(401);
    const meErr = await meAfter.json();
    expect(meErr.error.code).toBe('DEVICE_TOKEN_INVALID');
    // No data leakage in the rejection envelope.
    expect(meErr.data ?? meErr.error.details).toBeFalsy();
  });

  it('queued jobs assigned to the revoked agent are returned to the queue (agentId null)', async () => {
    const { agentId } = await registerDevice(ownerToken, 'Shop PC', 'machine-rev-2');
    const jobId = await seedQueuedJob(shopId, agentId);

    const del = await revokeRoute(
      authedReq(ownerToken, 'DELETE', `/api/v1/agents/${agentId}`),
      { params: Promise.resolve({ id: agentId }) },
    );
    expect(del.status).toBe(200);

    const container = getContainer();
    const job = await container.db.findOne<{ agentId: string | null; status: string }>('printJob', { id: jobId });
    expect(job).not.toBeNull();
    expect(job!.agentId).toBeNull();
    expect(job!.status).toBe('queued');
  });

  it('revocation is tenant-isolated: another shop owner cannot revoke the device (404)', async () => {
    const { agentId } = await registerDevice(ownerToken, 'Shop PC', 'machine-rev-3');

    const del = await revokeRoute(
      authedReq(otherOwnerToken, 'DELETE', `/api/v1/agents/${agentId}`),
      { params: Promise.resolve({ id: agentId }) },
    );
    expect(del.status).toBe(404);

    // The device row survives the cross-tenant attempt.
    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents).toHaveLength(1);
  });

  it('revocation writes an agent.revoke audit event (non-secret payload)', async () => {
    const { agentId, deviceToken } = await registerDevice(ownerToken, 'Audit PC', 'machine-rev-4');
    await revokeRoute(
      authedReq(ownerToken, 'DELETE', `/api/v1/agents/${agentId}`),
      { params: Promise.resolve({ id: agentId }) },
    );

    const entries = await repos.audit.findByAction('agent.revoke');
    expect(entries).toHaveLength(1);
    expect(entries[0].shopId).toBe(shopId);
    // The audit metadata never carries token material.
    const meta = JSON.stringify(entries[0].metadata ?? {});
    expect(meta).not.toContain(deviceToken);
    expect(meta).not.toContain(hashDeviceToken(deviceToken));
  });
});

describe('Phase 6 — identity independence (account session vs device credential)', () => {
  it('(a) the device credential survives account-session death — heartbeat never consults the account', async () => {
    const { deviceToken } = await registerDevice(ownerToken, 'Shop PC', 'machine-indep-1');

    // Simulate total account-session death: destroy every refresh token
    // the account holds. Device auth (withDeviceAuth) resolves the agent
    // purely from the token HASH — the account principal is never read.
    const container = getContainer();
    const sessions = await container.db.findMany('refreshToken', { userId } as never);
    for (const s of sessions) {
      await container.db.delete('refreshToken', { id: (s as { id: string }).id });
    }

    const hb = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', deviceToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(hb.status).toBe(200);

    const me = await agentsMeRoute(
      deviceReq('GET', '/api/v1/agents/me', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(me.status).toBe(200);
    const body = await me.json();
    expect(body.data.isEnabled).toBe(true);
  });

  it('(b) the account session survives device revocation — the owner can immediately register a replacement', async () => {
    const { agentId } = await registerDevice(ownerToken, 'Old PC', 'machine-indep-2');
    const del = await revokeRoute(
      authedReq(ownerToken, 'DELETE', `/api/v1/agents/${agentId}`),
      { params: Promise.resolve({ id: agentId }) },
    );
    expect(del.status).toBe(200);

    // The SAME account session registers the replacement device —
    // revoking a device must never cascade into the account identity.
    const replacement = await registerDevice(ownerToken, 'New PC', 'machine-indep-2');
    expect(replacement.agentId).toBeTruthy();
    expect(replacement.deviceToken).toMatch(/^[0-9a-f]{64}$/);

    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents).toHaveLength(1); // old row deleted, replacement present
    expect(agents[0].machineId).toBe('machine-indep-2');
  });
});

describe('Phase 6 — disabled-device lifecycle', () => {
  it('a disabled device is rejected 403 DEVICE_DISABLED on heartbeat and /agents/me, and recovers when re-enabled', async () => {
    const { agentId, deviceToken } = await registerDevice(ownerToken, 'Shop PC', 'machine-dis-1');

    await repos.printAgents.update(agentId, { isEnabled: false, isOnline: false });

    const hb = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', deviceToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(hb.status).toBe(403);
    const hbErr = await hb.json();
    expect(hbErr.error.code).toBe('DEVICE_DISABLED');

    const me = await agentsMeRoute(
      deviceReq('GET', '/api/v1/agents/me', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(me.status).toBe(403);
    const meErr = await me.json();
    expect(meErr.error.code).toBe('DEVICE_DISABLED');

    // Shopkeeper re-enables → the SAME credential works again (disabled is
    // an admin decision, not a credential death — PrintEXE's
    // StartDisabledRecoveryWatch depends on this).
    await repos.printAgents.update(agentId, { isEnabled: true });
    const hb2 = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', deviceToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(hb2.status).toBe(200);
  });
});

describe('Phase 6 — machineId dedupe scope', () => {
  it('the same machineId can be linked to TWO DIFFERENT shops (dedupe is shop-scoped)', async () => {
    const machineId = 'machine-shared-001';
    const inA = await registerDevice(ownerToken, 'Franchise PC', machineId);
    const inB = await registerDevice(otherOwnerToken, 'Franchise PC', machineId);

    expect(inA.agentId).not.toBe(inB.agentId);
    expect((await repos.printAgents.listByShop(shopId))).toHaveLength(1);
    expect((await repos.printAgents.listByShop(otherShopId))).toHaveLength(1);

    // Both device credentials operate independently within their shops.
    const hbA = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', inA.deviceToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(hbA.status).toBe(200);
    const hbB = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', inB.deviceToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(hbB.status).toBe(200);
  });

  it('a re-registered machine (after unlink) gets a NEW token — the old token is dead even though the machineId matches', async () => {
    const { agentId: oldId, deviceToken: oldToken } = await registerDevice(ownerToken, 'PC', 'machine-rel-1');
    await revokeRoute(
      authedReq(ownerToken, 'DELETE', `/api/v1/agents/${oldId}`),
      { params: Promise.resolve({ id: oldId }) },
    );

    const { deviceToken: newToken } = await registerDevice(ownerToken, 'PC', 'machine-rel-1');
    expect(newToken).not.toBe(oldToken);

    const oldHb = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', oldToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(oldHb.status).toBe(401);

    const newHb = await heartbeatRoute(
      deviceReq('POST', '/api/v1/agents/heartbeat', newToken, { printerName: 'HP' }),
      { params: Promise.resolve({}) },
    );
    expect(newHb.status).toBe(200);
  });
});
