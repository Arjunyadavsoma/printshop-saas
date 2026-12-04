import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { setContainerForTesting } from '@/lib/container';
import { repos } from '@/lib/repositories';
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
import { GET as companionDevicesRoute } from '@/app/api/v1/companion/devices/route';
import { POST as registerRoute } from '@/app/api/v1/agents/register/route';

/**
 * Unified-shopkeeper M4 (Windows DevicesView data source) — the companion
 * shop-devices read surface.
 *
 *   - a paired device sees its shop's devices (name/presence/version) —
 *     never token material
 *   - scoped to the AGENT's shop (shop B's device never sees shop A rows)
 *   - unauthenticated caller → 401
 */

let auth: JwtAuthAdapter;
let ownerToken: string;
let otherOwnerToken: string;

function authedReq(token: string, method: string, path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function deviceReq(path: string, token: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
}

async function seedShopAndOwner(label: string): Promise<{ token: string }> {
  const owner = await repos.users.create(
    { email: `cdev-${label}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `CDev Shop ${label}`, slug: `cdev-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    // pro tier: the multi_device entitlement — the test registers two
    // devices in one shop (free tier caps at one enabled device).
    subscriptionTier: 'pro', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId: sid, role: 'owner' });
  return { token: access.token };
}

async function registerDevice(token: string, name: string): Promise<{ agentId: string; deviceToken: string }> {
  const res = await registerRoute(
    authedReq(token, 'POST', '/api/v1/agents/register', { name, os: 'win32', version: '1.0.3' }),
    { params: Promise.resolve({}) },
  );
  expect(res.status).toBe(200);
  const body = await res.json();
  return { agentId: body.data.agentId, deviceToken: body.data.deviceToken };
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

  const a = await seedShopAndOwner('alpha');
  ownerToken = a.token;
  const b = await seedShopAndOwner('beta');
  otherOwnerToken = b.token;
});

describe('GET /companion/devices — Windows DevicesView surface (read-only)', () => {
  it('lists the shop\'s devices with presence and NO credential material', async () => {
    const first = await registerDevice(ownerToken, 'Front PC');
    await registerDevice(ownerToken, 'Back Office PC');

    const res = await companionDevicesRoute(
      deviceReq('/api/v1/companion/devices', first.deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.devices).toHaveLength(2);

    const names = body.data.devices.map((d: { name: string }) => d.name).sort();
    expect(names).toEqual(['Back Office PC', 'Front PC']);

    // Presence + version shape, and no token/hash fields on the wire.
    const row = body.data.devices[0];
    expect(typeof row.isOnline).toBe('boolean');
    expect(typeof row.isEnabled).toBe('boolean');
    expect(typeof row.connectedToControl).toBe('boolean');
    const flat = JSON.stringify(body.data);
    expect(flat).not.toContain('token');
    expect(flat).not.toContain('Hash');
  });

  it('scopes to the AGENT\'s shop — shop B\'s device never sees shop A rows', async () => {
    const shopA = await registerDevice(ownerToken, 'Shop A PC');
    await registerDevice(otherOwnerToken, 'Shop B PC');

    const res = await companionDevicesRoute(
      deviceReq('/api/v1/companion/devices', shopA.deviceToken),
      { params: Promise.resolve({}) },
    );
    const body = await res.json();
    expect(body.data.devices).toHaveLength(1);
    expect(body.data.devices[0].name).toBe('Shop A PC');
  });

  it('rejects a caller without a device token', async () => {
    const res = await companionDevicesRoute(
      new NextRequest('http://localhost:3000/api/v1/companion/devices', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});
