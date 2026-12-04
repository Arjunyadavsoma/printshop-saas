import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getContainer, setContainerForTesting } from '@/lib/container';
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
import { GET as listRoute } from '@/app/api/v1/shops/me/notifications/route';
import { POST as markReadRoute } from '@/app/api/v1/shops/me/notifications/[id]/read/route';
import { POST as readAllRoute } from '@/app/api/v1/shops/me/notifications/read-all/route';
import { GET as companionListRoute } from '@/app/api/v1/companion/notifications/route';
import { POST as registerRoute } from '@/app/api/v1/agents/register/route';

/**
 * Unified-shopkeeper M2 (gap D-2) — notifications surface.
 *
 * The Notification model, repository and order-flow emission pre-existed;
 * these tests pin the NEW surfaces:
 *
 *   - shopkeeper list: merged unread+recent stream, newest first, unread
 *     filter, limit clamp, unreadCount aggregate, tenant isolation
 *   - mark-read: unread→read, cross-tenant id → 404 (never a cross-shop
 *     write), idempotent re-mark
 *   - read-all: transitions every unread row, idempotent
 *   - companion (Windows) surface: device-token auth, same serializer as
 *     the shopkeeper route (byte-identical DTOs), scopes to the AGENT's
 *     shop, and requires a valid device credential
 */

let auth: JwtAuthAdapter;
let shopId: string;
let ownerToken: string;
let otherShopId: string;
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

async function seedShopAndOwner(label: string): Promise<{ sid: string; token: string }> {
  const owner = await repos.users.create(
    { email: `notif-${label}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `Notif Shop ${label}`, slug: `notif-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId: sid, role: 'owner' });
  return { sid, token: access.token };
}

/** Seed a notification row directly (bypasses order-flow) with an age offset. */
async function seedNotification(
  sid: string,
  kind: string,
  ageMs: number,
  read: boolean,
  orderId: string | null = null,
): Promise<string> {
  const row = await repos.notifications.createForShop(sid, {
    kind,
    orderId,
    payload: kind === 'new_order' ? { totalPaise: 12500, files: 2, orderNumber: '1042' } : {},
  });
  if (read || ageMs > 0) {
    const at = new Date(Date.now() - ageMs);
    await getContainer().db.update(
      'notification',
      { id: row.id },
      { createdAt: at, updatedAt: at, ...(read ? { readAt: at } : {}) } as never,
    );
  }
  return row.id;
}

async function registerDevice(token: string, name: string): Promise<string> {
  const res = await registerRoute(
    authedReq(token, 'POST', '/api/v1/agents/register', { name, os: 'win32', version: '1.0.3' }),
    { params: Promise.resolve({}) },
  );
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.data.deviceToken as string;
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
  shopId = a.sid; ownerToken = a.token;
  const b = await seedShopAndOwner('beta');
  otherShopId = b.sid; otherOwnerToken = b.token;
});

describe('GET /shops/me/notifications — shopkeeper list', () => {
  it('returns an empty stream with zero unread for a fresh shop', async () => {
    const res = await listRoute(authedReq(ownerToken, 'GET', '/api/v1/shops/me/notifications'), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.notifications).toEqual([]);
    expect(body.data.unreadCount).toBe(0);
  });

  it('returns merged unread + read rows, newest first, with the unread aggregate', async () => {
    const olderRead = await seedNotification(shopId, 'order_ready', 60 * 60 * 1000, true);
    const newerUnread = await seedNotification(shopId, 'new_order', 5 * 1000, false);
    const midUnread = await seedNotification(shopId, 'payment_submitted', 30 * 1000, false);

    const res = await listRoute(authedReq(ownerToken, 'GET', '/api/v1/shops/me/notifications'), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    const ids = body.data.notifications.map((n: { id: string }) => n.id);
    // Newest first: newerUnread (5s ago) → midUnread (30s) → olderRead (1h).
    expect(ids).toEqual([newerUnread, midUnread, olderRead]);
    expect(body.data.unreadCount).toBe(2);
    // DTO shape — the same serializer the companion surface uses.
    const first = body.data.notifications[0];
    expect(first.kind).toBe('new_order');
    expect(first.readAt).toBeNull();
    expect(typeof first.createdAt).toBe('string');
    expect(first.payload.orderNumber).toBe('1042');
  });

  it('?unread=1 returns only unread rows', async () => {
    await seedNotification(shopId, 'order_ready', 60 * 1000, true);
    await seedNotification(shopId, 'new_order', 5 * 1000, false);

    const res = await listRoute(authedReq(ownerToken, 'GET', '/api/v1/shops/me/notifications?unread=1'), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.notifications).toHaveLength(1);
    expect(body.data.notifications[0].kind).toBe('new_order');
  });

  it('never leaks another shop\'s rows (tenant isolation)', async () => {
    await seedNotification(otherShopId, 'new_order', 1000, false);
    await seedNotification(shopId, 'order_ready', 1000, false);

    const res = await listRoute(authedReq(ownerToken, 'GET', '/api/v1/shops/me/notifications'), { params: Promise.resolve({}) });
    const body = await res.json();
    expect(body.data.notifications).toHaveLength(1);
    expect(body.data.notifications[0].kind).toBe('order_ready');
  });

  it('rejects an unauthenticated caller', async () => {
    const res = await listRoute(
      new NextRequest('http://localhost:3000/api/v1/shops/me/notifications', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});

describe('POST /shops/me/notifications/:id/read', () => {
  it('marks an unread row read and returns the updated DTO', async () => {
    const id = await seedNotification(shopId, 'payment_submitted', 1000, false);

    const res = await markReadRoute(
      authedReq(ownerToken, 'POST', `/api/v1/shops/me/notifications/${id}/read`),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.notification.id).toBe(id);
    expect(body.data.notification.readAt).not.toBeNull();

    // The durable row is updated — a fresh list reports zero unread.
    const list = await listRoute(authedReq(ownerToken, 'GET', '/api/v1/shops/me/notifications'), { params: Promise.resolve({}) });
    const listBody = await list.json();
    expect(listBody.data.unreadCount).toBe(0);
  });

  it('re-marking an already-read row stays 200 (idempotent)', async () => {
    const id = await seedNotification(shopId, 'order_ready', 1000, true);
    const res = await markReadRoute(
      authedReq(ownerToken, 'POST', `/api/v1/shops/me/notifications/${id}/read`),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
  });

  it('a cross-tenant notification id is a 404 — never a cross-shop write', async () => {
    const foreignId = await seedNotification(otherShopId, 'new_order', 1000, false);
    const res = await markReadRoute(
      authedReq(ownerToken, 'POST', `/api/v1/shops/me/notifications/${foreignId}/read`),
      { params: Promise.resolve({ id: foreignId }) },
    );
    expect(res.status).toBe(404);

    // The other shop's row is STILL unread.
    const list = await listRoute(authedReq(otherOwnerToken, 'GET', '/api/v1/shops/me/notifications?unread=1'), { params: Promise.resolve({}) });
    const body = await list.json();
    expect(body.data.unreadCount).toBe(1);
  });
});

describe('POST /shops/me/notifications/read-all', () => {
  it('marks every unread row and reports the count; second call is a no-op', async () => {
    await seedNotification(shopId, 'new_order', 5000, false);
    await seedNotification(shopId, 'payment_submitted', 3000, false);
    await seedNotification(shopId, 'order_ready', 1000, true); // already read

    const first = await readAllRoute(
      authedReq(ownerToken, 'POST', '/api/v1/shops/me/notifications/read-all'),
      { params: Promise.resolve({}) },
    );
    expect(first.status).toBe(200);
    expect((await first.json()).data.marked).toBe(2);

    const second = await readAllRoute(
      authedReq(ownerToken, 'POST', '/api/v1/shops/me/notifications/read-all'),
      { params: Promise.resolve({}) },
    );
    expect(second.status).toBe(200);
    expect((await second.json()).data.marked).toBe(0);
  });

  it('never touches another shop\'s unread rows', async () => {
    await seedNotification(shopId, 'new_order', 5000, false);
    await seedNotification(otherShopId, 'new_order', 5000, false);

    await readAllRoute(
      authedReq(ownerToken, 'POST', '/api/v1/shops/me/notifications/read-all'),
      { params: Promise.resolve({}) },
    );

    const otherList = await listRoute(authedReq(otherOwnerToken, 'GET', '/api/v1/shops/me/notifications'), { params: Promise.resolve({}) });
    expect((await otherList.json()).data.unreadCount).toBe(1);
  });
});

describe('GET /companion/notifications — Windows device surface (read-only)', () => {
  it('serves the same DTOs as the shopkeeper route to a paired device', async () => {
    const id = await seedNotification(shopId, 'new_order', 5000, false);
    const deviceToken = await registerDevice(ownerToken, 'Front Desk PC');

    const res = await companionListRoute(
      deviceReq('/api/v1/companion/notifications', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.unreadCount).toBe(1);
    expect(body.data.notifications).toHaveLength(1);
    // Byte-identical DTO shape: the shopkeeper route returns the same row.
    const shopkeeperRes = await listRoute(authedReq(ownerToken, 'GET', '/api/v1/shops/me/notifications'), { params: Promise.resolve({}) });
    const shopkeeperBody = await shopkeeperRes.json();
    expect(body.data.notifications[0]).toEqual(shopkeeperBody.data.notifications.find((n: { id: string }) => n.id === id));
  });

  it('scopes to the AGENT\'s shop — shop B\'s device never sees shop A rows', async () => {
    await seedNotification(shopId, 'new_order', 1000, false);       // shop A row
    await seedNotification(otherShopId, 'order_ready', 1000, false); // shop B row
    const shopBDeviceToken = await registerDevice(otherOwnerToken, 'Shop B PC');

    const res = await companionListRoute(
      deviceReq('/api/v1/companion/notifications', shopBDeviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.notifications).toHaveLength(1);
    expect(body.data.notifications[0].kind).toBe('order_ready');
  });

  it('rejects a caller without a device token', async () => {
    const res = await companionListRoute(
      new NextRequest('http://localhost:3000/api/v1/companion/notifications', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});
