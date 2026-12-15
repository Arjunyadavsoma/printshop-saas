import { describe, expect, it, beforeEach } from 'vitest';

/**
 * CL-039 tests — dispatcher-gate scoping to the REQUESTING agent.
 *
 * Original defect: `getDispatchableTasks(shopId)` took no agent id — the
 * gate returned jobs if ANY live PC in the shop had a WINDOWS_QUEUE path
 * for the job's printer, so a job routed to a printer on PC-A was visible
 * and claimable by PC-B (which may not even have that printer) and by
 * mobile devices: wrong-printer printing.
 *
 * Acceptance (audit CL-039): two-PC fixture — PC-B's pending list
 * EXCLUDES PC-A-printer jobs; a mobile token polling pending is refused
 * by the route (tested in the route's own suite; here we pin the gate).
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
import { JwtAuthAdapter } from '@/lib/auth/jwt-auth.adapter';
import { getDispatchableTasks, resolvePcDispatchablePrinters } from './dispatcher-gate';

let container: Container;
const SHOP = crypto.randomUUID();
const SHOP2 = crypto.randomUUID();
const PC_A = crypto.randomUUID(); // has Printer-1 path
const PC_B = crypto.randomUUID(); // has Printer-2 path
const MOBILE = crypto.randomUUID();

const PRINTER_1 = crypto.randomUUID(); // attached to PC-A
const PRINTER_2 = crypto.randomUUID(); // attached to PC-B

function seedAgents() {
  const mk = (id: string, kind: 'PC' | 'MOBILE', enabled = true, online = true) => ({
    id,
    shopId: SHOP,
    name: id.slice(0, 6),
    tokenHash: `hash-${id}`,
    prevTokenHash: null,
    tokenRotatedAt: null,
    tokenRotationSource: null,
    lastSeenAt: new Date(),
    printerName: null,
    isOnline: online,
    isEnabled: enabled,
    version: null,
    os: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    kind,
    platform: null,
    appVersion: null,
    capabilities: '[]',
    agentName: null,
    machineId: null,
  });
  return [mk(PC_A, 'PC'), mk(PC_B, 'PC'), mk(MOBILE, 'MOBILE')];
}

function seedPrinters() {
  return [
    { id: PRINTER_1, shopId: SHOP, name: 'P1', enabled: true },
    { id: PRINTER_2, shopId: SHOP, name: 'P2', enabled: true },
  ];
}

function seedPaths() {
  return [
    // PC-A owns the WINDOWS_QUEUE path for PRINTER_1.
    { id: crypto.randomUUID(), printerId: PRINTER_1, agentId: PC_A, kind: 'WINDOWS_QUEUE', status: 'active' },
    // PC-B owns the path for PRINTER_2.
    { id: crypto.randomUUID(), printerId: PRINTER_2, agentId: PC_B, kind: 'WINDOWS_QUEUE', status: 'active' },
    // A mobile-only IPP path on PRINTER_1 — invisible to PCs.
    { id: crypto.randomUUID(), printerId: PRINTER_1, agentId: MOBILE, kind: 'LAN_IPP', status: 'active' },
  ];
}

function seedJobs() {
  const mk = (printerId: string | null) => ({
    id: crypto.randomUUID(),
    shopId: SHOP,
    fileId: crypto.randomUUID(),
    agentId: null,
    printerId,
    kind: null,
    sourcePages: null,
    taskPdfStorageKey: null,
    taskPdfSha256: null,
    sheetCount: null,
    copies: null,
    colorMode: null,
    paperSize: null,
    duplex: null,
    pagesPerSheet: 1,
    orientation: null,
    scale: null,
    setLabel: null,
    idempotencyKey: crypto.randomUUID(),
    dispatchedAt: null,
    printedAt: null,
    status: 'queued',
    attempts: 0,
    lastError: null,
    queuedAt: new Date(),
    startedAt: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    priority: 0,
    position: 'a0',
    isHeld: false,
    executorMode: 'AUTO',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    lastExecutorKind: null,
  });
  return [mk(PRINTER_1), mk(PRINTER_2), mk(null)];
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

  for (const a of seedAgents()) await container.db.insert('printAgent', a);
  for (const p of seedPrinters()) await container.db.insert('printer', p);
  for (const path of seedPaths()) await container.db.insert('printerPath', path);
  for (const j of seedJobs()) await container.db.insert('printJob', j);
});

describe('resolvePcDispatchablePrinters — CL-039 scoping', () => {
  it('scoped to PC-A: only Printer-1 is dispatchable', async () => {
    const set = await resolvePcDispatchablePrinters(SHOP, PC_A);
    expect(set).not.toBeNull();
    expect([...set!]).toEqual([PRINTER_1]);
  });

  it('scoped to PC-B: only Printer-2 is dispatchable', async () => {
    const set = await resolvePcDispatchablePrinters(SHOP, PC_B);
    expect([...set!]).toEqual([PRINTER_2]);
  });

  it('a MOBILE device resolves NO pc-dispatchable printers', async () => {
    const set = await resolvePcDispatchablePrinters(SHOP, MOBILE);
    expect(set).not.toBeNull();
    expect(set!.size).toBe(0);
  });

  it('an unknown agent resolves an empty set', async () => {
    const set = await resolvePcDispatchablePrinters(SHOP, 'no-such-agent');
    expect(set).not.toBeNull();
    expect(set!.size).toBe(0);
  });

  it('UNSCOPED resolution keeps the shop-wide view (dashboard callers)', async () => {
    const set = await resolvePcDispatchablePrinters(SHOP);
    expect([...set!].sort()).toEqual([PRINTER_1, PRINTER_2].sort());
  });

  it('legacy fallback: a shop with no path rows returns null (pre-v2 behaviour)', async () => {
    const set = await resolvePcDispatchablePrinters(SHOP2);
    expect(set).toBeNull();
  });
});

describe('getDispatchableTasks — CL-039 scoping', () => {
  it("PC-A's queue contains ONLY the PRINTER_1 job (plus null-printer jobs)", async () => {
    const tasks = await getDispatchableTasks(SHOP, 10, PC_A);
    const printers = tasks.map((t: { printerId: string | null }) => t.printerId);
    expect(printers).toContain(PRINTER_1);
    expect(printers).not.toContain(PRINTER_2);
    // Null-printer job is dispatchable to any live PC (legacy semantics).
    expect(printers).toContain(null);
  });

  it("PC-B's queue contains ONLY the PRINTER_2 job — PC-A's job is excluded", async () => {
    const tasks = await getDispatchableTasks(SHOP, 10, PC_B);
    const printers = tasks.map((t: { printerId: string | null }) => t.printerId);
    expect(printers).toContain(PRINTER_2);
    expect(printers).not.toContain(PRINTER_1);
  });

  it('a mobile agent sees NOTHING via the PC poll (gate side)', async () => {
    const tasks = await getDispatchableTasks(SHOP, 10, MOBILE);
    expect(tasks.length).toBe(0);
  });

  it('legacy shop (no paths): rules 1-3 only — every queued task dispatchable', async () => {
    const job = {
      ...seedJobs()[0],
      id: crypto.randomUUID(),
      shopId: SHOP2,
    };
    await container.db.insert('printJob', job);
    const tasks = await getDispatchableTasks(SHOP2, 10, PC_A);
    expect(tasks.length).toBe(1);
  });
});
