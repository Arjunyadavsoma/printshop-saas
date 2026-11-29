import { describe, expect, it, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Mock the db module to prevent PrismaClient from being created with an
// invalid SQLite URL (the in-memory adapter doesn't use the db object at all).
vi.mock('@/lib/db', () => ({ db: {} }));

// Ensure the container uses in-memory adapters — REALTIME_PROVIDER=memory is
// required because the default ('socketio') relay adapter POSTs to the
// standalone realtime service and never reaches local subscribers.
process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';
process.env.REALTIME_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { createDefaultPricingConfig, type Shop } from '@platform/core/domain';
import { shopChannel } from '@platform/core/interfaces';

/**
 * Integration program Phase 2 — device lifecycle realtime events.
 *
 * Disabling a device must publish `device.disabled` (the relay kicks the
 * agent's socket + bars re-auth); re-enabling must publish `device.enabled`
 * (the relay lifts the bar). Rename-only PATCHes must NOT publish lifecycle
 * events. A device in another shop must be invisible (404, not 403).
 */

let shopId: string;
let ownerToken: string;
let testIp: string;
let agentId: string;

beforeEach(async () => {
  testIp = `10.1.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  const container = getContainer();
  const auth = container.auth;
  const owner = await repos.users.create(
    { email: `owner-${Date.now()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  shopId = crypto.randomUUID();
  const shop: Shop = {
    id: shopId, name: 'Lifecycle Shop', slug: `lc-${shopId.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: createDefaultPricingConfig(), address: '1 Test St', phone: '5555555555',
    timezone: 'Asia/Kolkata', isActive: true, subscriptionTier: 'free', subscriptionExpiresAt: null,
    description: null, businessHours: null, logoUrl: null, upiQrStorageKey: null, servicesJson: null,
    paymentPhone: null, paymentInstructions: null, cashOnPickup: false, paymentMethods: 'both',
    pamphletEnabled: false, pamphletPricePaise: 0, pamphletName: null, createdAt: new Date(), updatedAt: new Date(),
  };
  await repos.shops.create(shop);
  await repos.users.update(owner.id, { shopId });
  const access = await auth.issueAccessToken({ id: owner.id, shopId, role: 'owner' });
  ownerToken = access.token;

  // A paired PC agent for this shop.
  agentId = crypto.randomUUID();
  await container.db.insert('printAgent', {
    id: agentId,
    shopId,
    name: 'Front-PC',
    tokenHash: 'a'.repeat(64),
    isOnline: true,
    isEnabled: true,
    capabilities: '[]',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
});

function patchReq(body: unknown) {
  return new NextRequest(`http://localhost:3000/api/v1/shops/me/devices/${agentId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${ownerToken}`,
      'Content-Type': 'application/json',
      'x-forwarded-for': testIp,
    },
    body: JSON.stringify(body),
  });
}

async function patchDevice(body: unknown) {
  const { PATCH } = await import('@/app/api/v1/shops/me/devices/[deviceId]/route');
  return PATCH(patchReq(body), { params: Promise.resolve({ deviceId: agentId }) });
}

/** Subscribe to a shop event and capture its payloads. */
function capture(event: string): unknown[] {
  const seen: unknown[] = [];
  void getContainer().realtime.subscribe(shopChannel(shopId), event, (payload) => {
    seen.push(payload);
  });
  return seen;
}

/** Let the route's fire-and-forget `void publish(...)` settle. */
async function flushRealtime() {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

describe('PATCH /api/v1/shops/me/devices/:deviceId — lifecycle events', () => {
  it('disabling a device publishes device.disabled with the agent identity', async () => {
    const disabled = capture('device.disabled');
    const enabled = capture('device.enabled');

    const res = await patchDevice({ isEnabled: false });
    expect(res.status).toBe(200);
    await flushRealtime();

    expect(disabled).toHaveLength(1);
    expect(disabled[0]).toMatchObject({
      agentId,
      deviceName: 'Front-PC',
      isEnabled: false,
    });
    expect(enabled).toHaveLength(0);
  });

  it('re-enabling a device publishes device.enabled (relay lifts the bar)', async () => {
    const enabled = capture('device.enabled');

    const res = await patchDevice({ isEnabled: true });
    expect(res.status).toBe(200);
    await flushRealtime();

    expect(enabled).toHaveLength(1);
    expect(enabled[0]).toMatchObject({
      agentId,
      deviceName: 'Front-PC',
      isEnabled: true,
    });
  });

  it('rename-only PATCH publishes no lifecycle event', async () => {
    const disabled = capture('device.disabled');
    const enabled = capture('device.enabled');

    const res = await patchDevice({ name: 'Front-Desk-PC' });
    expect(res.status).toBe(200);
    await flushRealtime();

    expect(disabled).toHaveLength(0);
    expect(enabled).toHaveLength(0);

    // The rename itself took effect.
    const json = await res.json();
    expect(json.data.name).toBe('Front-Desk-PC');
    expect(json.data.isEnabled).toBe(true);
  });

  it('a device in another shop is invisible (404, not 403)', async () => {
    // Point at a foreign agent id while authenticated to THIS shop.
    const foreignAgentId = crypto.randomUUID();
    const container = getContainer();
    const otherShopId = crypto.randomUUID();
    await container.db.insert('printAgent', {
      id: foreignAgentId,
      shopId: otherShopId,
      name: 'Other-Shop-PC',
      tokenHash: 'b'.repeat(64),
      isOnline: false,
      isEnabled: true,
      capabilities: '[]',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const { PATCH } = await import('@/app/api/v1/shops/me/devices/[deviceId]/route');
    const req = new NextRequest(`http://localhost:3000/api/v1/shops/me/devices/${foreignAgentId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
        'x-forwarded-for': testIp,
      },
      body: JSON.stringify({ isEnabled: false }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ deviceId: foreignAgentId }) });
    expect(res.status).toBe(404);
  });
});
