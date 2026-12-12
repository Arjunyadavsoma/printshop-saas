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
import { POST } from './route';

/**
 * AUTH-1 regression tests — the CUSTOMER forgot-password endpoint.
 *
 * The contract under test (mirrors the shopkeeper twin exactly):
 *   - Anti-enumeration: unknown email, malformed body, and happy path all
 *     return 200 { sent: true } — indistinguishable.
 *   - A token is minted ONLY for an existing CustomerAccount (CustomerResetToken
 *     table, never PasswordResetToken / User).
 *   - Only the SHA-256 hash is stored; the plaintext rides the email link
 *     (/auth/reset-password?token=...).
 *   - Token stockpiling prevention: a new request invalidates prior unused
 *     tokens for the same customer.
 *   - Rate limit: 5 requests / 15 min per IP.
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
  return new NextRequest('http://localhost/api/v1/auth/customer/forgot-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function customerResetTokenRows(): Promise<Array<Record<string, unknown>>> {
  // Empty filter matches every row (Object.entries({}).every → vacuously true).
  return (container.db as unknown as {
    findMany: (t: string, f?: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
  }).findMany('CustomerResetToken', {});
}

describe('POST /api/v1/auth/customer/forgot-password', () => {
  it('returns 200 {sent:true} for an unknown email and mints NO token (anti-enumeration)', async () => {
    const res = await POST(postReq({ email: 'nobody@example.com' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.sent).toBe(true);
    expect(await customerResetTokenRows()).toHaveLength(0);
    expect((container.email as StubEmailAdapter).sent).toHaveLength(0);
  });

  it('returns 200 {sent:true} for a malformed body (indistinguishable from success)', async () => {
    const res = await POST(postReq('not-json'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data.sent).toBe(true);
  });

  it('mints a single-use hashed token for an existing customer and emails the /auth/reset-password link', async () => {
    const customer = await repos.customerAccounts.createWithPassword(
      { email: 'forgetful@example.com', password: 'original-pass-123', name: 'Forgetful' },
      container.auth,
    );

    const res = await POST(postReq({ email: 'Forgetful@Example.com' }));
    expect(res.status).toBe(200);

    const rows = await customerResetTokenRows();
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.customerId).toBe(customer.id);
    expect(row.usedAt).toBeNull();

    // The stored value is a SHA-256 hash (64 hex chars), never the plaintext.
    const storedHash = String(row.tokenHash);
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);

    // The email carries the plaintext token against the CONSUMER reset page.
    const sent = (container.email as StubEmailAdapter).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('forgetful@example.com');
    const link = /\/auth\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(
      String(sent[0].text),
    );
    expect(link).not.toBeNull();
    const plaintext = link![1];
    expect(plaintext.length).toBeGreaterThanOrEqual(40);
    expect(storedHash).not.toBe(plaintext);

    // The hash must be the SHA-256 of the emailed plaintext.
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(plaintext, 'utf8').digest('hex')).toBe(storedHash);
  });

  it('invalidates previous unused tokens when a new one is requested (no stockpiling)', async () => {
    await repos.customerAccounts.createWithPassword(
      { email: 'stock@example.com', password: 'original-pass-123' },
      container.auth,
    );
    await POST(postReq({ email: 'stock@example.com' }));
    const first = (await customerResetTokenRows())[0];
    expect(first.usedAt).toBeNull();

    await POST(postReq({ email: 'stock@example.com' }));
    const rows = await customerResetTokenRows();
    expect(rows).toHaveLength(2);
    // The FIRST token is now used; only the newest stays valid.
    const firstRow = rows.find((r) => r.id === first.id);
    expect(firstRow?.usedAt).not.toBeNull();
  });

  it('rate-limits to 5 requests per 15 minutes per IP', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await POST(postReq({ email: 'rl@example.com' }));
      expect(res.status).toBe(200);
    }
    const res = await POST(postReq({ email: 'rl@example.com' }));
    expect(res.status).toBe(429);
  });
});
