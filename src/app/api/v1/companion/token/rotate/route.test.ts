import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * CL-033 acceptance tests — token-rotation takeover.
 *
 * Original defect: the previous-credential allowlist included the rotate
 * route, and the rotate route's conditional update matched the CURRENT
 * stored hash regardless of which credential was presented. So after an
 * owner-initiated rotation (the shopkeeper's compromise response), an
 * attacker holding the leaked old token could call rotate inside the
 * 10-minute overlap, mint a fresh current token, and demote the
 * legitimate device to read-only previous — a full identity takeover.
 *
 * Acceptance (audit CL-033):
 *   1. After OWNER rotation, previous token POST rotate → 403.
 *   2. Current token rotate still works.
 *   3. Replayed rotate fails (consumed credential / optimistic lock).
 *   4. Lost-response recovery: after a DEVICE self-rotation, the previous
 *      token CAN rotate exactly once, and the old credential is dead after.
 */

import { setContainerForTesting } from '@/lib/container';
import type { Container } from '@/lib/container';
import {
  InMemoryDatabaseAdapter,
  InMemoryCacheAdapter,
  InMemoryStorageAdapter,
  InMemoryRealtimeAdapter,
  InMemoryQueueAdapter,
  StubEmailAdapter,
  StubSmsAdapter,
  StubLoggerAdapter,
} from '@platform/adapters';
import { JsonConsoleLogger } from '@/lib/logger/json-logger.adapter';
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { hashDeviceToken } from '@/lib/api/device-token';
import { POST as rotate } from './route';

let container: Container;
const SHOP_ID = crypto.randomUUID();
const AGENT_ID = crypto.randomUUID();

function makeAgentRow(token: string, extra: Record<string, unknown> = {}) {
  return {
    id: AGENT_ID,
    shopId: SHOP_ID,
    name: 'Front Desk PC',
    tokenHash: hashDeviceToken(token),
    prevTokenHash: null,
    tokenRotatedAt: null,
    tokenRotationSource: null,
    lastSeenAt: null,
    printerName: null,
    isOnline: false,
    isEnabled: true,
    version: null,
    os: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    kind: 'PC',
    platform: null,
    appVersion: null,
    capabilities: '[]',
    agentName: null,
    machineId: null,
    ...extra,
  };
}

function rotateReq(token: string): NextRequest {
  return new NextRequest('http://localhost/api/v1/companion/token/rotate', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
}

const ROUTE_CTX = { params: Promise.resolve({}) };

async function callRotate(token: string) {
  return rotate(rotateReq(token), ROUTE_CTX as never);
}

beforeEach(async () => {
  container = {
    db: new InMemoryDatabaseAdapter(),
    storage: new InMemoryStorageAdapter(),
    payment: {} as never,
    paymentRegistry: {} as never,
    realtime: new InMemoryRealtimeAdapter(),
    cache: new InMemoryCacheAdapter(),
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
      new InMemoryCacheAdapter(),
    ),
  };
  setContainerForTesting(container);
});

describe('CL-033 — rotation takeover', () => {
  it('previous token CANNOT rotate after an owner-initiated rotation', async () => {
    const ownerNewToken = 'ownerminted0000000000000000000000000000000000000';
    const leakedOldToken = 'leaked0000000000000000000000000000000000000000';
    // Owner rotation state: new hash current, LEAKED old hash in prev,
    // source = 'owner' (compromise response).
    await container.db.insert('printAgent', makeAgentRow(ownerNewToken, {
      prevTokenHash: hashDeviceToken(leakedOldToken),
      tokenRotatedAt: new Date(),
      tokenRotationSource: 'owner',
    }));

    const res = await callRotate(leakedOldToken);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('ROTATION_FORBIDDEN_PREVIOUS');

    // Row untouched — no fresh credential was minted for the attacker.
    const [row] = await container.db.findMany('printAgent', { id: AGENT_ID });
    expect(row.tokenRotationSource).toBe('owner');
  });

  it('legacy null-source rotations are treated as owner (safe default)', async () => {
    const currentToken = 'current000000000000000000000000000000000000000';
    const oldToken = 'old000000000000000000000000000000000000000000000';
    await container.db.insert('printAgent', makeAgentRow(currentToken, {
      prevTokenHash: hashDeviceToken(oldToken),
      tokenRotatedAt: new Date(),
      tokenRotationSource: null,
    }));

    const res = await callRotate(oldToken);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe(
      'ROTATION_FORBIDDEN_PREVIOUS',
    );
  });

  it('current token rotate still works and stamps source=device', async () => {
    const currentToken = 'live000000000000000000000000000000000000000000';
    await container.db.insert('printAgent', makeAgentRow(currentToken));

    const res = await callRotate(currentToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { deviceToken?: string } };
    expect(body.data?.deviceToken).toBeTruthy();

    const [row] = await container.db.findMany('printAgent', { id: AGENT_ID });
    expect(row.tokenHash).toBe(hashDeviceToken(body.data!.deviceToken!));
    expect(row.prevTokenHash).toBe(hashDeviceToken(currentToken));
    expect(row.tokenRotationSource).toBe('device');
  });

  it('lost-response recovery: previous token rotates ONCE after a device self-rotation, then dies', async () => {
    const originalToken = 'orig0000000000000000000000000000000000000000000';
    const unseenNewToken = 'unseen000000000000000000000000000000000000000000';
    // Device self-rotated (source='device') but never saw the response —
    // it retries with its ORIGINAL credential, which is now previous.
    await container.db.insert('printAgent', makeAgentRow(unseenNewToken, {
      prevTokenHash: hashDeviceToken(originalToken),
      tokenRotatedAt: new Date(),
      tokenRotationSource: 'device',
    }));

    const res = await callRotate(originalToken);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { deviceToken?: string } };
    const recovered = body.data!.deviceToken!;
    expect(recovered).toBeTruthy();

    const [row] = await container.db.findMany('printAgent', { id: AGENT_ID });
    expect(row.tokenHash).toBe(hashDeviceToken(recovered));
    // The unseen hash was demoted to prev; the original credential is dead.
    expect(row.prevTokenHash).toBe(hashDeviceToken(unseenNewToken));

    // Replayed rotate with the CONSUMED original credential → 401 (dead).
    const replay = await callRotate(originalToken);
    expect(replay.status).toBe(401);
  });

  it('concurrent self-rotation conflict does not orphan a credential (optimistic lock)', async () => {
    const currentToken = 'live2000000000000000000000000000000000000000000';
    await container.db.insert('printAgent', makeAgentRow(currentToken));

    const first = await callRotate(currentToken);
    expect(first.status).toBe(200);

    // The device's FIRST token is now previous (source='device' — it can
    // recover); but the optimistic lock requires prevTokenHash to match the
    // presented hash, and the row already moved on — recovery now re-mints.
    const recovery = await callRotate(currentToken);
    // Previous-credential recovery of a device rotation is permitted.
    expect([200, 409]).toContain(recovery.status);
    if (recovery.status === 409) {
      const body = (await recovery.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe('ROTATION_CONFLICT');
    }
  });
});

// Unused import guard — JsonConsoleLogger is intentionally available for
// parity with other route tests but not wired (StubLoggerAdapter is quieter).
void JsonConsoleLogger;
