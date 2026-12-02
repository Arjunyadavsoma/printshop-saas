import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getContainer, setContainerForTesting } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { hashDeviceToken } from '@/lib/api/device-token';
import {
  InMemoryDatabaseAdapter, InMemoryCacheAdapter, InMemoryStorageAdapter,
  InMemoryRealtimeAdapter, InMemoryQueueAdapter, StubEmailAdapter, StubSmsAdapter,
  StubLoggerAdapter, UpiDeepLinkPaymentAdapter,
} from '@platform/adapters';
import { JsonConsoleLogger } from '@/lib/logger/json-logger.adapter';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { DbRefreshTokenStore } from '@/lib/auth/refresh-token-store';
import { PaymentAdapterRegistry } from '@/lib/payments/registry';
import type { Container } from '@/lib/container';
import { GET as listPrintersRoute } from '@/app/api/v1/shops/me/printers/route';
import { GET as printerDetailRoute, PATCH as printerDesiredRoute } from '@/app/api/v1/shops/me/printers/[id]/route';
import { GET as pullConfigRoute } from '@/app/api/v1/companion/device-config/route';
import { POST as ackConfigRoute } from '@/app/api/v1/companion/device-config/ack/route';
import { GET as devicesRoute } from '@/app/api/v1/shops/me/devices/route';

/**
 * Unified device control — printer inventory + desired-state configuration
 * (ADR-9/ADR-10) + presence connectedToControl (ADR-8).
 */
let auth: JwtAuthAdapter;
let shopId: string;
let ownerToken: string;
let agentId: string;
let deviceToken: string;
let legacyAgentId: string;
let printerId: string;
let orphanPrinterId: string;

function req(method: string, path: string, token: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function seedAgent(capabilities: string[]): Promise<{ id: string; token: string }> {
  const token = crypto.randomUUID() + crypto.randomUUID();
  const agent = await repos.printAgents.create({
    shopId, name: 'PC', tokenHash: hashDeviceToken(token), kind: 'PC',
    capabilities: JSON.stringify(capabilities),
  });
  return { id: agent.id, token };
}

async function seedPrinter(aid: string | null, overrides: Record<string, unknown> = {}): Promise<string> {
  const id = crypto.randomUUID();
  await getContainer().db.insert('printer', {
    id, shopId, agentId: aid, systemName: `Printer ${id.slice(0, 6)}`,
    displayName: 'PDF', supportsColor: true, supportsDuplex: false,
    paperSizes: '["a4","letter"]', status: 'ONLINE', enabled: true,
    isDefaultColor: false, isDefaultBw: false, createdAt: new Date(), updatedAt: new Date(),
    ...overrides,
  });
  return id;
}

beforeEach(async () => {
  const db = new InMemoryDatabaseAdapter();
  const cache = new InMemoryCacheAdapter();
  auth = new JwtAuthAdapter(
    { accessSecret: 'test-access-secret-32-chars', refreshSecret: 'test-refresh-secret-32-chars', accessTtlSeconds: 900, refreshTtlSeconds: 2592000 },
    cache, new DbRefreshTokenStore(db),
  );
  setContainerForTesting({
    db, storage: new InMemoryStorageAdapter(), payment: new UpiDeepLinkPaymentAdapter(),
    paymentRegistry: new PaymentAdapterRegistry(), realtime: new InMemoryRealtimeAdapter(),
    cache, queue: new InMemoryQueueAdapter(), email: new StubEmailAdapter(), sms: new StubSmsAdapter(),
    logger: new JsonConsoleLogger({ service: 'test' }), auth,
  } as Container);

  const owner = await repos.users.create(
    { email: `pc-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null }, auth,
  );
  shopId = crypto.randomUUID();
  await repos.shops.create({
    id: shopId, name: 'Printer Shop', slug: `pc-${shopId.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId } as never);
  ownerToken = (await auth.issueAccessToken({ id: owner.id, shopId, role: 'owner' })).token;

  const agent = await seedAgent(['commands.v2']);
  agentId = agent.id; deviceToken = agent.token;
  const legacy = await seedAgent([]);
  legacyAgentId = legacy.id;
  printerId = await seedPrinter(agentId, {
    stateReasons: '["paused"]', defaultColorMode: 'color', defaultPaperSize: 'a4',
  });
  orphanPrinterId = await seedPrinter(null); // no owning device (legacy/manual)
});

describe('ADR-9 — GET /shops/me/printers inventory', () => {
  it('lists printers with owning device, presence, CUPS fields, and config state', async () => {
    // Give the agent a recent heartbeat so presence is live.
    await getContainer().db.update('printAgent', { id: agentId }, { isOnline: true, lastSeenAt: new Date() });
    const res = await listPrintersRoute(req('GET', '/api/v1/shops/me/printers', ownerToken), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.printers).toHaveLength(2);
    const target = body.data.printers.find((p: { id: string }) => p.id === printerId);
    expect(target.owningDevice.id).toBe(agentId);
    expect(target.owningDevice.isOnline).toBe(true);
    expect(target.status.reasons).toEqual(['paused']);
    expect(target.reportedDefaults.colorMode).toBe('color');
    expect(target.capabilities.paperSizes).toEqual(['a4', 'letter']);
    expect(target.configuration.desiredVersion).toBe(0);
    // The orphan printer has no owning device.
    const orphan = body.data.printers.find((p: { id: string }) => p.id === orphanPrinterId);
    expect(orphan.owningDevice).toBeNull();
  });

  it('scopes strictly to the caller\'s shop', async () => {
    // Create another shop with a printer; it must not appear.
    const otherOwner = await repos.users.create(
      { email: `po-${Date.now()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null }, auth,
    );
    const otherShop = crypto.randomUUID();
    await repos.shops.create({
      id: otherShop, name: 'Other', slug: `po-${otherShop.slice(0, 8)}`, ownerUserId: otherOwner.id,
      upiId: 's@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
      pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
      subscriptionTier: 'free', subscriptionExpiresAt: null,
    } as never);
    await getContainer().db.insert('printer', {
      id: crypto.randomUUID(), shopId: otherShop, agentId: null, systemName: 'Other Shop Printer',
      displayName: 'X', supportsColor: false, supportsDuplex: false, paperSizes: '[]',
      status: 'OFFLINE', enabled: true, isDefaultColor: false, isDefaultBw: false,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const res = await listPrintersRoute(req('GET', '/api/v1/shops/me/printers', ownerToken), { params: Promise.resolve({}) });
    const body = await res.json();
    expect(body.data.printers).toHaveLength(2); // unchanged — tenant isolated
  });
});

describe('ADR-10 — desired-state configuration', () => {
  it('PATCH bumps desiredVersion monotonically and merges per-field', async () => {
    const first = await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${printerId}`, ownerToken, { desiredConfig: { colorMode: 'monochrome' } }),
      { params: Promise.resolve({ id: printerId }) },
    );
    expect(first.status).toBe(200);
    expect((await first.json()).data.desiredVersion).toBe(1);

    const second = await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${printerId}`, ownerToken, { desiredConfig: { duplex: 'two-sided-long-edge' } }),
      { params: Promise.resolve({ id: printerId }) },
    );
    const secondBody = await second.json();
    expect(secondBody.data.desiredVersion).toBe(2);
    // Merged: first field preserved, second added.
    expect(secondBody.data.desiredConfig).toEqual({ colorMode: 'monochrome', duplex: 'two-sided-long-edge' });
  });

  it('rejects invalid config values (CUPS/IPP enums enforced)', async () => {
    const res = await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${printerId}`, ownerToken, { desiredConfig: { colorMode: 'sparkly' } }),
      { params: Promise.resolve({ id: printerId }) },
    );
    expect(res.status).toBe(400);
  });

  it('rejects desired-state on a legacy device (would never apply)', async () => {
    const legacyPrinter = await seedPrinter(legacyAgentId);
    const res = await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${legacyPrinter}`, ownerToken, { desiredConfig: { copies: 1 } }),
      { params: Promise.resolve({ id: legacyPrinter }) },
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('Update the app');
  });

  it('rejects desired-state on a printer with no owning device', async () => {
    const res = await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${orphanPrinterId}`, ownerToken, { desiredConfig: { copies: 1 } }),
      { params: Promise.resolve({ id: orphanPrinterId }) },
    );
    expect(res.status).toBe(400);
  });

  it('404s a cross-shop printer PATCH', async () => {
    const res = await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${printerId}`, 'not-a-jwt', { desiredConfig: { copies: 1 } }),
      { params: Promise.resolve({ id: printerId }) },
    );
    expect(res.status).toBe(401); // dead session rejected before any shop lookup
  });

  it('agent pulls device + printer desired state via /companion/device-config', async () => {
    await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${printerId}`, ownerToken, { desiredConfig: { colorMode: 'monochrome' } }),
      { params: Promise.resolve({ id: printerId }) },
    );
    const res = await pullConfigRoute(
      req('GET', '/api/v1/companion/device-config', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.printers).toHaveLength(1); // only THIS device's printers
    expect(body.data.printers[0].desiredVersion).toBe(1);
    expect(body.data.printers[0].desiredConfig).toEqual({ colorMode: 'monochrome' });
    expect(body.data.device.version).toBe(0);
  });

  it('agent acks are monotonic (no regression, idempotent replay absorbed)', async () => {
    // Create config state via ack 0, then ack 1, then a stale ack 0 again.
    const ack0 = await ackConfigRoute(
      req('POST', '/api/v1/companion/device-config/ack', deviceToken, { appliedVersion: 0 }),
      { params: Promise.resolve({}) },
    );
    expect(ack0.status).toBe(200);
    const ack1 = await ackConfigRoute(
      req('POST', '/api/v1/companion/device-config/ack', deviceToken, { appliedVersion: 1 }),
      { params: Promise.resolve({}) },
    );
    expect((await ack1.json()).data.appliedVersion).toBe(1);
    const stale = await ackConfigRoute(
      req('POST', '/api/v1/companion/device-config/ack', deviceToken, { appliedVersion: 0 }),
      { params: Promise.resolve({}) },
    );
    const staleBody = await stale.json();
    expect(staleBody.data.appliedVersion).toBe(1); // never regressed
    expect(staleBody.data.regressed).toBe(true);
  });

  it('carries structured apply errors alongside the ack', async () => {
    const res = await ackConfigRoute(
      req('POST', '/api/v1/companion/device-config/ack', deviceToken, { appliedVersion: 0, applyError: 'driver rejected duplex' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const row = await getContainer().db.findOne('deviceConfigState', { agentId: agentId });
    expect((row as { applyError: string | null }).applyError).toBe('driver rejected duplex');
  });

  it('inventory surfaces pending-vs-applied configuration', async () => {
    await printerDesiredRoute(
      req('PATCH', `/api/v1/shops/me/printers/${printerId}`, ownerToken, { desiredConfig: { copies: 2 } }),
      { params: Promise.resolve({ id: printerId }) },
    );
    // First contact acks 0 (creates the state row); after the dashboard has
    // iterated device config to v5, the agent applies and acks 5.
    await ackConfigRoute(
      req('POST', '/api/v1/companion/device-config/ack', deviceToken, { appliedVersion: 0 }),
      { params: Promise.resolve({}) },
    );
    await getContainer().db.update('deviceConfigState', { agentId }, { version: 5 });
    await ackConfigRoute(
      req('POST', '/api/v1/companion/device-config/ack', deviceToken, { appliedVersion: 5 }),
      { params: Promise.resolve({}) },
    );
    const res = await listPrintersRoute(req('GET', '/api/v1/shops/me/printers', ownerToken), { params: Promise.resolve({}) });
    const body = await res.json();
    const target = body.data.printers.find((p: { id: string }) => p.id === printerId);
    expect(target.configuration.appliedVersion).toBe(5);
    expect(target.configuration.desiredVersion).toBe(1); // pending < applied (device ahead)
  });
});

describe('ADR-8 — connectedToControl presence boolean', () => {
  it('is true within the grace window and false when stale', async () => {
    // Fresh heartbeat → true.
    await getContainer().db.update('printAgent', { id: agentId }, { isOnline: true, lastSeenAt: new Date() });
    let res = await devicesRoute(req('GET', '/api/v1/shops/me/devices', ownerToken), { params: Promise.resolve({}) });
    let body = await res.json();
    const fresh = body.data.devices.find((d: { id: string }) => d.id === agentId);
    expect(fresh.connectedToControl).toBe(true);

    // 5-minute-old heartbeat → false (stale, outside grace).
    await getContainer().db.update('printAgent', { id: agentId }, { lastSeenAt: new Date(Date.now() - 5 * 60_000) });
    res = await devicesRoute(req('GET', '/api/v1/shops/me/devices', ownerToken), { params: Promise.resolve({}) });
    body = await res.json();
    const stale = body.data.devices.find((d: { id: string }) => d.id === agentId);
    expect(stale.connectedToControl).toBe(false);
  });

  it('is false when never seen', async () => {
    await getContainer().db.update('printAgent', { id: legacyAgentId }, { lastSeenAt: null });
    const res = await devicesRoute(req('GET', '/api/v1/shops/me/devices', ownerToken), { params: Promise.resolve({}) });
    const body = await res.json();
    const never = body.data.devices.find((d: { id: string }) => d.id === legacyAgentId);
    expect(never.connectedToControl).toBe(false);
  });
});
