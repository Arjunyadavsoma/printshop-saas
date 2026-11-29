import { describe, expect, it, beforeEach, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { checkLeaseExpiry } from '@/lib/queue/claim-service';

async function getTask(id: string): Promise<Record<string, unknown>> {
  const t = await getContainer().db.findOne('PrintJob', { id });
  if (!t) throw new Error(`task ${id} not found`);
  return t as Record<string, unknown>;
}

/**
 * Integration program Phase 3 — periodic reconciliation of EXPIRED LEASES.
 *
 * `checkLeaseExpiry()` existed but was dead code (no caller): a mobile agent
 * that crashed mid-claim left its task in 'dispatched' with a dead lease, and
 * the dispatcher gate — which excludes any task with claimedByAgentId set —
 * starved it of every executor forever. The sweep (now wired into the cleanup
 * cron + container startup) flips such tasks to 'uncertain': visible to the
 * operator, NEVER auto-retried (physical outcome may have happened).
 */

// Plain object literals (assignable to the adapter's Document); an interface
// would need an explicit index signature.
function row(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    shopId: 'shop-1',
    status: 'queued',
    claimedByAgentId: null,
    claimLeaseExpiresAt: null,
    version: 1,
    isHeld: false,
    updatedAt: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  // The in-memory adapter is process-global; every test uses fresh unique
  // ids, so no row teardown is needed.
});

describe('checkLeaseExpiry — expired mobile-claim lease reconciliation', () => {
  it('flips a dispatched task with an expired lease to uncertain (never auto-retry)', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', row(id, {
      status: 'dispatched',
      claimedByAgentId: 'agent-mobile-1',
      claimLeaseExpiresAt: new Date(Date.now() - 5 * 60 * 1000), // expired 5 min ago
    }));

    const swept = await checkLeaseExpiry();
    expect(swept).toBe(1);

    const after = await getTask(id);
    expect(after.status).toBe('uncertain');
    expect(after.lastError).toBe('Lease expired without print confirmation');
    expect(after.claimedByAgentId).toBe('agent-mobile-1'); // preserved for the audit trail
  });

  it('flips a printing task with an expired lease to uncertain', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', row(id, {
      status: 'printing',
      claimedByAgentId: 'agent-mobile-2',
      claimLeaseExpiresAt: new Date(Date.now() - 1000),
    }));

    expect(await checkLeaseExpiry()).toBe(1);
    const after = await getTask(id);
    expect(after.status).toBe('uncertain');
  });

  it('does NOT touch tasks with a live lease', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', row(id, {
      status: 'dispatched',
      claimedByAgentId: 'agent-mobile-3',
      claimLeaseExpiresAt: new Date(Date.now() + 60 * 1000), // renewed, live
    }));

    expect(await checkLeaseExpiry()).toBe(0);
    const after = await getTask(id);
    expect(after.status).toBe('dispatched');
  });

  it('ignores completed / queued / null-lease rows', async () => {
    const db = getContainer().db;
    const completed = crypto.randomUUID();
    const queued = crypto.randomUUID();
    const noLease = crypto.randomUUID();
    await db.insert('PrintJob', row(completed, {
      status: 'completed',
      claimedByAgentId: 'agent-x',
      claimLeaseExpiresAt: new Date(Date.now() - 60 * 60 * 1000),
    }));
    await db.insert('PrintJob', row(queued, { status: 'queued' }));
    await db.insert('PrintJob', row(noLease, { status: 'printing', claimedByAgentId: 'agent-y' }));

    expect(await checkLeaseExpiry()).toBe(0);
    expect((await getTask(completed)).status).toBe('completed');
    expect((await getTask(noLease)).status).toBe('printing');
  });

  it('is idempotent — a second sweep finds nothing (uncertain is not in the filter)', async () => {
    const db = getContainer().db;
    const id = crypto.randomUUID();
    await db.insert('PrintJob', row(id, {
      status: 'dispatched',
      claimedByAgentId: 'agent-mobile-4',
      claimLeaseExpiresAt: new Date(Date.now() - 1000),
    }));

    expect(await checkLeaseExpiry()).toBe(1);
    expect(await checkLeaseExpiry()).toBe(0);
    expect((await getTask(id)).status).toBe('uncertain');
  });
});
