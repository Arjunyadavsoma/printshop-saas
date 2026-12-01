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

/**
 * Device-sync Phase 6 — cursor-based incremental snapshots on the
 * companion's data path (/companion/shop-snapshot?cursor=R).
 *
 * The contract under test (DEVICE_SYNC_ARCHITECTURE.md §7):
 *   - no cursor → FULL snapshot (legacy shape + cursor field)
 *   - cursor + changes → DELTA: ordered changes, advanced cursor, delta:true
 *   - cursor with no changes → empty delta (authoritative no-change)
 *   - stale/pruned cursor → FULL snapshot (full:true) — the client replaces
 *   - cross-shop: a device only ever sees its own shop's events
 *   - invalid token → 401 regardless of cursor (unchanged matrix behavior)
 */
let shopId: string;
let deviceToken: string;
let otherShopId: string;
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
    { email: `cursor-${name}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name, slug: `cursor-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  return sid;
}

async function seedAgent(sid: string, name: string) {
  const container = getContainer();
  const aid = crypto.randomUUID();
  await container.db.insert('printAgent', {
    id: aid, shopId: sid, name,
    tokenHash: hashDeviceToken(`${name}-token-${aid}`),
    prevTokenHash: null, tokenRotatedAt: null,
    lastSeenAt: new Date(), printerName: null, isOnline: true, isEnabled: true,
    version: null, os: 'win32', createdAt: new Date(), updatedAt: new Date(),
  });
  return { aid, token: `${name}-token-${aid}` };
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

  testIp = `10.9.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  shopId = await seedShop('Cursor Shop');
  otherShopId = await seedShop('Other Cursor Shop');
  const a = await seedAgent(shopId, 'cursor-device');
  const b = await seedAgent(otherShopId, 'other-cursor-device');
  deviceToken = a.token;
  otherDeviceToken = b.token;
});

describe('Phase 6 cursor snapshots — /companion/shop-snapshot', () => {
  it('no cursor → FULL snapshot (legacy shape) carrying the current cursor', async () => {
    await repos.orders.create({ shopId, customerToken: 'tok-full-1' });
    const res = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken),
      {} as never,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.full).toBe(true);
    expect(Array.isArray(body.data.orders)).toBe(true);
    expect(body.data.orders.length).toBe(1);
    expect(typeof body.data.cursor).toBe('number');
    expect(body.data.cursor).toBeGreaterThan(0); // the create appended an event
  });

  it('cursor → DELTA with ordered changes and the advanced cursor', async () => {
    // Baseline: one order (rev 1).
    const o1 = await repos.orders.create({ shopId, customerToken: 'tok-delta-1' });
    const full = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken),
      {} as never,
    );
    const cursor = (await full.json()).data.cursor as number;

    // Two mutations: an update (rev 2) and another create (rev 3).
    await repos.orders.update(o1.id, { status: 'paid' } as never);
    await repos.orders.create({ shopId, customerToken: 'tok-delta-2' });

    const res = await shopSnapshotRoute(
      deviceReq('GET', `/api/v1/companion/shop-snapshot?cursor=${cursor}`, deviceToken),
      {} as never,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.delta).toBe(true);
    expect(body.data.changes.length).toBe(2);
    // Oldest first, strictly ordered.
    expect(body.data.changes.map((c: { rev: number }) => c.rev)).toEqual([cursor + 1, cursor + 2]);
    // The first change is the update (payload carries the new status).
    expect(body.data.changes[0].kind).toBe('order.updated');
    expect(body.data.changes[0].payload.status).toBe('paid');
    expect(body.data.cursor).toBe(cursor + 2);
    expect(body.data.hasMore).toBe(false);
  });

  it('cursor with no changes → EMPTY delta that still advances/no-ops the cursor', async () => {
    await repos.orders.create({ shopId, customerToken: 'tok-empty-1' });
    const full = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken),
      {} as never,
    );
    const cursor = (await full.json()).data.cursor as number;

    const res = await shopSnapshotRoute(
      deviceReq('GET', `/api/v1/companion/shop-snapshot?cursor=${cursor}`, deviceToken),
      {} as never,
    );
    const body = await res.json();
    expect(body.data.delta).toBe(true);
    expect(body.data.changes).toEqual([]);
    expect(body.data.cursor).toBe(cursor);
  });

  it('a stale cursor (pruned window) → FULL snapshot with full:true', async () => {
    await repos.orders.create({ shopId, customerToken: 'tok-stale-1' });
    // Simulate a pruned window: remove the events, keep the shop counter.
    const db = getContainer().db;
    await db.delete('syncEvent', { shopId });
    // The shop counter still says rev=1 — a client at cursor 0 has a gap.

    const res = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot?cursor=0', deviceToken),
      {} as never,
    );
    const body = await res.json();
    expect(body.data.full).toBe(true); // NOT a delta — the client must replace state
    expect(body.data.delta).toBeUndefined();
    expect(body.data.orders.length).toBe(1);
  });

  it('a future cursor → FULL snapshot (never an empty lie)', async () => {
    await repos.orders.create({ shopId, customerToken: 'tok-future-1' });
    const res = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot?cursor=99999', deviceToken),
      {} as never,
    );
    const body = await res.json();
    expect(body.data.full).toBe(true);
  });

  it('cross-shop isolation: one shop\'s events NEVER appear in another shop\'s delta', async () => {
    // Mutations in BOTH shops.
    await repos.orders.create({ shopId, customerToken: 'tok-iso-1' });
    await repos.orders.create({ shopId, customerToken: 'tok-iso-2' });
    await repos.orders.create({ shopId: otherShopId, customerToken: 'tok-iso-other' });

    const full = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot', deviceToken),
      {} as never,
    );
    const cursor = (await full.json()).data.cursor as number;

    // More cross-shop noise after the cursor.
    await repos.orders.create({ shopId: otherShopId, customerToken: 'tok-iso-other-2' });

    const delta = await shopSnapshotRoute(
      deviceReq('GET', `/api/v1/companion/shop-snapshot?cursor=${cursor}`, deviceToken),
      {} as never,
    );
    const body = await delta.json();
    // No changes for OUR shop → empty delta; the other shop's rev bump is
    // invisible (its events live under its own shopId).
    expect(body.data.delta).toBe(true);
    expect(body.data.changes).toEqual([]);
    expect(body.data.cursor).toBe(cursor);
  });

  it('an invalid token is 401 with cursor as with full snapshots', async () => {
    const res = await shopSnapshotRoute(
      deviceReq('GET', '/api/v1/companion/shop-snapshot?cursor=5', 'bogus-token'),
      {} as never,
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
  });
});
