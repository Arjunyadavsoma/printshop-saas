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
import { GET as shopSnapshotRoute } from '@/app/api/v1/companion/shop-snapshot/route';
import { GET as pendingJobsRoute } from '@/app/api/v1/agents/jobs/pending/route';

/**
 * Device-auth matrix for the companion data path (Phase 7 of the 2026-12-01
 * production incident): /companion/shop-snapshot and /agents/jobs/pending
 * under every device-credential state — the exact gates PrintEXE's sync
 * engine depends on after pairing:
 *   valid token → 200 with the device's OWN shop data
 *   invalid token → 401 (never partial data)
 *   disabled device → 403 DEVICE_DISABLED
 *   cross-shop isolation → a device can only ever resolve its own shop
 *   authoritative empty → 200 with orders: [] (the client clears stale data)
 */
let shopId: string;
let agentId: string;
let deviceToken: string;
let otherShopId: string;
let otherAgentId: string;
let otherDeviceToken: string;
let testIp: string;

function deviceReq(method: string, path: string, token: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-forwarded-for': testIp,
    },
  });
}

async function seedShop(name: string) {
  const container = getContainer();
  const auth = container.auth;
  const owner = await repos.users.create(
    { email: `snap-${name}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name, slug: `snap-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  return sid;
}

async function seedAgent(sid: string, name: string, overrides: Record<string, unknown> = {}) {
  const container = getContainer();
  const aid = crypto.randomUUID();
  await container.db.insert('printAgent', {
    id: aid, shopId: sid, name,
    tokenHash: hashDeviceToken(`${name}-token-${aid}`),
    prevTokenHash: null, tokenRotatedAt: null,
    lastSeenAt: null, printerName: null, isOnline: false, isEnabled: true,
    version: null, os: 'win32', createdAt: new Date(), updatedAt: new Date(),
    ...overrides,
  });
  return { aid, token: `${name}-token-${aid}` };
}

async function seedOrder(sid: string, status = 'paid') {
  const container = getContainer();
  const orderId = crypto.randomUUID();
  await container.db.insert('order', {
    id: orderId, shopId: sid, customerToken: 'tok-' + orderId.slice(0, 8), status,
    totalAmountPaise: 10000, currency: 'INR', createdAt: new Date(), updatedAt: new Date(),
  });
  return orderId;
}

beforeEach(async () => {
  const db = new InMemoryDatabaseAdapter();
  const cache = new InMemoryCacheAdapter();
  const auth = new JwtAuthAdapter(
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

  testIp = `10.7.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  shopId = await seedShop('Snapshot Shop');
  otherShopId = await seedShop('Other Shop');
  const a = await seedAgent(shopId, 'device-under-test');
  const b = await seedAgent(otherShopId, 'other-shop-device');
  agentId = a.aid; deviceToken = a.token;
  otherAgentId = b.aid; otherDeviceToken = b.token;
});

describe('Phase 7 device-auth matrix — /companion/shop-snapshot', () => {
  it('a valid device token returns its OWN shop + orders', async () => {
    await seedOrder(shopId);
    const res = await shopSnapshotRoute(deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken), {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.shop.name).toBe('Snapshot Shop');
    expect(body.data.orders.length).toBe(1);
  });

  it('an invalid token is rejected 401 with NO data', async () => {
    const res = await shopSnapshotRoute(deviceReq('GET', '/api/v1/companion/shop-snapshot', 'not-a-real-token'), {} as never);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.data).toBeUndefined();
  });

  it('a disabled device is rejected 403 DEVICE_DISABLED', async () => {
    await getContainer().db.update('printAgent', { id: agentId }, { isEnabled: false } as never);
    const res = await shopSnapshotRoute(deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken), {} as never);
    expect(res.status).toBe(403);
    const body = await res.json();
    // The envelope code is FORBIDDEN; the machine-readable marker lives in the message.
    expect(String(body.error?.message)).toContain('DEVICE_DISABLED');
  });

  it('a device can never resolve another shop — cross-shop isolation', async () => {
    await seedOrder(otherShopId);
    await seedOrder(shopId);
    // The other shop's device asks for a snapshot: it gets ITS OWN shop,
    // never Snapshot Shop's orders.
    const res = await shopSnapshotRoute(deviceReq('GET', '/api/v1/companion/shop-snapshot', otherDeviceToken), {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.shop.name).toBe('Other Shop');
    expect(body.data.orders.length).toBe(1); // its own order only
  });

  it('an authoritative EMPTY snapshot returns 200 with orders: [] (client clears stale data)', async () => {
    // No orders seeded for this shop.
    const res = await shopSnapshotRoute(deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken), {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.shop.name).toBe('Snapshot Shop');
    expect(body.data.orders).toEqual([]);
  });
});

describe('Phase 7 device-auth matrix — /agents/jobs/pending', () => {
  it('a valid device token is authorized (200, empty queue is valid)', async () => {
    const res = await pendingJobsRoute(deviceReq('GET', '/api/v1/agents/jobs/pending', deviceToken), {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data.jobs)).toBe(true);
  });

  it('an invalid token is rejected 401', async () => {
    const res = await pendingJobsRoute(deviceReq('GET', '/api/v1/agents/jobs/pending', 'garbage'), {} as never);
    expect(res.status).toBe(401);
  });

  it('a disabled device cannot poll jobs', async () => {
    await getContainer().db.update('printAgent', { id: agentId }, { isEnabled: false } as never);
    const res = await pendingJobsRoute(deviceReq('GET', '/api/v1/agents/jobs/pending', deviceToken), {} as never);
    expect(res.status).toBe(403);
  });
});
