import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { claimTask, releaseClaim, countInFlightClaims } from '@/lib/queue/claim-service';
import { applyDispatcherGate } from '@/lib/dispatch/dispatcher-gate';
import {
  MAX_DELIVERY_ATTEMPTS,
  MAX_IN_FLIGHT_PER_DEVICE,
} from '@/lib/queue/delivery-ladder';

/**
 * Unified-device-control ADR-11 — claim-path integration of the delivery
 * backoff ladder and the per-device in-flight cap.
 *
 * Proves:
 *  - claimTask rejects a job inside its backoff window
 *  - claimTask counts the delivery (attempts+1) and clears nextClaimAt
 *  - releaseClaim paces re-claim with the ladder (nextClaimAt in the future)
 *  - releaseClaim parks the job TERMINAL 'failed' with a reason at cap —
 *    never requeues it (CUPS discipline)
 *  - the in-flight cap blocks a 6th claim for a device at 5 active claims
 *  - the dispatcher gate hides backoff jobs from the pending offer
 *  - UNCERTAINTY INVARIANT: uncertain jobs are never ladder-parked or
 *    auto-retried (release refuses non-active states — existing guard)
 */
function jobRow(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    shopId: 'shop-adr11',
    fileId: 'file-' + id,
    status: 'queued',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    attempts: 0,
    nextClaimAt: null,
    isHeld: false,
    updatedAt: new Date(),
    ...overrides,
  };
}

async function getJob(id: string): Promise<Record<string, unknown>> {
  const t = await getContainer().db.findOne('PrintJob', { id });
  if (!t) throw new Error(`job ${id} not found`);
  return t as Record<string, unknown>;
}

describe('ADR-11 — delivery ladder on the claim path', () => {
  it('claimTask rejects a job inside its backoff window', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', jobRow(id, {
      status: 'queued',
      nextClaimAt: new Date(Date.now() + 60_000), // 1 min from now
    }));

    await expect(claimTask(id, 'agent-adr11')).rejects.toThrow(/backoff/i);
    // Job untouched — still queued, still paced.
    const job = await getJob(id);
    expect(job.status).toBe('queued');
    expect(job.nextClaimAt).not.toBeNull();
  });

  it('claimTask allows a job whose backoff has elapsed', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', jobRow(id, {
      nextClaimAt: new Date(Date.now() - 1_000), // 1s ago — elapsed
    }));

    const res = await claimTask(id, 'agent-adr11');
    expect(res.taskId).toBe(id);
    const job = await getJob(id);
    expect(job.status).toBe('dispatched');
    expect(job.nextClaimAt).toBeNull();
    expect(job.attempts).toBe(1); // delivery counted
  });

  it('releaseClaim paces the re-claim with the ladder', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', jobRow(id, { attempts: 1 }));
    await claimTask(id, 'agent-adr11'); // attempts → 2 (second delivery)
    await releaseClaim(id, 'agent-adr11');

    const job = await getJob(id);
    expect(job.status).toBe('queued');
    expect(job.attempts).toBe(2);
    const next = job.nextClaimAt as Date | null;
    expect(next).not.toBeNull();
    expect(next!.getTime()).toBeGreaterThan(Date.now() + 60_000); // ≥ 2m rung
  });

  it('releaseClaim parks the job TERMINAL failed at ladder cap — never requeues', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', jobRow(id, {
      status: 'dispatched',
      claimedByAgentId: 'agent-adr11',
      claimLeaseExpiresAt: new Date(Date.now() + 30_000),
      attempts: MAX_DELIVERY_ATTEMPTS, // final delivery used up
      version: 2,
    }));

    await releaseClaim(id, 'agent-adr11');

    const job = await getJob(id);
    expect(job.status).toBe('failed'); // terminal-with-reason
    expect(String(job.lastError)).toContain('exhausted');
    expect(job.nextClaimAt).toBeNull();
    expect(job.claimedByAgentId).toBeNull();
  });

  it('claimTask refuses a device at the in-flight cap', async () => {
    const db = getContainer().db;
    const agentId = 'agent-capped-' + crypto.randomUUID().slice(0, 8);
    for (let i = 0; i < MAX_IN_FLIGHT_PER_DEVICE; i++) {
      await db.insert('PrintJob', jobRow(crypto.randomUUID(), {
        status: 'dispatched',
        claimedByAgentId: agentId,
        claimLeaseExpiresAt: new Date(Date.now() + 30_000),
      }));
    }
    expect(await countInFlightClaims(agentId)).toBe(MAX_IN_FLIGHT_PER_DEVICE);

    const freshId = crypto.randomUUID();
    await db.insert('PrintJob', jobRow(freshId));
    await expect(claimTask(freshId, agentId)).rejects.toThrow(/in-flight cap/i);
    // The fresh job was NOT claimed.
    expect((await getJob(freshId)).status).toBe('queued');
  });

  it('countInFlightClaims counts BOTH claim column sets (mobile + PC)', async () => {
    const db = getContainer().db;
    const agentId = 'agent-dual-' + crypto.randomUUID().slice(0, 8);
    await db.insert('PrintJob', jobRow(crypto.randomUUID(), {
      status: 'dispatched',
      claimedByAgentId: agentId, // mobile claim
    }));
    await db.insert('PrintJob', jobRow(crypto.randomUUID(), {
      status: 'printing',
      agentId, // PC status-claim
    }));
    expect(await countInFlightClaims(agentId)).toBe(2);
  });

  it('dispatcher gate hides a queued job that is inside its backoff window', () => {
    const inBackoff = { ...jobRow('j-backoff'), nextClaimAt: new Date(Date.now() + 120_000) };
    const claimable = { ...jobRow('j-ok'), nextClaimAt: null };
    const gate = applyDispatcherGate([inBackoff, claimable] as never, null);
    expect(gate.map((t) => (t as Record<string, unknown>).id)).toEqual(['j-ok']);
  });

  it('UNCERTAINTY INVARIANT — release of an uncertain job is still refused (ladder never touches it)', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', jobRow(id, {
      status: 'uncertain',
      claimedByAgentId: 'agent-adr11',
      attempts: MAX_DELIVERY_ATTEMPTS, // even at the cap
    }));

    await expect(releaseClaim(id, 'agent-adr11')).rejects.toThrow(/uncertain/);
    const job = await getJob(id);
    expect(job.status).toBe('uncertain'); // untouched — operator resolution only
  });
});
