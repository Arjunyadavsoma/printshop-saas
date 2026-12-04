import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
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
import { PaymentAdapterRegistry } from '@/lib/payments/registry';
import { setContainerForTesting } from '@/lib/container';
import type { Container } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { withConsoleAuth, TIER_STAFF, TIER_OPERATOR, TIER_OWNER } from '@/lib/console/guard';

/**
 * Console guard security tests (Phase 2 regression).
 *
 * BEFORE the fix: every /api/console/* route resolved a fixed demo shop with
 * NO authentication. These tests pin the guard's contract so a future route
 * cannot regress to unauthenticated access:
 *   - no token → 401
 *   - invalid/garbage token → 401
 *   - valid token but user deleted → 401
 *   - stale shop scope (JWT shopId ≠ current membership) → 401
 *   - authenticated user with NO shop (admin/global) → 403
 *   - role below the route's tier → 403
 *   - valid owner/operator/staff on permitted tiers → 200 + correct principal
 */

let auth: JwtAuthAdapter;
let container: Container;

let ownerId: string;
let ownerToken: string;
let operatorId: string;
let operatorToken: string;
let staffId: string;
let staffToken: string;
let shopId: string;
let adminNoShopToken: string;
let customerToken: string;

beforeEach(async () => {
  const db = new InMemoryDatabaseAdapter();
  const cache = new InMemoryCacheAdapter();
  auth = new JwtAuthAdapter(
    { accessSecret: 'test-access-secret', refreshSecret: 'test-refresh-secret', accessTtlSeconds: 900, refreshTtlSeconds: 2592000 },
    cache,
  );
  container = {
    db,
    storage: new InMemoryStorageAdapter(),
    payment: new UpiDeepLinkPaymentAdapter(),
    paymentRegistry: new PaymentAdapterRegistry(),
    realtime: new InMemoryRealtimeAdapter(),
    cache,
    queue: new InMemoryQueueAdapter(),
    email: new StubEmailAdapter(),
    sms: new StubSmsAdapter(),
    logger: new JsonConsoleLogger({ service: 'test' }),
    auth,
  };
  setContainerForTesting(container);

  shopId = crypto.randomUUID();
  await repos.shops.create({
    id: shopId, name: 'Guard Shop', slug: `guard-shop-${shopId.slice(0, 8)}`, ownerUserId: 'x',
    upiId: 'guard@upi', paymentProvider: 'googlepay', paymentCredentials: '',
    pricingConfig: '{}', address: 'Street', phone: '5550000000',
    timezone: 'Asia/Kolkata', isActive: true, subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);

  const mkUser = async (email: string, role: string) => {
    const u = await repos.users.create(
      { email, phone: '5550000000', password: 'Passw0rd!', role: role as never, shopId: null },
      auth,
    );
    await repos.users.update(u.id, { shopId } as never);
    return u;
  };

  const owner = await mkUser('owner@guard.test', 'owner');
  ownerId = owner.id;
  ownerToken = (await auth.issueAccessToken({ id: owner.id, shopId, role: 'owner' })).token;

  const operator = await mkUser('operator@guard.test', 'operator');
  operatorId = operator.id;
  operatorToken = (await auth.issueAccessToken({ id: operator.id, shopId, role: 'operator' })).token;

  const staff = await mkUser('staff@guard.test', 'staff');
  staffId = staff.id;
  staffToken = (await auth.issueAccessToken({ id: staff.id, shopId, role: 'staff' })).token;

  // Platform admin with NO shop scope — must be refused (403), not 500.
  const admin = await repos.users.create(
    { email: 'admin@guard.test', phone: '5550000000', password: 'Passw0rd!', role: 'admin' as never, shopId: null },
    auth,
  );
  adminNoShopToken = (await auth.issueAccessToken({ id: admin.id, shopId: null, role: 'admin' })).token;

  // A customer-role token (customer tokens never carry a shop scope).
  customerToken = (await auth.issueAccessToken({ id: 'cust-1', shopId: null, role: 'customer' })).token;
});

function req(token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/console/test-route', {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

/** Minimal handler that echoes the principal — proves the handler ran. */
const echo = withConsoleAuth(async (_req, principal) =>
  Response.json({ ok: true, data: { userId: principal.userId, shopId: principal.shopId, role: principal.role } }),
);

const ownerOnlyEcho = withConsoleAuth(
  async (_req, principal) => Response.json({ ok: true, data: { userId: principal.userId } }),
  { minTier: TIER_OWNER },
);

describe('withConsoleAuth — authentication', () => {
  it('rejects requests with no bearer token (401 UNAUTHORIZED)', async () => {
    const res = await echo(req(), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('rejects garbage tokens (401)', async () => {
    const res = await echo(req('not-a-jwt'), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(401);
  });

  it('rejects a token whose user no longer exists (401)', async () => {
    const ghost = (await auth.issueAccessToken({ id: 'ghost-user', shopId, role: 'owner' })).token;
    const res = await echo(req(ghost), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(401);
  });

  it('rejects a STALE shop scope — JWT shopId ≠ current membership (401)', async () => {
    // Owner got moved to a different shop AFTER the token was issued.
    await repos.users.update(ownerId, { shopId: 'another-shop' } as never);
    const res = await echo(req(ownerToken), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(401);
  });

  it('rejects a customer-role token (customer identities never resolve to shop users → 401)', async () => {
    // Customer tokens are minted with a CustomerAccount id as `sub`; the
    // guard resolves principals from the USERS table only, so a customer
    // token always fails the user lookup — it can never reach a handler.
    const res = await echo(req(customerToken), { params: Promise.resolve({}) } as never);
    expect([401, 403]).toContain(res.status);
  });

  it('rejects an admin with no shop scope (403, not 500)', async () => {
    const res = await echo(req(adminNoShopToken), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe('FORBIDDEN');
  });
});

describe('withConsoleAuth — role tiers', () => {
  it('passes the correct principal for a valid owner', async () => {
    const res = await echo(req(ownerToken), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.userId).toBe(ownerId);
    expect(body.data.shopId).toBe(shopId);
    expect(body.data.role).toBe('owner');
  });

  it('allows staff on staff-tier routes', async () => {
    const res = await echo(req(staffToken), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(200);
  });

  it('allows operator on operator-tier routes', async () => {
    const opEcho = withConsoleAuth(
      async (_req, principal) => Response.json({ ok: true, data: { userId: principal.userId } }),
      { minTier: TIER_OPERATOR },
    );
    const res = await opEcho(req(operatorToken), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(200);
  });

  it('BLOCKS staff from operator-tier routes (403)', async () => {
    const opEcho = withConsoleAuth(
      async () => Response.json({ ok: true, data: {} }),
      { minTier: TIER_OPERATOR },
    );
    const res = await opEcho(req(staffToken), { params: Promise.resolve({}) } as never);
    expect(res.status).toBe(403);
  });

  it('BLOCKS staff and operator from owner-tier routes (pricing/settings policy) (403)', async () => {
    const staffRes = await ownerOnlyEcho(req(staffToken), { params: Promise.resolve({}) } as never);
    expect(staffRes.status).toBe(403);
    const operatorRes = await ownerOnlyEcho(req(operatorToken), { params: Promise.resolve({}) } as never);
    expect(operatorRes.status).toBe(403);
    const ownerRes = await ownerOnlyEcho(req(ownerToken), { params: Promise.resolve({}) } as never);
    expect(ownerRes.status).toBe(200);
  });

  it('verifies the operator token belongs to the operator user (no identity confusion)', async () => {
    const res = await echo(req(operatorToken), { params: Promise.resolve({}) } as never);
    const body = await res.json();
    expect(body.data.userId).toBe(operatorId);
    expect(body.data.userId).not.toBe(ownerId);
    expect(body.data.userId).not.toBe(staffId);
  });
});

describe('withConsoleAuth — rate limiting', () => {
  it('rate-limits excessive requests from one user (429)', async () => {
    const tightEcho = withConsoleAuth(
      async () => Response.json({ ok: true, data: {} }),
      { rateLimit: { limit: 3, windowSeconds: 60 } },
    );
    const ctx = { params: Promise.resolve({}) } as never;
    let last = 200;
    for (let i = 0; i < 6; i++) {
      last = (await tightEcho(req(ownerToken), ctx)).status;
    }
    expect(last).toBe(429);
  });
});
