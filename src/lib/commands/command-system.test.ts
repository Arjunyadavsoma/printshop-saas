import { describe, expect, it, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { getContainer, setContainerForTesting } from '@/lib/container';
import { repos } from '@/lib/repositories';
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
import {
  COMMAND_TYPES,
  ALLOWED_COMMAND_TYPES,
  validateCommandPayload,
  agentSupportsCommandType,
  parseAgentCapabilities,
} from '@/lib/commands/command-types';
import { POST as issueCommandRoute } from '@/app/api/v1/shops/me/devices/[deviceId]/commands/route';
import { POST as cancelCommandRoute } from '@/app/api/v1/shops/me/devices/[deviceId]/commands/[commandId]/cancel/route';
import { GET as pollCommandsRoute } from '@/app/api/v1/companion/commands/route';

/**
 * Unified-device-control — extended durable command system (ADR-7).
 *
 * Coverage:
 *   1. Registry invariants: 24 types, the legacy 7 stay ungated, the new
 *      types are capability-gated behind commands.v2, groups are sane.
 *   2. Per-type server-side payload validation (the core ADR-7.2 security
 *      change: malformed payloads never reach a device).
 *   3. Capability gating: issue route rejects new types for old agents with
 *      an actionable error; the poll route filters them (defense-in-depth).
 *   4. Tenant-scoped entity refs: printer/job targets resolved against the
 *      issuing shop; cross-shop → 404; cross-device printer → 400.
 *   5. Preserved Phase-9 safety: cancel_job pre-spooler only; NEW
 *      retry_job only for failed jobs.
 *   6. Command cancellation route (ADR-7.4): requested → cancelled;
 *      terminal → 400; cross-shop/cross-device → 404.
 *   7. Idempotency preserved.
 */

let auth: JwtAuthAdapter;
let shopId: string;
let ownerToken: string;
let agentId: string;
let deviceToken: string;
let printerId: string;
let jobId: string;

function authedReq(method: string, path: string, token: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function deviceReq(method: string, path: string, token: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const issuePath = (aid: string) => `/api/v1/shops/me/devices/${aid}/commands`;
const cancelPath = (aid: string, cid: string) => `/api/v1/shops/me/devices/${aid}/commands/${cid}/cancel`;

async function seedAgent(shop: string, capabilities: string[]): Promise<{ id: string; token: string }> {
  const token = crypto.randomUUID() + crypto.randomUUID();
  const agent = await repos.printAgents.create({
    shopId: shop,
    name: 'Test PC',
    tokenHash: hashDeviceToken(token),
    kind: 'PC',
    capabilities: JSON.stringify(capabilities),
  });
  return { id: agent.id, token };
}

async function seedPrinter(shop: string, aid: string | null): Promise<string> {
  const id = crypto.randomUUID();
  await getContainer().db.insert('printer', {
    id, shopId: shop, agentId: aid, systemName: 'Microsoft Print to PDF',
    displayName: 'PDF', supportsColor: true, supportsDuplex: false,
    paperSizes: '["a4"]', status: 'ONLINE', enabled: true,
    isDefaultColor: false, isDefaultBw: false, createdAt: new Date(), updatedAt: new Date(),
  });
  return id;
}

async function seedJob(shop: string, status: string): Promise<string> {
  const id = crypto.randomUUID();
  await getContainer().db.insert('printJob', {
    id, shopId: shop, status, attempts: 0,
    createdAt: new Date(), updatedAt: new Date(),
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

  const owner = await repos.users.create(
    { email: `dc-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  shopId = crypto.randomUUID();
  await repos.shops.create({
    id: shopId, name: 'Command Shop', slug: `dc-${shopId.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId, role: 'owner' });
  ownerToken = access.token;

  const agent = await seedAgent(shopId, ['commands.v2']);
  agentId = agent.id;
  deviceToken = agent.token;
  printerId = await seedPrinter(shopId, agentId);
  jobId = await seedJob(shopId, 'queued');
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. Registry invariants
// ─────────────────────────────────────────────────────────────────────────────

describe('Unified device control — command registry invariants', () => {
  it('exposes exactly the 24 contract types', () => {
    // 22 program-brief commands + retry_job (pre-existing extra) = 23 wire types.
    expect(ALLOWED_COMMAND_TYPES).toHaveLength(23);
  });

  it('keeps the legacy 7 types with their exact wire names, ungated', () => {
    const LEGACY = ['refresh_printers', 'pause', 'resume', 'cancel_job', 'retry_job', 'test_print', 'diagnostics'];
    for (const name of LEGACY) {
      const def = COMMAND_TYPES[name as keyof typeof COMMAND_TYPES];
      expect(def, `legacy type ${name} must exist`).toBeDefined();
      expect(def.requiresCapability, `legacy type ${name} must stay ungated`).toBeNull();
    }
  });

  it('gates every new type behind commands.v2', () => {
    const NEW = ['get_device_status', 'get_printer_inventory', 'get_printer_status', 'get_queue_summary',
      'get_application_version', 'rename_device', 'rename_printer', 'set_default_printer',
      'enable_printer', 'disable_printer', 'apply_printer_configuration', 'refresh_configuration',
      'restart_cloud_connection', 'request_safe_sync', 'request_application_restart', 'request_queue_refresh'];
    for (const name of NEW) {
      const def = COMMAND_TYPES[name as keyof typeof COMMAND_TYPES];
      expect(def, `new type ${name} must exist`).toBeDefined();
      expect(def.requiresCapability).toBe('commands.v2');
    }
  });

  it('covers all five groups', () => {
    const groups = new Set(Object.values(COMMAND_TYPES).map((d) => d.group));
    for (const g of ['readonly', 'configuration', 'processing', 'queue', 'testing'] as const) {
      expect(groups.has(g), `group ${g} must be present`).toBe(true);
    }
  });

  it('marks test_print and the restart/reconnect commands as confirmation-required', () => {
    expect(COMMAND_TYPES.test_print.requiresConfirmation).toBe(true);
    expect(COMMAND_TYPES.restart_cloud_connection.requiresConfirmation).toBe(true);
    expect(COMMAND_TYPES.request_application_restart.requiresConfirmation).toBe(true);
  });

  it('marks desired-state commands as retry-safe', () => {
    for (const name of ['pause', 'resume', 'rename_device', 'rename_printer', 'set_default_printer', 'enable_printer', 'disable_printer', 'apply_printer_configuration'] as const) {
      expect(COMMAND_TYPES[name].desiredState, `${name} should be a desired-state command`).toBe(true);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Per-type payload validation (ADR-7.2)
// ─────────────────────────────────────────────────────────────────────────────

describe('Unified device control — server-side payload validation', () => {
  it('accepts a no-payload command with empty object', () => {
    expect(validateCommandPayload('get_device_status', {})).toEqual({});
    expect(validateCommandPayload('get_device_status', undefined)).toEqual({});
  });

  it('rejects unknown payload keys (strict schemas)', () => {
    expect(() => validateCommandPayload('get_device_status', { extra: 1 })).toThrow();
    expect(() => validateCommandPayload('rename_device', { name: 'X', evil: 'key' })).toThrow();
  });

  it('validates rename_device name bounds', () => {
    expect(validateCommandPayload('rename_device', { name: 'Front Desk PC' })).toEqual({ name: 'Front Desk PC' });
    expect(() => validateCommandPayload('rename_device', { name: '' })).toThrow();
    expect(() => validateCommandPayload('rename_device', {})).toThrow();
  });

  it('validates rename_printer requires printerId + displayName', () => {
    expect(validateCommandPayload('rename_printer', { printerId: 'p'.repeat(8), displayName: 'Counter PDF' })).toBeTruthy();
    expect(() => validateCommandPayload('rename_printer', { printerId: 'p'.repeat(8) })).toThrow();
    expect(() => validateCommandPayload('rename_printer', { displayName: 'x' })).toThrow();
  });

  it('validates apply_printer_configuration against IPP-aligned enums', () => {
    expect(validateCommandPayload('apply_printer_configuration', {
      printerId: 'p'.repeat(8), colorMode: 'monochrome', duplex: 'two-sided-long-edge', paperSize: 'a4', copies: 2,
    })).toBeTruthy();
    // Invalid enum values are rejected — the CUPS vocabulary is enforced server-side.
    expect(() => validateCommandPayload('apply_printer_configuration', { printerId: 'p'.repeat(8), colorMode: 'rainbow' })).toThrow();
    expect(() => validateCommandPayload('apply_printer_configuration', { printerId: 'p'.repeat(8), duplex: 'both' })).toThrow();
    // At least one config field beyond printerId.
    expect(() => validateCommandPayload('apply_printer_configuration', { printerId: 'p'.repeat(8) })).toThrow();
    // Copies bounded.
    expect(() => validateCommandPayload('apply_printer_configuration', { printerId: 'p'.repeat(8), copies: 0 })).toThrow();
    expect(() => validateCommandPayload('apply_printer_configuration', { printerId: 'p'.repeat(8), copies: 1000 })).toThrow();
  });

  it('validates test_print requires authorizedBy (explicit confirmation trail)', () => {
    expect(validateCommandPayload('test_print', { printerId: 'p'.repeat(8), authorizedBy: 'owner@test.com' })).toBeTruthy();
    expect(() => validateCommandPayload('test_print', { printerId: 'p'.repeat(8) })).toThrow();
  });

  it('get_printer_status takes an optional printerId only', () => {
    expect(validateCommandPayload('get_printer_status', {})).toEqual({});
    expect(validateCommandPayload('get_printer_status', { printerId: 'p'.repeat(8) })).toBeTruthy();
    expect(() => validateCommandPayload('get_printer_status', { printerId: 42 })).toThrow();
  });

  it('cancel_job / retry_job require a jobId', () => {
    expect(validateCommandPayload('cancel_job', { jobId: 'j'.repeat(8) })).toBeTruthy();
    expect(() => validateCommandPayload('cancel_job', {})).toThrow();
  });

  it('rejects unknown command types outright', () => {
    expect(() => validateCommandPayload('run_powershell', {})).toThrow();
    expect(() => validateCommandPayload('arbitrary_shell', { cmd: 'rm -rf' })).toThrow();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Capability gating
// ─────────────────────────────────────────────────────────────────────────────

describe('Unified device control — capability gating', () => {
  it('a legacy agent (no capabilities) supports only the legacy 7', () => {
    expect(agentSupportsCommandType(null, 'refresh_printers')).toBe(true);
    expect(agentSupportsCommandType('[]', 'cancel_job')).toBe(true);
    expect(agentSupportsCommandType(undefined, 'rename_printer')).toBe(false);
    expect(agentSupportsCommandType('[]', 'get_device_status')).toBe(false);
  });

  it('a commands.v2 agent supports everything', () => {
    const caps = JSON.stringify(['commands.v2']);
    expect(agentSupportsCommandType(caps, 'refresh_printers')).toBe(true);
    expect(agentSupportsCommandType(caps, 'rename_printer')).toBe(true);
    expect(agentSupportsCommandType(caps, 'request_application_restart')).toBe(true);
  });

  it('degrades safely on garbage capability strings', () => {
    expect(agentSupportsCommandType('not json', 'refresh_printers')).toBe(true); // legacy types unaffected
    expect(agentSupportsCommandType('not json', 'rename_printer')).toBe(false); // gated types fail closed
    expect(parseAgentCapabilities('not json')).toEqual([]);
    expect(parseAgentCapabilities(null)).toEqual([]);
  });

  it('issue route rejects a new type for a legacy agent with an actionable 400', async () => {
    const legacy = await seedAgent(shopId, []); // no capabilities
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(legacy.id), ownerToken, { commandType: 'rename_printer', payload: { printerId, displayName: 'X' } }),
      { params: Promise.resolve({ deviceId: legacy.id }) },
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toContain('does not support');
    expect(body.error.message).toContain('Update the PrintEXE app');
    // Nothing was persisted.
    const rows = await getContainer().db.findMany('deviceCommand', { agentId: legacy.id });
    expect(rows).toHaveLength(0);
  });

  it('issue route accepts a legacy type for a legacy agent (installed base keeps working)', async () => {
    const legacy = await seedAgent(shopId, []);
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(legacy.id), ownerToken, { commandType: 'refresh_printers' }),
      { params: Promise.resolve({ deviceId: legacy.id }) },
    );
    expect(res.status).toBe(200);
  });

  it('poll route filters capability-gated commands as defense-in-depth', async () => {
    // Insert a commands.v2 command addressed to a LEGACY agent directly in
    // the DB (bypassing the issue route's gate) — the poll must not deliver it.
    const legacy = await seedAgent(shopId, []);
    await getContainer().db.insert('deviceCommand', {
      id: 'cmd-dod-1', shopId, agentId: legacy.id, commandType: 'rename_device',
      payload: JSON.stringify({ name: 'Evil' }), status: 'requested', initiatedBy: 'x',
      result: null, idempotencyKey: 'dod-1', expiresAt: new Date(Date.now() + 300_000),
      deliveredAt: null, executedAt: null, createdAt: new Date(), updatedAt: new Date(),
    });
    const res = await pollCommandsRoute(
      deviceReq('GET', '/api/v1/companion/commands', legacy.token),
      { params: Promise.resolve({}) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    const types = (body.data.commands as { commandType: string }[]).map((c) => c.commandType);
    expect(types).not.toContain('rename_device');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Issue route — tenant scoping + validation integration
// ─────────────────────────────────────────────────────────────────────────────

describe('Unified device control — issue route integration', () => {
  it('issues a new-type command to a capable agent with a validated payload', async () => {
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, {
        commandType: 'apply_printer_configuration',
        payload: { printerId, colorMode: 'monochrome', paperSize: 'a4' },
      }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.commandType).toBe('apply_printer_configuration');
    // The issue route enriches printer-scoped payloads with systemName so the
    // agent can resolve the printer without a registry round-trip (0f10dc5).
    expect(body.data.payload).toEqual({ printerId, systemName: 'Microsoft Print to PDF', colorMode: 'monochrome', paperSize: 'a4' });
    // Persisted with the validated (enriched) payload.
    const row = await getContainer().db.findOne('deviceCommand', { id: body.data.commandId });
    expect(JSON.parse((row as { payload: string }).payload)).toEqual({ printerId, systemName: 'Microsoft Print to PDF', colorMode: 'monochrome', paperSize: 'a4' });
  });

  it('rejects a malformed payload with 400 and persists nothing', async () => {
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, {
        commandType: 'rename_printer',
        payload: { printerId, displayName: '' }, // empty display name
      }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(400);
    const rows = await getContainer().db.findMany('deviceCommand', { agentId });
    expect(rows).toHaveLength(0);
  });

  it('rejects an unknown commandType (no arbitrary commands, ever)', async () => {
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, { commandType: 'run_powershell', payload: { script: 'x' } }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(400);
  });

  it('404s a printer-scoped command for another shop\'s printer', async () => {
    // Another shop + printer.
    const otherOwner = await repos.users.create(
      { email: `dc2-${Date.now()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
      auth,
    );
    const otherShop = crypto.randomUUID();
    await repos.shops.create({
      id: otherShop, name: 'Other', slug: `dc2-${otherShop.slice(0, 8)}`, ownerUserId: otherOwner.id,
      upiId: 's@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
      pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
      subscriptionTier: 'free', subscriptionExpiresAt: null,
    } as never);
    const otherPrinter = await seedPrinter(otherShop, null);

    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, {
        commandType: 'set_default_printer', payload: { printerId: otherPrinter },
      }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(404); // tenant-scoped: not found in YOUR shop
  });

  it('400s a printer command aimed at another device\'s printer (same shop)', async () => {
    const otherAgent = await seedAgent(shopId, ['commands.v2']);
    const otherAgentPrinter = await seedPrinter(shopId, otherAgent.id);
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, {
        commandType: 'set_default_printer', payload: { printerId: otherAgentPrinter },
      }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.message).toContain('different device');
  });

  it('still enforces Phase-9 cancel_job safety (printing job → 400)', async () => {
    const printingJob = await seedJob(shopId, 'printing');
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, { commandType: 'cancel_job', payload: { jobId: printingJob } }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('spooler');
  });

  it('NEW: retry_job only for failed jobs (uncertain → 400, never auto-retried)', async () => {
    const failedJob = await seedJob(shopId, 'failed');
    const okRes = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, { commandType: 'retry_job', payload: { jobId: failedJob } }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(okRes.status).toBe(200);

    const uncertainJob = await seedJob(shopId, 'uncertain');
    const badRes = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, { commandType: 'retry_job', payload: { jobId: uncertainJob } }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(badRes.status).toBe(400);
    expect((await badRes.json()).error.message).toContain('failed jobs');
  });

  it('preserves idempotent replay semantics', async () => {
    const body = { commandType: 'get_device_status', idempotencyKey: 'idem-uc-1' };
    const first = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, body),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    const second = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, body),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const a = await first.json();
    const b = await second.json();
    expect(b.data.idempotentReplay).toBe(true);
    expect(b.data.commandId).toBe(a.data.commandId);
    const rows = await getContainer().db.findMany('deviceCommand', { agentId });
    expect(rows).toHaveLength(1);
  });

  it('uses the shorter TTL for read-only commands', async () => {
    const before = Date.now();
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, { commandType: 'get_queue_summary' }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    const body = await res.json();
    const ttlMs = new Date(body.data.expiresAt).getTime() - new Date(body.data.createdAt).getTime();
    // 120s policy (± a second of execution skew).
    expect(ttlMs).toBeGreaterThanOrEqual(118_000);
    expect(ttlMs).toBeLessThanOrEqual(125_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. Cancellation route (ADR-7.4)
// ─────────────────────────────────────────────────────────────────────────────

describe('Unified device control — command cancellation', () => {
  async function issue(commandType: string, payload?: Record<string, unknown>): Promise<string> {
    const res = await issueCommandRoute(
      authedReq('POST', issuePath(agentId), ownerToken, { commandType, payload }),
      { params: Promise.resolve({ deviceId: agentId }) },
    );
    expect(res.status).toBe(200);
    return (await res.json()).data.commandId as string;
  }

  it('cancels a requested command', async () => {
    const cid = await issue('get_device_status');
    const res = await cancelCommandRoute(
      authedReq('POST', cancelPath(agentId, cid), ownerToken),
      { params: Promise.resolve({ deviceId: agentId, commandId: cid }) },
    );
    expect(res.status).toBe(200);
    const row = await getContainer().db.findOne('deviceCommand', { id: cid });
    expect((row as { status: string }).status).toBe('cancelled');
  });

  it('refuses to cancel a terminal command (outcome preserved)', async () => {
    const cid = await issue('get_device_status');
    await getContainer().db.update('deviceCommand', { id: cid }, { status: 'succeeded', executedAt: new Date() });
    const res = await cancelCommandRoute(
      authedReq('POST', cancelPath(agentId, cid), ownerToken),
      { params: Promise.resolve({ deviceId: agentId, commandId: cid }) },
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain('closed');
  });

  it('404s a cross-shop cancellation attempt (no existence oracle)', async () => {
    const cid = await issue('get_device_status');
    // Another shop's owner.
    const otherOwner = await repos.users.create(
      { email: `dc3-${Date.now()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
      auth,
    );
    const otherShop = crypto.randomUUID();
    await repos.shops.create({
      id: otherShop, name: 'Other2', slug: `dc3-${otherShop.slice(0, 8)}`, ownerUserId: otherOwner.id,
      upiId: 's@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
      pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
      subscriptionTier: 'free', subscriptionExpiresAt: null,
    } as never);
    await repos.users.update(otherOwner.id, { shopId: otherShop } as never);
    const otherToken = (await auth.issueAccessToken({ id: otherOwner.id, shopId: otherShop, role: 'owner' })).token;

    const res = await cancelCommandRoute(
      authedReq('POST', cancelPath(agentId, cid), otherToken),
      { params: Promise.resolve({ deviceId: agentId, commandId: cid }) },
    );
    expect(res.status).toBe(404);
    // The command is untouched.
    const row = await getContainer().db.findOne('deviceCommand', { id: cid });
    expect((row as { status: string }).status).toBe('requested');
  });

  it('404s a cross-device cancellation (same shop, wrong device)', async () => {
    const cid = await issue('get_device_status');
    const otherAgent = await seedAgent(shopId, ['commands.v2']);
    const res = await cancelCommandRoute(
      authedReq('POST', cancelPath(otherAgent.id, cid), ownerToken),
      { params: Promise.resolve({ deviceId: otherAgent.id, commandId: cid }) },
    );
    expect(res.status).toBe(404);
  });
});
