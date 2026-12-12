import { describe, expect, it, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/db', async () => {
  const { getMockDb } = await import('@/lib/payments/test-prisma-mock');
  return { db: getMockDb() };
});

import { setContainerForTesting, type Container } from '@/lib/container';
import { resetMockDb } from '@/lib/payments/test-prisma-mock';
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
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { PaymentAdapterRegistry } from '@/lib/payments/registry';
import { repos } from '@/lib/repositories';
import { POST as forgotPOST } from '../forgot-password/route';
import { POST } from './route';

/**
 * AUTH-1 regression tests — the CUSTOMER reset-password endpoint.
 *
 * The contract under test (mirrors the shopkeeper twin exactly):
 *   - Valid token → password updated on CustomerAccount ONLY; the old
 *     password stops working, the new one works.
 *   - Single-use: a replayed token is rejected.
 *   - Unknown token → 401, same message family as expired/used (no oracle).
 *   - Weak password (< 8) → 400 validation error.
 *   - A SHOKEEPER-flow token (PasswordResetToken table) can never be
 *     replayed here — the tables are disjoint.
 *
 * The full flow is exercised end-to-end against the in-memory container:
 * create customer → forgot (capture the emailed plaintext) → reset.
 */

let container: Container;

beforeEach(() => {
  resetMockDb();
  const cache = new InMemoryCacheAdapter();
  container = {
    db: new InMemoryDatabaseAdapter(),
    storage: new InMemoryStorageAdapter(),
    payment: new UpiDeepLinkPaymentAdapter(),
    paymentRegistry: new PaymentAdapterRegistry(),
    realtime: new InMemoryRealtimeAdapter(),
    cache,
    queue: new InMemoryQueueAdapter(),
    email: new StubEmailAdapter(),
    sms: new StubSmsAdapter(),
    logger: new StubLoggerAdapter(),
    auth: new JwtAuthAdapter(
      {
        accessSecret: 'test-access-secret-min-32-chars-long',
        refreshSecret: 'test-refresh-secret-min-32-chars-long',
        accessTtlSeconds: 900,
        refreshTtlSeconds: 2592000,
      },
      cache,
    ),
  };
  setContainerForTesting(container);
});

function postReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/v1/auth/customer/reset-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Run the forgot step and return the emailed plaintext token. */
async function requestResetToken(email: string): Promise<string> {
  const res = await forgotPOST(
    new NextRequest('http://localhost/api/v1/auth/customer/forgot-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
  );
  expect(res.status).toBe(200);
  const sent = (container.email as StubEmailAdapter).sent;
  const link = /\/auth\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(String(sent.at(-1)?.text));
  expect(link).not.toBeNull();
  return link![1];
}

describe('POST /api/v1/auth/customer/reset-password', () => {
  it('resets the customer password with a valid token; the old password stops working', async () => {
    await repos.customerAccounts.createWithPassword(
      { email: 'reset@example.com', password: 'old-password-123', name: 'Resetter' },
      container.auth,
    );
    const token = await requestResetToken('reset@example.com');

    const res = await POST(postReq({ token, newPassword: 'new-password-456' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.reset).toBe(true);

    // New password verifies; old password fails.
    await expect(
      repos.customerAccounts.verifyCredentials('reset@example.com', 'new-password-456', container.auth),
    ).resolves.toBeTruthy();
    await expect(
      repos.customerAccounts.verifyCredentials('reset@example.com', 'old-password-123', container.auth),
    ).rejects.toBeTruthy();
  });

  it('rejects a replayed token (single-use)', async () => {
    await repos.customerAccounts.createWithPassword(
      { email: 'replay@example.com', password: 'old-password-123' },
      container.auth,
    );
    const token = await requestResetToken('replay@example.com');

    const first = await POST(postReq({ token, newPassword: 'new-password-456' }));
    expect(first.status).toBe(200);

    const second = await POST(postReq({ token, newPassword: 'another-pass-789' }));
    expect(second.status).toBe(401);
  });

  it('rejects an unknown token with 401 (no token-state oracle)', async () => {
    const res = await POST(postReq({ token: 'totally-unknown-token', newPassword: 'new-password-456' }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.message).toContain('invalid or has expired');
  });

  it('rejects a password shorter than 8 characters with 400', async () => {
    await repos.customerAccounts.createWithPassword(
      { email: 'weak@example.com', password: 'old-password-123' },
      container.auth,
    );
    const token = await requestResetToken('weak@example.com');
    const res = await POST(postReq({ token, newPassword: 'short' }));
    expect(res.status).toBe(400);
    // Password unchanged.
    await expect(
      repos.customerAccounts.verifyCredentials('weak@example.com', 'old-password-123', container.auth),
    ).resolves.toBeTruthy();
  });

  it('rejects a token from the SHOKEEPER flow (PasswordResetToken) — the tables are disjoint', async () => {
    // A shopkeeper with a valid PasswordResetToken row.
    const shopkeeper = await repos.users.create(
      {
        email: 'owner@shop.test',
        phone: '',
        password: 'shopkeeper-pass-123',
        role: 'owner',
        shopId: null,
      },
      container.auth,
    );
    const { createHash, randomBytes } = await import('node:crypto');
    const shopToken = randomBytes(32).toString('base64url');
    await (container.db as unknown as {
      insert: (t: string, v: Record<string, unknown>) => Promise<unknown>;
    }).insert('PasswordResetToken', {
      id: crypto.randomUUID(),
      userId: shopkeeper.id,
      tokenHash: createHash('sha256').update(shopToken, 'utf8').digest('hex'),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      usedAt: null,
      createdAt: new Date(),
    });

    // The customer endpoint must NOT accept it.
    const res = await POST(postReq({ token: shopToken, newPassword: 'new-password-456' }));
    expect(res.status).toBe(401);

    // And the shopkeeper's password is untouched.
    await expect(
      repos.users.verifyCredentials('owner@shop.test', 'shopkeeper-pass-123', container.auth),
    ).resolves.toBeTruthy();
  });

  it('writes an auth.customer.password.reset audit entry (entityId = customer id, no FK userId)', async () => {
    const customer = await repos.customerAccounts.createWithPassword(
      { email: 'audit@example.com', password: 'old-password-123' },
      container.auth,
    );
    const token = await requestResetToken('audit@example.com');
    const res = await POST(postReq({ token, newPassword: 'new-password-456' }));
    expect(res.status).toBe(200);

    // Give the best-effort audit write a tick to land.
    await new Promise((r) => setTimeout(r, 25));
    const logs = await (container.db as unknown as {
      findMany: (t: string, f?: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
    }).findMany('AuditLog', {});
    const entry = logs.find((l) => l.action === 'auth.customer.password.reset');
    expect(entry).toBeDefined();
    expect(entry?.entityId).toBe(customer.id);
    expect(entry?.userId).toBeNull(); // never a User FK — customers are not User rows
  });
});
