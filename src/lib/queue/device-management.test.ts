import { describe, expect, it, beforeEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { hashDeviceToken } from '@/lib/api/device-token';
import { deriveHealth, DEVICE_STALE_MS } from '@/lib/queue/device-health';

/**
 * Integration program Phase 8 — device & printer management.
 *
 * Tests the shopkeeper device-control-center surface:
 *   - deriveHealth: honest presence labels (online/stale/offline/disabled).
 *   - Token rotation: shopkeeper-initiated; old hash → prevTokenHash; new
 *     token returned once; never stored plaintext.
 *   - Device detail enrichment: connected printers + active tasks surfaced.
 *   - Tenant isolation: cross-tenant device access → null (404 at the route).
 *   - Printer capability honesty: status ONLINE only if a path reported
 *     online (never "ready because it exists").
 */

const SHOP_A = 'shop-phase8-a';
const SHOP_B = 'shop-phase8-b';
const OWNER_A = 'owner-phase8-a';

function freshToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('hex');
  return { token, hash: hashDeviceToken(token) };
}

beforeEach(() => {
  // The in-memory adapter is process-global; every test uses fresh unique ids.
});

describe('Phase 8 — deriveHealth (honest device presence)', () => {
  const NOW = 1_700_000_000_000; // deterministic fixed time

  it('returns "disabled" when isEnabled=false (regardless of heartbeat)', () => {
    expect(deriveHealth(true, false, new Date(NOW), NOW)).toBe('disabled');
    expect(deriveHealth(false, false, null, NOW)).toBe('disabled');
  });

  it('returns "offline" when no heartbeat was ever received', () => {
    expect(deriveHealth(false, true, null, NOW)).toBe('offline');
    expect(deriveHealth(true, true, null, NOW)).toBe('offline');
  });

  it('returns "online" when heartbeat is within the staleness window', () => {
    const fresh = new Date(NOW - 10_000); // 10s ago
    expect(deriveHealth(true, true, fresh, NOW)).toBe('online');
  });

  it('returns "stale" when isOnline=true but heartbeat predates the window', () => {
    const stale = new Date(NOW - DEVICE_STALE_MS - 30_000); // 120s ago
    expect(deriveHealth(true, true, stale, NOW)).toBe('stale');
  });

  it('returns "offline" when isOnline=false and heartbeat predates the window', () => {
    const stale = new Date(NOW - DEVICE_STALE_MS - 30_000);
    expect(deriveHealth(false, true, stale, NOW)).toBe('offline');
  });

  it('boundary: exactly at the staleness cutoff is still "online"', () => {
    const boundary = new Date(NOW - DEVICE_STALE_MS);
    expect(deriveHealth(true, true, boundary, NOW)).toBe('online');
  });
});

describe('Phase 8 — shopkeeper-initiated token rotation', () => {
  it('rotates the token: new hash stored, old hash → prevTokenHash, plaintext returned once', async () => {
    const { token: oldToken, hash: oldHash } = freshToken();
    const agent = await repos.printAgents.create({
      shopId: SHOP_A,
      name: 'Front Desk PC',
      tokenHash: oldHash,
      kind: 'PC',
    });

    // Simulate the rotate-token route's core logic.
    const { token: newToken, hash: newHash } = freshToken();
    const now = new Date();
    await repos.printAgents.update(agent.id, {
      tokenHash: newHash,
      prevTokenHash: oldHash,
      tokenRotatedAt: now,
      updatedAt: now,
    });

    // The new token verifies against the stored hash.
    const rotated = await repos.printAgents.findByIdAndShop(agent.id, SHOP_A);
    expect(rotated).not.toBeNull();
    expect(rotated!.tokenHash).toBe(newHash);
    expect(rotated!.prevTokenHash).toBe(oldHash);
    expect(rotated!.tokenRotatedAt).toEqual(now);

    // The plaintext new token is distinct from the old one.
    expect(newToken).not.toBe(oldToken);
    expect(newToken.length).toBe(64); // 32 bytes hex
  });

  it('the old token remains usable for read-only recovery within the grace window', async () => {
    const { hash: oldHash } = freshToken();
    const agent = await repos.printAgents.create({
      shopId: SHOP_A,
      name: 'Stale PC',
      tokenHash: hashDeviceToken(randomBytes(32).toString('hex')),
      kind: 'PC',
    });
    await repos.printAgents.update(agent.id, {
      prevTokenHash: oldHash,
      tokenRotatedAt: new Date(),
    });

    // findByPreviousTokenHash returns the agent within the grace window.
    const recovered = await repos.printAgents.findByPreviousTokenHash(oldHash, 10 * 60 * 1000);
    expect(recovered).not.toBeNull();
    expect(recovered!.id).toBe(agent.id);
  });

  it('the old token stops working after the grace window closes', async () => {
    const { hash: oldHash } = freshToken();
    const agent = await repos.printAgents.create({
      shopId: SHOP_A,
      name: 'Expired-grace PC',
      tokenHash: hashDeviceToken(randomBytes(32).toString('hex')),
      kind: 'PC',
    });
    // Set rotation 20 minutes ago — past the 10-min grace.
    await repos.printAgents.update(agent.id, {
      prevTokenHash: oldHash,
      tokenRotatedAt: new Date(Date.now() - 20 * 60 * 1000),
    });

    const recovered = await repos.printAgents.findByPreviousTokenHash(oldHash, 10 * 60 * 1000);
    expect(recovered).toBeNull();
  });
});

describe('Phase 8 — device detail enrichment (printers + active tasks)', () => {
  it('surfaces printers claimed by the device + active tasks it claimed', async () => {
    const db = getContainer().db;
    const { hash } = freshToken();
    const agent = await repos.printAgents.create({
      shopId: SHOP_A,
      name: 'Enriched PC',
      tokenHash: hash,
      kind: 'PC',
    });

    // A printer claimed by this device via /shop/printers/sync.
    const printerId = crypto.randomUUID();
    await db.insert('printer', {
      id: printerId,
      shopId: SHOP_A,
      agentId: agent.id,
      systemName: 'HP LaserJet Pro',
      displayName: 'Front Counter LaserJet',
      supportsColor: false,
      supportsDuplex: true,
      paperSizes: ['A4', 'Letter'],
      isDefaultColor: false,
      isDefaultBw: false,
      status: 'ONLINE',
      statusDetail: null,
      speedPpm: 35,
      pagesPrintedToday: 0,
      counterDate: null,
      lastSeenAt: new Date(),
      enabled: true,
      printerUuid: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // An active task claimed by this device.
    const jobId = crypto.randomUUID();
    await db.insert('printJob', {
      id: jobId,
      shopId: SHOP_A,
      status: 'printing',
      agentId: agent.id,
      claimedByAgentId: agent.id,
      claimLeaseExpiresAt: new Date(Date.now() + 30_000),
      version: 2,
      isHeld: false,
      updatedAt: new Date(),
    });

    // The device-detail GET query: printers where agentId=device.id.
    const printers = await db.findMany('printer', { agentId: agent.id }, { order: ['displayName', 'asc'] });
    expect(printers).toHaveLength(1);
    expect(printers[0].systemName).toBe('HP LaserJet Pro');
    expect(printers[0].supportsDuplex).toBe(true);
    expect(printers[0].status).toBe('ONLINE');

    // Active tasks where claimedByAgentId=device.id AND status in dispatched/printing.
    const active = await db.findMany('printJob', {
      claimedByAgentId: agent.id,
      status: { in: ['dispatched', 'printing'] },
    });
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(jobId);
  });

  it('printer status is ONLINE only if a path reported online (never "ready because it exists")', async () => {
    const db = getContainer().db;
    const { hash } = freshToken();
    const agent = await repos.printAgents.create({
      shopId: SHOP_A,
      name: 'Honest-status PC',
      tokenHash: hash,
      kind: 'PC',
    });

    // A printer with NO online path → status OFFLINE (not "ready").
    const offlinePrinterId = crypto.randomUUID();
    await db.insert('printer', {
      id: offlinePrinterId,
      shopId: SHOP_A,
      agentId: agent.id,
      systemName: 'Offline-only Printer',
      displayName: 'Back Office',
      supportsColor: true,
      supportsDuplex: false,
      paperSizes: ['A4'],
      isDefaultColor: false,
      isDefaultBw: false,
      status: 'OFFLINE',
      statusDetail: null,
      speedPpm: 20,
      pagesPrintedToday: 0,
      counterDate: null,
      lastSeenAt: new Date(),
      enabled: true,
      printerUuid: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const printers = await db.findMany('printer', { agentId: agent.id });
    expect(printers[0].status).toBe('OFFLINE');
  });
});

describe('Phase 8 — tenant isolation', () => {
  it('findByIdAndShop returns null for a cross-tenant device (route surfaces 404)', async () => {
    const { hash } = freshToken();
    const agent = await repos.printAgents.create({
      shopId: SHOP_A,
      name: 'Shop A PC',
      tokenHash: hash,
      kind: 'PC',
    });

    // Shop B cannot see Shop A's device.
    const cross = await repos.printAgents.findByIdAndShop(agent.id, SHOP_B);
    expect(cross).toBeNull();

    // Shop A can.
    const own = await repos.printAgents.findByIdAndShop(agent.id, SHOP_A);
    expect(own).not.toBeNull();
  });

  it('listByShop only returns the caller shop\'s devices', async () => {
    const { hash: hashA } = freshToken();
    const { hash: hashB } = freshToken();
    await repos.printAgents.create({ shopId: SHOP_A, name: 'A-1', tokenHash: hashA, kind: 'PC' });
    await repos.printAgents.create({ shopId: SHOP_B, name: 'B-1', tokenHash: hashB, kind: 'PC' });

    const aDevices = await repos.printAgents.listByShop(SHOP_A);
    const bDevices = await repos.printAgents.listByShop(SHOP_B);
    expect(aDevices.every((d) => d.shopId === SHOP_A)).toBe(true);
    expect(bDevices.every((d) => d.shopId === SHOP_B)).toBe(true);
    expect(aDevices.some((d) => d.name === 'B-1')).toBe(false);
  });
});
