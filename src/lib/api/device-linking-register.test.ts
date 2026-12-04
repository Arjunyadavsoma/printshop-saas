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
  StubLoggerAdapter,
  UpiDeepLinkPaymentAdapter,
} from '@platform/adapters';
import { JsonConsoleLogger } from '@/lib/logger/json-logger.adapter';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { DbRefreshTokenStore } from '@/lib/auth/refresh-token-store';
import { PaymentAdapterRegistry } from '@/lib/payments/registry';
import type { Container } from '@/lib/container';
import { POST as registerRoute } from '@/app/api/v1/agents/register/route';
import { GET as agentsMeRoute } from '@/app/api/v1/agents/me/route';

/**
 * Device-linking (Phase 2) — /agents/register + /agents/me contract tests.
 *
 * docs/device-linking/API-CONTRACTS.md §2/§3 + §7 fixture list:
 *   register: unauthenticated · dead session · shop resolved SERVER-side
 *             · machineId dedupe → 409 DEVICE_ALREADY_LINKED (details carry
 *             the existing row) · disabled rows don't block · legacy
 *             no-machineId callers unaffected · entitlement · token
 *             returned once and never hashed-echoed · success audit.
 *   agents/me: valid token → 200 non-secret shape · invalid → 401 ·
 *             disabled → 403 · deleted row → 401 · no hash/pepper in payload.
 */

let auth: JwtAuthAdapter;
let shopId: string;
let userId: string;
let ownerToken: string;
let otherShopId: string;
let otherUserId: string;
let otherOwnerToken: string;
let testIp: string;

function authedReq(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): NextRequest {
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

function deviceReq(method: string, path: string, token: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
}

async function seedShopAndOwner(label: string): Promise<{ sid: string; uid: string; token: string }> {
  const owner = await repos.users.create(
    { email: `dl-${label}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `Link Shop ${label}`, slug: `dl-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId: sid, role: 'owner' });
  return { sid, uid: owner.id, token: access.token };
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
  testIp = `10.9.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;

  const a = await seedShopAndOwner('alpha');
  shopId = a.sid; userId = a.uid; ownerToken = a.token;
  const b = await seedShopAndOwner('beta');
  otherShopId = b.sid; otherUserId = b.uid; otherOwnerToken = b.token;
});

describe('Phase 2 — POST /api/v1/agents/register (device linking)', () => {
  it('rejects unauthenticated registration with 401', async () => {
    const req = new NextRequest('http://localhost:3000/api/v1/agents/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
      body: JSON.stringify({ name: 'Shop PC' }),
    });
    const res = await registerRoute(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(401);
  });

  it('rejects a dead/garbage session token with 401', async () => {
    const res = await registerRoute(
      authedReq('not-a-jwt', 'POST', '/api/v1/agents/register', { name: 'Shop PC' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });

  it('registers an account-authed device and returns the token exactly once', async () => {
    const res = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', {
        name: 'SHOP-FRONT-PC', os: 'win32', version: '1.0.3', machineId: 'b0f4a1c2-3d4e-5f60-7a8b-9c0d1e2f3a4b',
      }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.agentId).toBeTruthy();
    // 256-bit CSPRNG hex token, returned ONCE
    expect(body.data.deviceToken).toMatch(/^[0-9a-f]{64}$/);
    expect(body.data.shopId).toBe(shopId);

    // The stored row carries the HASH and the machineId — never the token
    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents).toHaveLength(1);
    expect(agents[0].tokenHash).toBe(hashDeviceToken(body.data.deviceToken));
    expect(agents[0].tokenHash).not.toContain(body.data.deviceToken);
    expect(agents[0].machineId).toBe('b0f4a1c2-3d4e-5f60-7a8b-9c0d1e2f3a4b');
  });

  it('answers 409 DEVICE_ALREADY_LINKED when the SAME machine registers twice (details carry the existing row)', async () => {
    const machineId = 'machine-aaa-bbb-ccc';
    const r1 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Front PC', machineId }),
      { params: Promise.resolve({}) },
    );
    expect(r1.status).toBe(200);

    const r2 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Front PC again', machineId }),
      { params: Promise.resolve({}) },
    );
    expect(r2.status).toBe(409);
    const body = await r2.json();
    expect(body.error.code).toBe('DEVICE_ALREADY_LINKED');
    expect(body.error.details.existingAgentId).toBeTruthy();
    expect(typeof body.error.details.existingName).toBe('string');

    // Exactly ONE row exists for that machine — no silent second row
    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents).toHaveLength(1);
  });

  it('allows a fresh registration when the existing row for that machine is DISABLED (freed slot)', async () => {
    const machineId = 'machine-ddd-eee-fff';
    const r1 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Old PC', machineId }),
      { params: Promise.resolve({}) },
    );
    expect(r1.status).toBe(200);
    const first = await r1.json();
    await repos.printAgents.update(first.data.agentId, { isEnabled: false, isOnline: false });

    const r2 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'New PC', machineId }),
      { params: Promise.resolve({}) },
    );
    expect(r2.status).toBe(200);
    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents.filter((a) => a.isEnabled !== false)).toHaveLength(1);
  });

  it('keeps legacy behavior for clients that send no machineId (dedupe skipped, quota still enforced)', async () => {
    const r1 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Legacy One', os: 'win32' }),
      { params: Promise.resolve({}) },
    );
    expect(r1.status).toBe(200);
    // Free tier: second device (no machineId) still hits the quota wall —
    // Phase H: numeric maxDevices gate (legacy floor 1) → 402 QUOTA_EXCEEDED
    // with the upsell payload, instead of the old 403 ENTITLEMENT_REQUIRED.
    const r2 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Legacy Two' }),
      { params: Promise.resolve({}) },
    );
    expect(r2.status).toBe(402);
    const err = await r2.json();
    expect(err.error.code).toBe('QUOTA_EXCEEDED');
    expect(err.error.details).toMatchObject({ quota: 'maxDevices', limit: 1, current: 1 });
  });

  it('never blocks an EXISTING machine re-link on quota (409 dedupe answers before the quota gate)', async () => {
    // Phase H acceptance: an expired/over-quota shop must not be locked out
    // of its EXISTING devices. The machineId dedupe runs BEFORE the quota
    // gate, so a machine whose ENABLED row exists answers 409
    // DEVICE_ALREADY_LINKED — never 402 — even with the shop at its limit.
    const machineId = 'machine-relink-exempt';
    const r1 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Front PC', machineId }),
      { params: Promise.resolve({}) },
    );
    expect(r1.status).toBe(200);

    // Shop is now AT its free-plan limit (1 enabled device).
    const r2 = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Front PC again', machineId }),
      { params: Promise.resolve({}) },
    );
    expect(r2.status).toBe(409); // dedupe wins — NOT the 402 quota denial
    expect((await r2.json()).error.code).toBe('DEVICE_ALREADY_LINKED');
  });

  it('resolves the shop SERVER-SIDE from the session — a caller cannot register into another shop', async () => {
    // The beta owner registers with a body that LIES about intent (no shop
    // field exists in the schema, but even if one were smuggled in extra
    // fields Zod strips it). The row must land in the CALLER's shop.
    const res = await registerRoute(
      authedReq(otherOwnerToken, 'POST', '/api/v1/agents/register', {
        name: 'Beta PC', machineId: 'machine-beta-001', shopId: shopId, // smuggled — must be ignored
      }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.shopId).toBe(otherShopId);
    const agents = await repos.printAgents.listByShop(shopId);
    expect(agents).toHaveLength(0);
  });

  it('writes a device.registered audit event on success (no token material)', async () => {
    await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Audited PC', machineId: 'machine-audit-01' }),
      { params: Promise.resolve({}) },
    );
    const entries = await repos.audit.findByAction('device.registered');
    expect(entries.length).toBeGreaterThanOrEqual(1);
    const entry = entries.find((e) => e.shopId === shopId);
    expect(entry).toBeTruthy();
    expect(entry!.entityType).toBe('PrintAgent');
    const meta = JSON.stringify(entry!.metadata);
    expect(meta).toContain('Audited PC');
    expect(meta).toContain('machine-audit-01');
    // NEVER the token or its hash
    const agents = await repos.printAgents.listByShop(shopId);
    expect(meta).not.toContain(agents[0].tokenHash);
  });

  it('rate-limits registration storms per source IP (429 after the cap)', async () => {
    // 10/hour cap on the agent-register scope. First call already consumed
    // one slot in earlier tests of THIS beforeEach? No — fresh container per
    // test; but the rate limiter keys on IP and this test issues 11 calls.
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      // Each call with a distinct machineId would create rows — but the
      // entitlement wall rejects the 2nd+ (free tier), which is fine: we
      // only assert that the RATE LIMIT eventually fires with 429.
      const res = await registerRoute(
        authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: `Storm PC ${i}`, machineId: `machine-storm-${i}` }),
        { params: Promise.resolve({}) },
      );
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});

describe('Phase 2 — GET /api/v1/agents/me (current-device status)', () => {
  async function linkDevice(machineId = 'machine-me-001'): Promise<{ agentId: string; token: string }> {
    const res = await registerRoute(
      authedReq(ownerToken, 'POST', '/api/v1/agents/register', { name: 'Me PC', machineId, version: '1.0.3' }),
      { params: Promise.resolve({}) },
    );
    const body = await res.json();
    return { agentId: body.data.agentId, token: body.data.deviceToken };
  }

  it('returns the non-secret status shape for a valid device token', async () => {
    const { agentId, token } = await linkDevice();
    // A heartbeat-less fresh device is offline by presence, enabled by state
    const res = await agentsMeRoute(deviceReq('GET', '/api/v1/agents/me', token), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.agentId).toBe(agentId);
    expect(body.data.name).toBe('Me PC');
    expect(body.data.shopId).toBe(shopId);
    expect(body.data.shopName).toContain('Link Shop');
    expect(body.data.isEnabled).toBe(true);
    expect(body.data.presence).toBe('offline'); // never heartbeated
    expect(typeof body.data.serverTime).toBe('string');
    // machineId round-trips (non-secret by design)
    expect(body.data.machineId).toBe('machine-me-001');
    // NEVER token material or hash
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(token);
    expect(raw).not.toContain(hashDeviceToken(token));
  });

  it('reports fresh presence after a heartbeat updates lastSeenAt', async () => {
    const { token } = await linkDevice('machine-me-002');
    const agents = await repos.printAgents.listByShop(shopId);
    await repos.printAgents.update(agents[0].id, { lastSeenAt: new Date(), isOnline: true });
    const res = await agentsMeRoute(deviceReq('GET', '/api/v1/agents/me', token), { params: Promise.resolve({}) });
    const body = await res.json();
    expect(body.data.presence).toBe('fresh');
    expect(body.data.isEnabled).toBe(true);
  });

  it('answers 401 DEVICE_TOKEN_INVALID for an unknown/revoked token (row deleted)', async () => {
    const { agentId, token } = await linkDevice('machine-me-003');
    // Dashboard revocation = row deletion
    await getContainer().db.delete('printAgent', { id: agentId });
    const res = await agentsMeRoute(deviceReq('GET', '/api/v1/agents/me', token), { params: Promise.resolve({}) });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('DEVICE_TOKEN_INVALID');
  });

  it('answers 403 DEVICE_DISABLED for an admin-disabled device', async () => {
    const { agentId, token } = await linkDevice('machine-me-004');
    await repos.printAgents.update(agentId, { isEnabled: false, isOnline: false });
    const res = await agentsMeRoute(deviceReq('GET', '/api/v1/agents/me', token), { params: Promise.resolve({}) });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('DEVICE_DISABLED');
  });

  it('answers 401 DEVICE_TOKEN_MISSING without a token', async () => {
    const res = await agentsMeRoute(deviceReq('GET', '/api/v1/agents/me', ''), { params: Promise.resolve({}) });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('DEVICE_TOKEN_MISSING');
  });

  it('a device from another shop can only ever see its OWN row (token-hash scoping)', async () => {
    const beta = await (async () => {
      const res = await registerRoute(
        authedReq(otherOwnerToken, 'POST', '/api/v1/agents/register', { name: 'Beta Me PC', machineId: 'machine-me-beta' }),
        { params: Promise.resolve({}) },
      );
      return (await res.json()).data;
    })();
    const res = await agentsMeRoute(deviceReq('GET', '/api/v1/agents/me', beta.deviceToken), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.shopId).toBe(otherShopId);
    expect(body.data.shopName).not.toContain('alpha');
  });
});
