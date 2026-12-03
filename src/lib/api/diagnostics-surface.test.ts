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
import { GET as commandsHistoryRoute } from '@/app/api/v1/shops/me/commands/route';
import { GET as diagnosticsRoute } from '@/app/api/v1/shops/me/diagnostics/route';
import { POST as registerRoute } from '@/app/api/v1/agents/register/route';

/**
 * Unified-shopkeeper M3 (gap D-3) — diagnostics + command history surfaces.
 *
 *   - command history: newest-first, tenant-scoped, device-name join,
 *     status filter validation, limit clamp
 *   - diagnostics: device presence aggregate (45s grace), printer status +
 *     CUPS reason parsing, queue attention counts, command failure 24h
 *     window, unread notification count
 *   - both routes: unauthenticated caller → 401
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

async function seedShopAndOwner(label: string): Promise<{ sid: string; token: string }> {
  const owner = await repos.users.create(
    { email: `diag-${label}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `Diag Shop ${label}`, slug: `diag-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId: sid, role: 'owner' });
  return { sid, token: access.token };
}

async function registerDevice(token: string, name: string): Promise<string> {
  const res = await registerRoute(
    authedReq(token, 'POST', '/api/v1/agents/register', { name, os: 'win32', version: '1.0.3' }),
    { params: Promise.resolve({}) },
  );
  expect(res.status).toBe(200);
  return (await res.json()).data.agentId as string;
}

async function seedCommand(
  sid: string,
  agentId: string,
  commandType: string,
  status: string,
  ageMs: number,
): Promise<string> {
  const id = crypto.randomUUID();
  const at = new Date(Date.now() - ageMs);
  await getContainer().db.insert('deviceCommand', {
    id, shopId: sid, agentId, commandType,
    payload: JSON.stringify({}), status, initiatedBy: 'user-1', result: null,
    idempotencyKey: `ik-${id}`, expiresAt: new Date(at.getTime() + 120_000),
    deliveredAt: null, executedAt: null, createdAt: at, updatedAt: at,
  } as never);
  return id;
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

describe('GET /shops/me/commands — command history', () => {
  it('returns newest-first rows with the tenant-scoped device-name join', async () => {
    const agentId = await registerDevice(ownerToken, 'Front PC');
    const older = await seedCommand(shopId, agentId, 'refresh_printers', 'succeeded', 60_000);
    await seedCommand(shopId, agentId, 'test_print', 'failed', 5_000);

    const res = await commandsHistoryRoute(
      authedReq(ownerToken, 'GET', '/api/v1/shops/me/commands'),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.commands).toHaveLength(2);
    // Newest first: the 5s-old test_print precedes the 60s-old refresh_printers.
    expect(body.data.commands[0].commandType).toBe('test_print');
    expect(body.data.commands[0].status).toBe('failed');
    expect(body.data.commands[0].deviceName).toBe('Front PC');
    expect(body.data.commands[1].commandId).toBe(older);
  });

  it('?status= filters and rejects unknown statuses with 400', async () => {
    const agentId = await registerDevice(ownerToken, 'Front PC');
    await seedCommand(shopId, agentId, 'test_print', 'failed', 5_000);
    await seedCommand(shopId, agentId, 'refresh_printers', 'succeeded', 60_000);

    const filtered = await commandsHistoryRoute(
      authedReq(ownerToken, 'GET', '/api/v1/shops/me/commands?status=failed'),
      { params: Promise.resolve({}) },
    );
    const filteredBody = await filtered.json();
    expect(filteredBody.data.commands).toHaveLength(1);
    expect(filteredBody.data.commands[0].status).toBe('failed');

    const bad = await commandsHistoryRoute(
      authedReq(ownerToken, 'GET', '/api/v1/shops/me/commands?status=nonsense'),
      { params: Promise.resolve({}) },
    );
    expect(bad.status).toBe(400);
  });

  it('never returns another shop\'s commands', async () => {
    const agentIdA = await registerDevice(ownerToken, 'Shop A PC');
    const agentIdB = await registerDevice(otherOwnerToken, 'Shop B PC');
    await seedCommand(shopId, agentIdA, 'refresh_printers', 'succeeded', 5_000);
    await seedCommand(otherShopId, agentIdB, 'test_print', 'failed', 5_000);

    const res = await commandsHistoryRoute(
      authedReq(ownerToken, 'GET', '/api/v1/shops/me/commands'),
      { params: Promise.resolve({}) },
    );
    const body = await res.json();
    expect(body.data.commands).toHaveLength(1);
    expect(body.data.commands[0].commandType).toBe('refresh_printers');
  });

  it('rejects an unauthenticated caller', async () => {
    const res = await commandsHistoryRoute(
      new NextRequest('http://localhost:3000/api/v1/shops/me/commands', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});

describe('GET /shops/me/diagnostics — aggregate health', () => {
  it('aggregates devices, printers, queue attention, command failures and unread notifications', async () => {
    const agentId = await registerDevice(ownerToken, 'Front PC');

    // A printer with CUPS-style reasons (JSON array string column).
    await getContainer().db.insert('printer', {
      id: 'prt-1', shopId, agentId, systemName: 'HP LaserJet', displayName: 'Front Laser',
      supportsColor: false, supportsDuplex: true, paperSizes: JSON.stringify(['A4']),
      isDefaultColor: false, isDefaultBw: true, status: 'PAUSED', statusDetail: null,
      speedPpm: 20, pagesPrintedToday: 0, counterDate: null, lastSeenAt: new Date(),
      enabled: true, createdAt: new Date(), updatedAt: new Date(),
      stateReasons: JSON.stringify(['paused', 'media-low']), desiredVersion: null,
    } as never);

    // A job parked for operator attention.
    await getContainer().db.insert('printJob', {
      id: 'job-1', shopId, fileId: 'f1', status: 'needs_review', attempts: 1,
      lastError: null, queuedAt: new Date(), startedAt: null, completedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    } as never);

    // A recent failure + an old failure (outside the 24h window).
    await seedCommand(shopId, agentId, 'test_print', 'failed', 60 * 60 * 1000);
    await seedCommand(shopId, agentId, 'test_print', 'failed', 48 * 60 * 60 * 1000);

    // An unread notification.
    await repos.notifications.createForShop(shopId, { kind: 'new_order', orderId: null, payload: {} });

    const res = await diagnosticsRoute(
      authedReq(ownerToken, 'GET', '/api/v1/shops/me/diagnostics'),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const d = body.data;

    // Devices: the registered agent is present, within the grace window.
    expect(d.devices).toHaveLength(1);
    expect(d.devices[0].name).toBe('Front PC');

    // Printers: status + parsed CUPS reasons + owning-device join.
    expect(d.printers).toHaveLength(1);
    expect(d.printers[0].status).toBe('PAUSED');
    expect(d.printers[0].stateReasons).toEqual(['paused', 'media-low']);
    expect(d.printers[0].agentName).toBe('Front PC');

    // Queue attention.
    expect(d.queue.needsReview).toBe(1);
    expect(d.queue.uncertain).toBe(0);

    // Command failures: only the one inside 24h.
    expect(d.commands.failures24h).toBe(1);

    // Notifications.
    expect(d.notifications.unreadCount).toBe(1);

    expect(typeof d.generatedAt).toBe('string');
  });

  it('is tenant-scoped — the other shop\'s rows are absent', async () => {
    const agentIdB = await registerDevice(otherOwnerToken, 'Shop B PC');
    await getContainer().db.insert('printer', {
      id: 'prt-b', shopId: otherShopId, agentId: agentIdB, systemName: 'B', displayName: 'B',
      supportsColor: false, supportsDuplex: false, paperSizes: '[]',
      isDefaultColor: false, isDefaultBw: false, status: 'ONLINE', statusDetail: null,
      speedPpm: 20, pagesPrintedToday: 0, counterDate: null, lastSeenAt: null,
      enabled: true, createdAt: new Date(), updatedAt: new Date(), stateReasons: null,
    } as never);

    const res = await diagnosticsRoute(
      authedReq(ownerToken, 'GET', '/api/v1/shops/me/diagnostics'),
      { params: Promise.resolve({}) },
    );
    const body = await res.json();
    expect(body.data.devices).toHaveLength(0);
    expect(body.data.printers).toHaveLength(0);
  });

  it('rejects an unauthenticated caller', async () => {
    const res = await diagnosticsRoute(
      new NextRequest('http://localhost:3000/api/v1/shops/me/diagnostics', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});
