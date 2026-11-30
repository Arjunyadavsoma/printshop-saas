import { describe, it, expect } from 'vitest';
import { PrismaDatabaseAdapter } from '@/lib/adapters/prisma-database.adapter';
import { InMemoryDatabaseAdapter } from '@platform/adapters';

/**
 * P0 regression — table-name casing across providers.
 *
 * The queue/claim layer historically passes PascalCase model names
 * (`db.findMany('PrintJob', …)`), while PrismaClient exposes delegates in
 * camelCase (`prisma.printJob`). Before the canonicalization this meant:
 *
 * - Prisma provider (PRODUCTION): every queue/claim/walk-in call threw
 *   `PrismaDatabaseAdapter: unknown model "PrintJob"` → HTTP 500. The
 *   entire PC-companion dispatch path (getQueue → claim → status) was
 *   broken in production while working on the dev memory provider.
 * - Memory provider (dev/tests): 'PrintJob' and 'printJob' were two
 *   SPLIT-BRAIN tables — data seeded under one casing was invisible to
 *   the other.
 *
 * Both adapters now canonicalize: Prisma resolves exact → camelCase →
 * PascalCase; memory lowercases table keys. These tests pin that contract.
 */

/** Minimal fake PrismaClient whose delegates record which model served a call. */
function fakePrismaWith(models: string[]) {
  const calls: Array<{ model: string; op: string }> = [];
  const client: Record<string, unknown> = {};
  for (const m of models) {
    client[m] = {
      findFirst: async (args: unknown) => {
        calls.push({ model: m, op: 'findFirst' });
        return (args as { where: Record<string, unknown> }).where ?? null;
      },
      findMany: async () => {
        calls.push({ model: m, op: 'findMany' });
        return [];
      },
      create: async (args: { data: unknown }) => {
        calls.push({ model: m, op: 'create' });
        return args.data;
      },
      updateMany: async () => {
        calls.push({ model: m, op: 'updateMany' });
        return { count: 0 };
      },
      deleteMany: async () => {
        calls.push({ model: m, op: 'deleteMany' });
        return { count: 0 };
      },
      count: async () => {
        calls.push({ model: m, op: 'count' });
        return 0;
      },
    };
  }
  return { client, calls };
}

describe('PrismaDatabaseAdapter table-name canonicalization', () => {
  it('resolves the PascalCase model name to the camelCase Prisma delegate (PrintJob → printJob)', async () => {
    const { client, calls } = fakePrismaWith(['printJob']);
    const adapter = new PrismaDatabaseAdapter(client as never);

    await adapter.findMany('PrintJob', { shopId: 's1' });

    expect(calls).toEqual([{ model: 'printJob', op: 'findMany' }]);
  });

  it('resolves PascalCase PrintAgent and Printer (claim-service call sites)', async () => {
    const { client, calls } = fakePrismaWith(['printAgent', 'printer']);
    const adapter = new PrismaDatabaseAdapter(client as never);

    await adapter.findOne('PrintAgent', { id: 'a1' });
    await adapter.count('Printer', {});

    expect(calls.map((c) => c.model)).toEqual(['printAgent', 'printer']);
  });

  it('resolves PascalCase Order and PrintFile (walk-in route call sites)', async () => {
    const { client, calls } = fakePrismaWith(['order', 'printFile']);
    const adapter = new PrismaDatabaseAdapter(client as never);

    await adapter.insert('Order', { id: 'o1' } as never);
    await adapter.findOne('PrintFile', { id: 'f1' });

    expect(calls.map((c) => c.model)).toEqual(['order', 'printFile']);
  });

  it('still prefers the exact property when it exists', async () => {
    const { client, calls } = fakePrismaWith(['order']);
    const adapter = new PrismaDatabaseAdapter(client as never);

    await adapter.findMany('order', {});

    expect(calls).toEqual([{ model: 'order', op: 'findMany' }]);
  });

  it('still throws for a genuinely unknown model', async () => {
    const { client } = fakePrismaWith(['order']);
    const adapter = new PrismaDatabaseAdapter(client as never);

    await expect(adapter.findMany('NoSuchModel', {})).rejects.toThrow(
      'unknown model "NoSuchModel"',
    );
  });
});

describe('InMemoryDatabaseAdapter table-name canonicalization', () => {
  it('treats PrintJob and printJob as ONE table (no split-brain storage)', async () => {
    const db = new InMemoryDatabaseAdapter();

    await db.insert('PrintJob', { id: 'j1', shopId: 's1', status: 'queued' } as never);
    // The camelCase variant (durable-queue / repository call sites) must see it…
    const viaCamel = await db.findMany<{ id: string }>('printJob', { shopId: 's1' });
    expect(viaCamel.map((r) => r.id)).toEqual(['j1']);
    // …and a case-insensitive lookup too.
    const viaLower = await db.findMany<{ id: string }>('printjob', {});
    expect(viaLower).toHaveLength(1);
  });

  it('round-trips updates across casing variants', async () => {
    const db = new InMemoryDatabaseAdapter();
    await db.insert('PrintJob', { id: 'j1', status: 'queued' } as never);

    // claim-service updates via the PascalCase name…
    await db.update('PrintJob', { id: 'j1' }, { status: 'dispatched' });
    // …durable-queue reads via the camelCase name.
    const rows = await db.findMany<{ status: string }>('printJob', { id: 'j1' });
    expect(rows[0]?.status).toBe('dispatched');
  });

  it('applies the same canonicalization to Order vs order', async () => {
    const db = new InMemoryDatabaseAdapter();
    await db.insert('Order', { id: 'o1' } as never);
    const rows = await db.findMany<{ id: string }>('order', { id: 'o1' });
    expect(rows).toHaveLength(1);
  });
});
