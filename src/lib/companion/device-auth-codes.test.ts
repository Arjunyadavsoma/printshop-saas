import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getContainer, setContainerForTesting } from '@/lib/container';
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
import { POST as heartbeatRoute } from '@/app/api/v1/agents/heartbeat/route';
import { POST as refreshRoute } from '@/app/api/v1/auth/refresh/route';
import { refreshFailureToAppError } from '@/app/api/v1/auth/refresh/route';
import { GET as shopSnapshotRoute } from '@/app/api/v1/companion/shop-snapshot/route';
import { repos } from '@/lib/repositories';

/**
 * Distinguishable device-auth + refresh error codes (2026-12-01 incident
 * follow-up). The envelope's `error.code` is the machine-readable contract
 * PrintEXE keys on for recovery routing; the STATUS stays 401/403 and the
 * MESSAGES stay byte-identical for old text-matching clients.
 *
 * Coverage matrix:
 *   missing bearer      → 401 DEVICE_TOKEN_MISSING
 *   unknown token       → 401 DEVICE_TOKEN_INVALID (covers deleted row /
 *                          pepper-rotated / grace-expired — indistinguishable
 *                          BY DESIGN, no enumeration oracle)
 *   disabled device     → 403 DEVICE_DISABLED
 *   previous-credential outside read-only allowlist → 403 TOKEN_OVERLAP_READ_ONLY
 *   refresh garbage     → 401 DEVICE_REFRESH_INVALID
 *   refresh expired row → 401 DEVICE_REFRESH_EXPIRED
 *   refresh replay race → 401 DEVICE_REFRESH_REPLAYED (mapping unit-level)
 */
let shopId: string;
let agentId: string;
let deviceToken: string;
let testIp: string;

function req(method: string, path: string, token?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-forwarded-for': testIp,
  };
  if (token !== undefined) headers.Authorization = `Bearer ${token}`;
  return new NextRequest(`http://localhost:3000${path}`, { method, headers });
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

  // Seed one shop + owner + enabled agent (the happy-path credential).
  const owner = await repos.users.create(
    { email: `codes-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  shopId = crypto.randomUUID();
  await repos.shops.create({
    id: shopId, name: 'Codes Shop', slug: `codes-${shopId.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId } as never);

  agentId = crypto.randomUUID();
  deviceToken = `codes-token-${agentId}`;
  await db.insert('printAgent', {
    id: agentId, shopId, name: 'codes-device',
    tokenHash: hashDeviceToken(deviceToken),
    prevTokenHash: null, tokenRotatedAt: null,
    lastSeenAt: null, printerName: null, isOnline: false, isEnabled: true,
    version: null, os: 'win32', createdAt: new Date(), updatedAt: new Date(),
  });
});

describe('device-auth error codes — POST /agents/heartbeat', () => {
  it('missing bearer token → 401 with code DEVICE_TOKEN_MISSING', async () => {
    const res = await heartbeatRoute(req('POST', '/api/v1/agents/heartbeat'), {} as never);
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('DEVICE_TOKEN_MISSING');
    expect(body.error.message).toBe('Missing device token');
  });

  it('unknown token → 401 with code DEVICE_TOKEN_INVALID', async () => {
    const res = await heartbeatRoute(
      req('POST', '/api/v1/agents/heartbeat', 'token-that-matches-no-row'),
      {} as never,
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('DEVICE_TOKEN_INVALID');
    expect(body.error.message).toBe('Unknown device token');
  });

  it('disabled device → 403 with code DEVICE_DISABLED (message unchanged)', async () => {
    await getContainer().db.update('printAgent', { id: agentId }, { isEnabled: false } as never);
    const res = await heartbeatRoute(req('POST', '/api/v1/agents/heartbeat', deviceToken), {} as never);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('DEVICE_DISABLED');
    expect(String(body.error.message)).toContain('DEVICE_DISABLED');
    expect(String(body.error.message)).toContain('/shop/devices');
  });

  it('previous credential on a mutating route → 403 with code TOKEN_OVERLAP_READ_ONLY', async () => {
    // Rotate the agent: the CURRENT token becomes prevTokenHash (inside the
    // 10-minute grace window). shop-snapshot is NOT on the read-only
    // allowlist, so the previous credential is rejected with the overlap code.
    await getContainer().db.update(
      'printAgent',
      { id: agentId },
      {
        prevTokenHash: hashDeviceToken(deviceToken),
        tokenRotatedAt: new Date(),
        tokenHash: hashDeviceToken('rotated-successor-token'),
      } as never,
    );
    const res = await shopSnapshotRoute(
      req('GET', '/api/v1/companion/shop-snapshot', deviceToken),
      {} as never,
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('TOKEN_OVERLAP_READ_ONLY');
    expect(String(body.error.message)).toContain('TOKEN_OVERLAP_READ_ONLY');
  });

  it('a valid token still heartbeats 200 (the codes did not break the happy path)', async () => {
    const res = await heartbeatRoute(req('POST', '/api/v1/agents/heartbeat', deviceToken), {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.agentId).toBe(agentId);
  });

  // ── Phase 5: heartbeat v2 response carries sync hints + interval guidance ──
  it('a valid heartbeat returns serverTime, syncHint, and heartbeatIntervalSeconds', async () => {
    const res = await heartbeatRoute(req('POST', '/api/v1/agents/heartbeat', deviceToken), {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.serverTime).toBeTruthy(); // ISO timestamp
    expect(typeof body.data.heartbeatIntervalSeconds).toBe('number');
    expect(body.data.heartbeatIntervalSeconds).toBe(30); // the server's recommended cadence
    expect(body.data.syncHint).toBeDefined();
    expect(typeof body.data.syncHint.cursor).toBe('number');
    expect(body.data.syncHint.dirty).toBe(false); // no cursor sent + no events → not dirty
  });

  it('syncHint.dirty is true when the device\'s lastSyncCursor lags the shop rev', async () => {
    // Create an order → bumps the shop's syncRev to 1 (the outbox append).
    await repos.orders.create({ shopId, customerToken: 'tok-hb-dirty' });

    // The device reports it's at cursor 0 (hasn't synced yet).
    const hbReq = new NextRequest('http://localhost:3000/api/v1/agents/heartbeat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
      body: JSON.stringify({ lastSyncCursor: 0 }),
    });
    const res = await heartbeatRoute(hbReq, {} as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.syncHint.cursor).toBe(1); // the shop's current rev
    expect(body.data.syncHint.dirty).toBe(true); // the device lags → pull a delta now
  });

  it('syncHint.dirty is false when the device is caught up', async () => {
    await repos.orders.create({ shopId, customerToken: 'tok-hb-caught' });
    // Device reports it's at cursor 1 (the current rev after the create).
    const hbReq = new NextRequest('http://localhost:3000/api/v1/agents/heartbeat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
      body: JSON.stringify({ lastSyncCursor: 1 }),
    });
    const res = await heartbeatRoute(hbReq, {} as never);
    const body = await res.json();
    expect(body.data.syncHint.cursor).toBe(1);
    expect(body.data.syncHint.dirty).toBe(false); // caught up
  });
});

describe('refresh error codes — POST /auth/refresh', () => {
  it('garbage token → 401 with code DEVICE_REFRESH_INVALID (message unchanged)', async () => {
    const res = await refreshRoute(
      new NextRequest('http://localhost:3000/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
        body: JSON.stringify({ refreshToken: 'garbage' }),
      }),
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('DEVICE_REFRESH_INVALID');
    expect(body.error.message).toBe('Refresh token is invalid, expired, or already used');
  });

  it('a valid refresh token rotates 200 and the new pair works', async () => {
    const auth = getContainer().auth as JwtAuthAdapter;
    const issued = await auth.issueRefreshToken({ id: 'u1', shopId, role: 'owner' });
    const res = await refreshRoute(
      new NextRequest('http://localhost:3000/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
        body: JSON.stringify({ refreshToken: issued.token }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.refreshToken).not.toBe(issued.token);
    // The consumed token is now dead — DEVICE_REFRESH_INVALID (row removed).
    const replay = await refreshRoute(
      new NextRequest('http://localhost:3000/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
        body: JSON.stringify({ refreshToken: issued.token }),
      }),
    );
    expect(replay.status).toBe(401);
    expect((await replay.json()).error.code).toBe('DEVICE_REFRESH_INVALID');
  });

  it('a store row that expired while the JWT still verifies → DEVICE_REFRESH_EXPIRED', async () => {
    const auth = getContainer().auth as JwtAuthAdapter;
    const issued = await auth.issueRefreshToken({ id: 'u2', shopId, role: 'owner' });
    // Force the STORE row into the past (the DB sweep / clock-skew path):
    // the JWT signature still verifies, but consume() reports 'expired'.
    const claims = await auth.verifyRefreshToken(issued.token);
    expect(claims).not.toBeNull();
    await getContainer().db.update(
      'refreshToken',
      { jti: claims!.jti },
      { expiresAt: new Date(Date.now() - 1000) } as never,
    );
    const res = await refreshRoute(
      new NextRequest('http://localhost:3000/api/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': testIp },
        body: JSON.stringify({ refreshToken: issued.token }),
      }),
    );
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('DEVICE_REFRESH_EXPIRED');
  });

  it('reason → AppError mapping is exhaustive and 401-only', () => {
    const invalid = refreshFailureToAppError('invalid');
    expect(invalid.code).toBe('DEVICE_REFRESH_INVALID');
    expect(invalid.statusCode).toBe(401);
    const replayed = refreshFailureToAppError('replayed');
    expect(replayed.code).toBe('DEVICE_REFRESH_REPLAYED');
    expect(replayed.statusCode).toBe(401);
    const expired = refreshFailureToAppError('expired');
    expect(expired.code).toBe('DEVICE_REFRESH_EXPIRED');
    expect(expired.statusCode).toBe(401);
    // Messages never include token material.
    for (const reason of ['invalid', 'replayed', 'expired'] as const) {
      expect(refreshFailureToAppError(reason).message).not.toMatch(/Bearer|ey[A-Za-z0-9_-]+/);
    }
  });
});
