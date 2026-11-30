import { describe, expect, it, beforeEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Mock the db module to prevent PrismaClient from being created with an
// invalid SQLite URL (same pattern as companion-api.test.ts).
vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { GET as listJobs } from '@/app/api/v1/shops/me/jobs/route';
import { POST as resolveJob } from '@/app/api/v1/shops/me/jobs/[jobId]/resolve/route';

/**
 * Phase 10 regression suite — shopkeeper operator resolution.
 *
 * Contract under test (fix in this phase):
 *  - `uncertain` jobs (lease-expiry sweep: device crashed/disconnected mid
 *    print, physical outcome UNKNOWN) are operator-resolvable exactly like
 *    `needs_review`. Phase 9's cancel_job rejection already directed
 *    uncertain jobs to this endpoint; before the fix the endpoint itself
 *    rejected them with 409 — an unreachable operator path for the most
 *    safety-critical job state (possible double-print if mishandled).
 *  - The jobs list accepts the full 12-state TaskStatus filter set
 *    (uncertain included).
 *  - Everything else about resolution is preserved: only the two
 *    operator-review states resolve, terminal outcomes never requeue,
 *    tenant scoping holds, and the audit trail records the true prior
 *    status.
 */

let shopId: string;
let ownerToken: string;
let otherShopToken: string;
let testIp: string;

function ownerReq(method: string, path: string, token: string, body?: unknown) {
  // `any` init — same pattern as companion-api.test.ts: NextRequest's
  // RequestInit types differ subtly from the DOM RequestInit.
  const init: any = {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'x-forwarded-for': testIp,
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new NextRequest(`http://localhost:3000${path}`, init);
}

async function list(path: string, token: string) {
  return listJobs(ownerReq('GET', path, token), { params: Promise.resolve({}) });
}

async function seedShop(namePrefix: string) {
  const container = getContainer();
  const auth = container.auth;
  const owner = await repos.users.create(
    { email: `${namePrefix}-${Date.now()}-${Math.random()}@test.com`, phone: '5555555555', password: 'testpass', role: 'owner', shopId: null },
    auth,
  );
  const sid = crypto.randomUUID();
  await repos.shops.create({
    id: sid, name: `${namePrefix} Shop`, slug: `${namePrefix}-${sid.slice(0, 8)}`, ownerUserId: owner.id,
    upiId: 'shop@okaxis', paymentProvider: 'googlepay', paymentCredentials: {},
    pricingConfig: {}, address: 'a', phone: 'p', timezone: 'Asia/Kolkata', isActive: true,
    subscriptionTier: 'free', subscriptionExpiresAt: null,
  } as never);
  await repos.users.update(owner.id, { shopId: sid } as never);
  const access = await auth.issueAccessToken({ id: owner.id, shopId: sid, role: 'owner' });
  return { sid, ownerToken: access.token };
}

async function seedJob(sid: string, status: string) {
  const container = getContainer();
  const orderId = crypto.randomUUID();
  await container.db.insert('order', {
    id: orderId, shopId: sid, customerToken: 'tok-' + orderId.slice(0, 8), status: 'paid',
    totalAmountPaise: 10000, currency: 'INR', createdAt: new Date(), updatedAt: new Date(),
  });
  const fid = crypto.randomUUID();
  await container.db.insert('printFile', {
    id: fid, orderId, originalFilename: 'evidence.pdf', storageKey: 'k', mimeType: 'application/pdf',
    sizeBytes: 10, copies: 1, colorMode: 'bw', paperSize: 'a4', pricePaise: 10000,
    status: 'printing', pageCountSource: 'placeholder',
    createdAt: new Date(), updatedAt: new Date(),
  });
  const jid = crypto.randomUUID();
  await container.db.insert('printJob', {
    id: jid, shopId: sid, fileId: fid, agentId: null, status,
    attempts: 1, lastError: null, queuedAt: new Date(), startedAt: new Date(),
    completedAt: null, createdAt: new Date(), updatedAt: new Date(),
  });
  return jid;
}

async function getJob(jid: string) {
  const container = getContainer();
  return container.db.findOne<{ status: string; attempts: number; lastError: string | null; completedAt: Date | null }>(
    'printJob',
    { id: jid },
  );
}

async function resolve(jid: string, token: string, outcome: 'completed' | 'failed', note?: string) {
  const res = await resolveJob(
    ownerReq('POST', `/api/v1/shops/me/jobs/${jid}/resolve`, token, { outcome, note }),
    { params: Promise.resolve({ jobId: jid }) },
  );
  return { status: res.status, body: await res.json() };
}

beforeEach(async () => {
  testIp = `10.7.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
  const a = await seedShop('resolve-a');
  const b = await seedShop('resolve-b');
  shopId = a.sid;
  ownerToken = a.ownerToken;
  otherShopToken = b.ownerToken;
});

describe('operator resolution — uncertain joins needs_review (Phase 10 fix)', () => {
  it('resolves an uncertain job as completed (the paper DID print)', async () => {
    const jid = await seedJob(shopId, 'uncertain');
    const r = await resolve(jid, ownerToken, 'completed');
    expect(r.status).toBe(200);
    const job = await getJob(jid);
    expect(job?.status).toBe('completed');
    expect(job?.completedAt).not.toBeNull();
  });

  it('resolves an uncertain job as failed with a note, incrementing attempts', async () => {
    const jid = await seedJob(shopId, 'uncertain');
    const r = await resolve(jid, ownerToken, 'failed', 'paper tray empty — nothing came out');
    expect(r.status).toBe(200);
    const job = await getJob(jid);
    expect(job?.status).toBe('failed');
    expect(job?.attempts).toBe(2);
    expect(job?.lastError).toBe('paper tray empty — nothing came out');
  });

  it('still resolves a needs_review job (no regression to the original path)', async () => {
    const jid = await seedJob(shopId, 'needs_review');
    const r = await resolve(jid, ownerToken, 'completed');
    expect(r.status).toBe(200);
    expect((await getJob(jid))?.status).toBe('completed');
  });

  it('records the TRUE prior status in the audit log metadata', async () => {
    const jid = await seedJob(shopId, 'uncertain');
    await resolve(jid, ownerToken, 'failed', 'check tray');
    const container = getContainer();
    const audit = await container.db.findOne<{ action: string; metadata: string }>('auditLog', {
      entityType: 'PrintJob',
      entityId: jid,
    });
    expect(audit?.action).toBe('job.resolved');
    const meta = JSON.parse(audit?.metadata ?? '{}');
    expect(meta.priorStatus).toBe('uncertain');
    expect(meta.outcome).toBe('failed');
  });

  const NON_RESOLVABLE = ['queued', 'dispatched', 'received', 'printing', 'spooled', 'printed', 'completed', 'failed', 'cancelled', 'assigned'];
  it.each(NON_RESOLVABLE)('rejects resolving a %s job with 409 (never auto-retry, never resurrect)', async (status) => {
    const jid = await seedJob(shopId, status);
    const r = await resolve(jid, ownerToken, 'completed');
    expect(r.status).toBe(409);
    expect(r.body.error?.code).toBe('JOB_NOT_IN_NEEDS_REVIEW');
    // The job is untouched — a rejected resolution must not mutate state.
    expect((await getJob(jid))?.status).toBe(status);
  });

  it('is terminal: a resolved job cannot be resolved again', async () => {
    const jid = await seedJob(shopId, 'needs_review');
    const first = await resolve(jid, ownerToken, 'completed');
    expect(first.status).toBe(200);
    const second = await resolve(jid, ownerToken, 'failed');
    expect(second.status).toBe(409);
    expect((await getJob(jid))?.status).toBe('completed');
  });

  it('is tenant-scoped: another shop owner gets 404, not 409', async () => {
    const jid = await seedJob(shopId, 'uncertain');
    const r = await resolve(jid, otherShopToken, 'completed');
    expect(r.status).toBe(404);
    // The other shop's token could not touch the job.
    expect((await getJob(jid))?.status).toBe('uncertain');
  });
});

describe('jobs list filter — full TaskStatus set (Phase 10 fix)', () => {
  it('accepts status=uncertain and returns only uncertain jobs', async () => {
    const uncertain = await seedJob(shopId, 'uncertain');
    await seedJob(shopId, 'queued');
    const res = await list('/api/v1/shops/me/jobs?status=uncertain', ownerToken);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.jobs).toHaveLength(1);
    expect(body.data.jobs[0].jobId).toBe(uncertain);
    expect(body.data.jobs[0].status).toBe('uncertain');
  });

  it('accepts every TaskStatus filter value', async () => {
    const states = ['queued', 'dispatched', 'received', 'printing', 'spooled', 'printed', 'completed', 'uncertain', 'failed', 'cancelled', 'needs_review', 'assigned'];
    for (const s of states) {
      const res = await list(`/api/v1/shops/me/jobs?status=${s}`, ownerToken);
      expect(res.status, `status=${s} should be accepted`).toBe(200);
    }
  });

  it('still rejects unknown status filters with 400', async () => {
    const res = await list('/api/v1/shops/me/jobs?status=bogus', ownerToken);
    expect(res.status).toBe(400);
  });

  it('returns status verbatim for every state (the UI renders the label)', async () => {
    await seedJob(shopId, 'dispatched');
    await seedJob(shopId, 'spooled');
    const res = await list('/api/v1/shops/me/jobs', ownerToken);
    expect(res.status).toBe(200);
    const body = await res.json();
    const statuses = body.data.jobs.map((j: { status: string }) => j.status);
    expect(statuses).toContain('dispatched');
    expect(statuses).toContain('spooled');
  });
});
