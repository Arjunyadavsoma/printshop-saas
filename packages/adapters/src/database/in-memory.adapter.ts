import type { DatabaseAdapter, Document, Filter, TxLike } from '@platform/core/interfaces';
import { markInMemoryTx } from './tx-marker';

/** In-memory DatabaseAdapter for tests and single-process dev. */
export class InMemoryDatabaseAdapter implements DatabaseAdapter {
  readonly provider = 'memory';
  /**
   * Canonical table storage. Keys are LOWERCASED: call sites historically
   * mix 'PrintJob' (queue/claim layer) with 'printJob' (durable queue,
   * repositories) — without canonicalization those are two SPLIT-BRAIN
   * tables in memory mode while the Prisma provider (whose delegates are
   * camelCase) resolved them to one model. Lowercasing here makes both
   * providers agree on a single table for every casing variant.
   */
  private tables = new Map<string, Map<string, Document>>();

  private table(name: string): Map<string, Document> {
    const key = name.toLowerCase();
    let t = this.tables.get(key);
    if (!t) {
      t = new Map();
      this.tables.set(key, t);
    }
    return t;
  }

  private matches(row: Document, filter: Filter): boolean {
    return Object.entries(filter).every(([k, v]) => {
      // Prisma-style top-level `OR` operator: an array of sub-filters,
      // any one of which must match. Used by the public shops search
      // (ShopRepository.searchActive). The key is the literal string 'OR'.
      if (k === 'OR' && Array.isArray(v)) {
        return (v as Filter[]).some((sub) => this.matches(row, sub));
      }
      // Prisma-style top-level `AND` operator: every sub-filter must match.
      if (k === 'AND' && Array.isArray(v)) {
        return (v as Filter[]).every((sub) => this.matches(row, sub));
      }
      // Prisma-style top-level `NOT` operator: none of the sub-filters match.
      if (k === 'NOT' && Array.isArray(v)) {
        return !(v as Filter[]).some((sub) => this.matches(row, sub));
      }
      // Support Prisma-style operators: { in: [...] }, { not: x }, { lt/gt/lte/gte: n }
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        const op = v as Record<string, unknown>;
        if ('in' in op && Array.isArray(op.in)) {
          return op.in.includes(row[k]);
        }
        if ('not' in op) {
          return row[k] !== op.not;
        }
        if ('lt' in op || 'lte' in op || 'gt' in op || 'gte' in op) {
          // Date-like values must compare CHRONOLOGICALLY, not
          // lexicographically — String(Date) produces "Sun Nov 30 2026…",
          // which sorts by weekday name, not time. Numbers keep numeric
          // comparison; everything else keeps the historical string
          // comparison. ISO-8601 strings compare identically both ways, so
          // only previously-garbage mixed comparisons change.
          const asTime = (x: unknown): number | null => {
            if (x instanceof Date) return x.getTime();
            if (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}[T ]/.test(x)) {
              const t = Date.parse(x);
              return Number.isNaN(t) ? null : t;
            }
            return null;
          };
          const rv = row[k];
          if ('lt' in op) {
            const a = asTime(rv); const b = asTime(op.lt);
            if (a !== null && b !== null) return a < b;
            return typeof rv === 'number' && typeof op.lt === 'number' ? rv < op.lt : String(rv) < String(op.lt);
          }
          if ('lte' in op) {
            const a = asTime(rv); const b = asTime(op.lte);
            if (a !== null && b !== null) return a <= b;
            return typeof rv === 'number' && typeof op.lte === 'number' ? rv <= op.lte : String(rv) <= String(op.lte);
          }
          if ('gt' in op) {
            const a = asTime(rv); const b = asTime(op.gt);
            if (a !== null && b !== null) return a > b;
            return typeof rv === 'number' && typeof op.gt === 'number' ? rv > op.gt : String(rv) > String(op.gt);
          }
          // gte
          const a = asTime(rv); const b = asTime(op.gte);
          if (a !== null && b !== null) return a >= b;
          return typeof rv === 'number' && typeof op.gte === 'number' ? rv >= op.gte : String(rv) >= String(op.gte);
        }
        // Prisma-style substring match. `mode: 'insensitive'` makes it
        // case-insensitive (Postgres `ILIKE`); without `mode` it's a
        // case-sensitive substring test.
        if ('contains' in op) {
          const rv = row[k];
          if (rv === undefined || rv === null) return false;
          const needle = String(op.contains);
          const haystack = String(rv);
          const insensitive = op.mode === 'insensitive';
          return insensitive
            ? haystack.toLowerCase().includes(needle.toLowerCase())
            : haystack.includes(needle);
        }
        // Prisma-style prefix match (Phase D — admin audit action-prefix
        // filtering). Same mode semantics as `contains`. Kept in parity with
        // Prisma's `startsWith` operator so repositories can use one filter
        // shape on BOTH providers (the audit route filters by action prefix,
        // e.g. 'admin.' or 'auth.').
        if ('startsWith' in op) {
          const rv = row[k];
          if (rv === undefined || rv === null) return false;
          const needle = String(op.startsWith);
          const haystack = String(rv);
          const insensitive = op.mode === 'insensitive';
          return insensitive
            ? haystack.toLowerCase().startsWith(needle.toLowerCase())
            : haystack.startsWith(needle);
        }
        // Unknown operator object — treat as no-match (defensive).
        return false;
      }
      return row[k] === v;
    });
  }

  async findOne<T = Document>(table: string, filter: Filter): Promise<T | null> {
    const rows = Array.from(this.table(table).values());
    return (rows.find((r) => this.matches(r, filter)) as T | undefined) ?? null;
  }

  async findMany<T = Document>(
    table: string,
    filter: Filter,
    opts?: { limit?: number; offset?: number; order?: [string, 'asc' | 'desc'] },
  ): Promise<T[]> {
    let rows = Array.from(this.table(table).values()).filter((r) => this.matches(r, filter));
    if (opts?.order) {
      const [col, dir] = opts.order;
      rows.sort((a, b) => {
        const av = (a[col] as number | string | undefined) ?? 0;
        const bv = (b[col] as number | string | undefined) ?? 0;
        return dir === 'asc' ? (av > bv ? 1 : -1) : av < bv ? 1 : -1;
      });
    }
    const offset = opts?.offset ?? 0;
    const limit = opts?.limit ?? 100;
    return rows.slice(offset, offset + limit) as T[];
  }

  async insert<T = Document>(table: string, doc: Document): Promise<T> {
    const t = this.table(table);
    const id = (doc.id as string) ?? crypto.randomUUID();
    const stored = { ...doc, id };
    t.set(id, stored);
    return stored as T;
  }

  async update<T = Document>(table: string, filter: Filter, patch: Document): Promise<T[]> {
    const t = this.table(table);
    const updated: T[] = [];
    for (const [id, row] of t) {
      if (this.matches(row, filter)) {
        // Prisma-style atomic patch operators. `{ increment: n }` is how the
        // promotions repository issues guarded counter bumps
        // (UPDATE … WHERE under-cap SET count = count + 1) so the SAME
        // repository code is correct on every provider: on Prisma the
        // increment is a single atomic UPDATE, and the filter guard makes it
        // a conditional update. Spreading an operator object literally
        // (the pre-Phase-F behavior) would corrupt the column to
        // `{ increment: 1 }` here while working on Prisma — a
        // provider-dependent bug. Decrement/multiply/add follow the same
        // Prisma semantics (floor at the DB has no equivalent here; a
        // decrement guard belongs in the filter, e.g. `{ gt: 0 }`).
        const next: Document = { ...row };
        for (const [k, v] of Object.entries(patch)) {
          if (
            v !== null &&
            typeof v === 'object' &&
            !Array.isArray(v) &&
            typeof (v as Record<string, unknown>).increment === 'number'
          ) {
            const op = v as { increment: number };
            next[k] = (typeof row[k] === 'number' ? (row[k] as number) : 0) + op.increment;
          } else {
            next[k] = v;
          }
        }
        const stored = { ...next, id, updatedAt: new Date() };
        t.set(id, stored);
        updated.push(stored as T);
      }
    }
    return updated;
  }

  async delete(table: string, filter: Filter): Promise<number> {
    const t = this.table(table);
    let n = 0;
    for (const [id, row] of Array.from(t)) {
      if (this.matches(row, filter)) {
        t.delete(id);
        n++;
      }
    }
    return n;
  }

  async count(table: string, filter: Filter): Promise<number> {
    return Array.from(this.table(table).values()).filter((r) => this.matches(r, filter)).length;
  }

  async transaction<T>(work: (tx: TxLike) => Promise<T>): Promise<T> {
    // Snapshot for rollback. Cheap and correct for an in-memory store.
    const snapshot = new Map<string, Map<string, Document>>();
    for (const [name, rows] of this.tables) {
      snapshot.set(name, new Map(rows));
    }
    const tx: TxLike = {
      rollback: async () => {
        this.tables = snapshot;
      },
    };
    // Ambient transaction marker (device-sync Phase 6): the sync outbox
    // (src/lib/sync/outbox.ts in the app layer) checks whether a
    // transaction is already active so an append inside `transaction()`
    // JOINS this unit of work instead of opening a nested one. The marker
    // is imported lazily via a module-level hook to keep this package
    // dependency-free (it must not import from src/).
    try {
      return await markInMemoryTx(() => work(tx));
    } catch (err) {
      this.tables = snapshot;
      throw err;
    }
  }

  async ping(): Promise<boolean> {
    return true;
  }
}
