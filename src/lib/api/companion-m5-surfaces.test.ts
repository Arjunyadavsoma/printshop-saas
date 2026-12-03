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
import { GET as companionReportsDailyRoute } from '@/app/api/v1/companion/reports/daily/route';
import { GET as companionPricingRoute } from '@/app/api/v1/companion/pricing/route';
import { POST as registerRoute } from '@/app/api/v1/agents/register/route';

/**
 * Unified-shopkeeper M5 — the companion reports + pricing read surfaces
 * (Windows Reports / Pricing screens' data sources).
 *
 *   - reports/daily: timezone-safe day aggregation identical to the
 *     shopkeeper route (verified revenue = paidAt + paymentTxnId only);
 *     entitlement-gated to null (the snapshot's analytics precedent —
 *     free-tier devices still sync everything else); tenant-scoped
 *   - pricing: ACTIVE rules + addons only, read-only, tenant-scoped
 *   - both: device-token auth, 401 without one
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

async function seedShopAndOwner(label: string, tier: string): Promise<{ sid: string; token: string }> {
  const owner = await repos.users.create(
    { email: `m5-${label}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `M5 Shop ${label}`, slug: `m5-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: tier, subscriptionExpiresAt: null,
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
  return (await res.json()).data.deviceToken as string;
}

/** Direct row insert — full control over status/payment fields/createdAt. */
async function seedOrder(
  sid: string,
  input: { status: string; totalPaise: number; paidAt?: Date | null; paymentTxnId?: string | null; createdAt?: Date },
): Promise<string> {
  const id = crypto.randomUUID();
  await getContainer().db.insert('order', {
    id, shopId: sid, customerToken: `tok-${id.slice(0, 8)}`, status: input.status,
    totalAmountPaise: input.totalPaise, currency: 'INR',
    paymentProvider: null, paymentTxnId: input.paymentTxnId ?? null, paymentUtr: null,
    paidAt: input.paidAt ?? null,
    createdAt: input.createdAt ?? new Date(), updatedAt: new Date(),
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

  // pro tier: 'reports' entitlement (starter+). free tier: none.
  const a = await seedShopAndOwner('alpha', 'pro');
  shopId = a.sid; ownerToken = a.token;
  const b = await seedShopAndOwner('beta', 'free');
  otherShopId = b.sid; otherOwnerToken = b.token;
});

describe('GET /companion/reports/daily — Windows Reports screen', () => {
  it('aggregates the day like the shopkeeper route: verified vs pending vs cancelled, tenant-scoped', async () => {
    const deviceToken = await registerDevice(ownerToken, 'Front PC');
    const now = new Date();

    // THIS shop, today (Asia/Kolkata): verified paid, awaiting payment, cancelled.
    await seedOrder(shopId, {
      status: 'paid', totalPaise: 10000,
      paidAt: now, paymentTxnId: 'pay_UPA1', createdAt: now,
    });
    await seedOrder(shopId, { status: 'awaiting_payment', totalPaise: 5000, createdAt: now });
    await seedOrder(shopId, { status: 'cancelled', totalPaise: 2000, createdAt: now });
    // A UTR-submitted order is NOT verified revenue (no paymentTxnId).
    await seedOrder(shopId, { status: 'paid', totalPaise: 7000, paidAt: null, paymentTxnId: null, createdAt: now });
    // OTHER shop — excluded.
    await seedOrder(otherShopId, { status: 'paid', totalPaise: 99999, paidAt: now, paymentTxnId: 'pay_X', createdAt: now });

    const res = await companionReportsDailyRoute(
      deviceReq('/api/v1/companion/reports/daily', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const report = body.data.report;

    expect(report).not.toBeNull();
    expect(report.timezone).toBe('Asia/Kolkata');
    expect(report.summary.totalOrders).toBe(4);
    expect(report.summary.verifiedPayments).toBe(1);
    expect(report.summary.pendingPayments).toBe(1);
    expect(report.summary.cancelledOrders).toBe(1);
    // Verified: only the pay_UPA1 order (10000 paise). The UTR-submitted
    // 7000-paise order counts toward total value, NOT verified collections.
    expect(report.totals.totalOrderValuePaise).toBe(24000);
    expect(report.totals.verifiedCollectionsPaise).toBe(10000);
    expect(report.totals.outstandingPaise).toBe(5000);
    expect(report.totals.cancelledValuePaise).toBe(2000);
    // Per-order rows carry the verification flag the Windows table renders —
    // exactly one row is verified (the pay_UPA1 order).
    const verifiedRows = report.orders.filter((o: { paymentVerified: boolean }) => o.paymentVerified);
    expect(verifiedRows).toHaveLength(1);
  });

  it('returns report:null (not an error) when the shop lacks the reports entitlement', async () => {
    const deviceToken = await registerDevice(otherOwnerToken, 'Shop B PC');

    const res = await companionReportsDailyRoute(
      deviceReq('/api/v1/companion/reports/daily', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.report).toBeNull();
    expect(body.data.reason).toBe('ENTITLEMENT_REQUIRED');
  });

  it('rejects a caller without a device token', async () => {
    const res = await companionReportsDailyRoute(
      new NextRequest('http://localhost:3000/api/v1/companion/reports/daily', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});

describe('GET /companion/pricing — Windows Pricing screen', () => {
  it('returns ONLY active rules + addons of the agent\'s shop', async () => {
    const deviceToken = await registerDevice(ownerToken, 'Front PC');

    // Active + inactive rule for THIS shop; an active rule for the OTHER shop.
    await repos.priceRules.createForShop(shopId, {
      paperSize: 'A4', paperType: 'PLAIN', colorMode: 'BW', sides: 'SINGLE',
      slabs: [{ minPages: 1, perPagePaise: 200 }] as never, active: true, effectiveFrom: new Date(),
    });
    await repos.priceRules.createForShop(shopId, {
      paperSize: 'A3', paperType: 'GLOSSY', colorMode: 'COLOR', sides: 'DOUBLE',
      slabs: [{ minPages: 1, perPagePaise: 1500 }] as never, active: false, effectiveFrom: new Date(),
    });
    await repos.priceRules.createForShop(otherShopId, {
      paperSize: 'A4', paperType: 'PLAIN', colorMode: 'COLOR', sides: 'SINGLE',
      slabs: [{ minPages: 1, perPagePaise: 500 }] as never, active: true, effectiveFrom: new Date(),
    });
    // Active + inactive addon.
    await repos.addons.createForShop(shopId, { kind: 'staple', label: 'Staple', pricePaise: 500, pricingUnit: 'PER_ORDER', active: true });
    await repos.addons.createForShop(shopId, { kind: 'spiral_bind', label: 'Old Spiral', pricePaise: 4000, pricingUnit: 'PER_ORDER', active: false });

    const res = await companionPricingRoute(
      deviceReq('/api/v1/companion/pricing', deviceToken),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    // Only THIS shop's ACTIVE rule survives.
    expect(body.data.pricing.rules).toHaveLength(1);
    expect(body.data.pricing.rules[0].paperSize).toBe('A4');
    expect(body.data.pricing.rules[0].slabs[0].perPagePaise).toBe(200);
    // Only the ACTIVE addon.
    expect(body.data.pricing.addons).toHaveLength(1);
    expect(body.data.pricing.addons[0].label).toBe('Staple');
  });

  it('rejects a caller without a device token', async () => {
    const res = await companionPricingRoute(
      new NextRequest('http://localhost:3000/api/v1/companion/pricing', { method: 'GET' }),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(401);
  });
});
