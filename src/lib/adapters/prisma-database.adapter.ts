import type { DatabaseAdapter, Document, Filter, TxLike } from '@platform/core/interfaces';
import type { PrismaClient } from '@prisma/client';
import { runInTx, currentTx, type TxClient } from '@/lib/db/tx-scope';

/**
 * Prisma-backed {@link DatabaseAdapter} concrete.
 *
 * Dispatches by table name to the matching Prisma model property at runtime,
 * so the repository layer stays table-generic and ORM-swappable: pointing
 * this same client at Postgres (or swapping for a Drizzle-backed concrete)
 * is a config change, not a business-logic change.
 *
 * Booleans, Dates and Json are marshalled by Prisma itself — the repo layer
 * never hand-encodes them.
 *
 * ── Real transactions (device-sync Phase 6) ──
 * `transaction()` previously ran the work against the ROOT client with a
 * rollback that merely threw — no atomicity. It now opens a genuine Prisma
 * interactive transaction and makes the tx client AMBIENT via
 * AsyncLocalStorage (`tx-scope.ts`): every adapter call made inside the
 * work callback (including calls from repositories and the sync outbox)
 * transparently joins the transaction. Rollback semantics are preserved
 * and strengthened: throwing inside the work callback (including the
 * `TxLike.rollback()` sentinel) now genuinely rolls back every write.
 * Nested `transaction()` calls JOIN the outer transaction instead of
 * opening a conflicting inner one.
 */

// Minimal structural view of a Prisma delegate (the part we use). Typed as
// `unknown` at the boundary so we don't couple to Prisma's generated types.
type PrismaDelegate = {
  findFirst: (args: { where: Record<string, unknown> }) => Promise<Document | null>;
  findMany: (args: {
    where: Record<string, unknown>;
    take?: number;
    skip?: number;
    orderBy?: Record<string, 'asc' | 'desc'>;
  }) => Promise<Document[]>;
  create: (args: { data: Document }) => Promise<Document>;
  updateMany: (args: { where: Record<string, unknown>; data: Document }) => Promise<{ count: number }>;
  deleteMany: (args: { where: Record<string, unknown> }) => Promise<{ count: number }>;
  count: (args: { where: Record<string, unknown> }) => Promise<number>;
};

const ROLLBACK_SENTINEL = '__ROLLBACK__';

/**
 * Connection-error retry (production resilience, 2026-12-07).
 *
 * Supabase free-tier Postgres PAUSES after ~1 week of inactivity. The first
 * query after a pause is what wakes the database — and that query itself
 * fails with P1001/P1002 ("Can't reach database server") while the wake-up
 * is still in progress. Every DB-backed route then returns the generic
 * "Internal server error" envelope, which is exactly what the shopkeeper
 * saw on the Reports page (screenshot 2026-12-07 175739).
 *
 * This wrapper retries a failed operation ONCE after a short delay when the
 * error looks like a connectivity failure (Prisma P1001 database offline,
 * P1002 connection refused/busy, P1017 server closed the connection). By
 * the retry, the wake-up has usually completed and the query succeeds —
 * the shopkeeper sees their data instead of a 500.
 *
 * Non-connection errors (P2002 unique constraint, P2025 record not found,
 * validation errors) are rethrown immediately — only transient
 * infrastructure failures are retried.
 */
const RETRYABLE_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1017']);
const CONNECTION_RETRY_DELAY_MS = 1200;

function isConnectionError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const code = (cause as { code?: string }).code;
  if (typeof code === 'string' && RETRYABLE_PRISMA_CODES.has(code)) return true;
  // Raw driver text fallback — covers error shapes without a .code.
  const msg = (cause as { message?: string }).message ?? '';
  return /can't reach database server|connection (refused|terminated|closed)|server has gone away/i.test(msg);
}

async function withConnectionRetry<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (cause) {
    if (!isConnectionError(cause)) throw cause;
    // One retry after the wake-up delay. If it fails again the error
    // propagates normally (the envelope path handles it) — never loop.
    await new Promise((r) => setTimeout(r, CONNECTION_RETRY_DELAY_MS));
    return op();
  }
}

export class PrismaDatabaseAdapter implements DatabaseAdapter {
  readonly provider = 'prisma';
  /**
   * SQLite (the local-dev workflow's generated client) rejects Prisma's
   * `mode` argument on string filters ("Unknown argument `mode`"). SQLite's
   * LIKE is already ASCII-case-insensitive, so stripping `mode:
   * 'insensitive'` preserves the filter's intent on the local provider;
   * production PostgreSQL keeps the argument — its LIKE is case-SENSITIVE,
   * and the explicit mode is what makes `contains` case-insensitive there.
   */
  private readonly isSqlite: boolean;
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
    this.isSqlite =
      (prisma as unknown as { _engineConfig?: { activeProvider?: string } })._engineConfig
        ?.activeProvider === 'sqlite';
  }

  /**
   * Remove `mode: 'insensitive'` from string filters when running on the
   * SQLite local-dev client. Walks nested AND/OR/NOT groups — the same
   * shape the repository layer builds for search filters.
   *
   * FIX (revamp): `Object.entries(new Date())` is `[]`, so the previous
   * walk rewrote every `Date` value (e.g. `{ lte: now }` in the
   * promotion-campaign window filter) into `{}` — an invalid Prisma
   * filter that 500-ed the whole offers endpoint on SQLite. Date
   * instances (and other non-plain built-ins) are now passed through
   * untouched; only plain objects/arrays are rebuilt.
   */
  private sanitizeFilter(filter: Filter): Filter {
    if (!this.isSqlite || !filter || typeof filter !== 'object') return filter;
    const walk = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(walk);
      // Non-plain objects (Date, Prisma.Sql, …) must survive verbatim —
      // rebuilding them from Object.entries() destroys their value.
      if (!node || typeof node !== 'object' || node instanceof Date) return node;
      const proto = Object.getPrototypeOf(node);
      if (proto !== Object.prototype && proto !== null) return node;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (k === 'mode') continue; // SQLite LIKE is case-insensitive already
        out[k] = walk(v);
      }
      return out;
    };
    return walk(filter) as Filter;
  }

  /**
   * The client model delegates resolve against: the ambient transaction
   * client when inside `transaction()`, otherwise the root client.
   */
  private get client(): PrismaClient {
    return (currentTx() as PrismaClient | undefined) ?? this.prisma;
  }

  /**
   * Map a logical table name to the Prisma model property.
   *
   * PrismaClient exposes model delegates in camelCase (`model PrintJob` →
   * `prisma.printJob`), while parts of the queue/claim layer historically
   * pass the PascalCase model name (`db.findMany('PrintJob', …)`). Before
   * the canonicalization below those call sites threw
   * `unknown model "PrintJob"` on the Prisma provider — i.e. the entire
   * PC-companion queue path (getQueue, claim, dispatch) 500-ed in
   * production while working on the in-memory dev provider, which accepted
   * any name. Resolution order: exact property → camelCase → PascalCase.
   */
  private delegate(table: string): PrismaDelegate {
    const props = this.client as unknown as Record<string, PrismaDelegate | undefined>;
    const camel = table.charAt(0).toLowerCase() + table.slice(1);
    const pascal = table.charAt(0).toUpperCase() + table.slice(1);
    const d = props[table] ?? props[camel] ?? props[pascal];
    if (!d) {
      throw new Error(`PrismaDatabaseAdapter: unknown model "${table}"`);
    }
    return d;
  }

  async findOne<T = Document>(table: string, filter: Filter): Promise<T | null> {
    return withConnectionRetry(() =>
      this.delegate(table).findFirst({ where: this.sanitizeFilter(filter) }),
    ).then((row) => (row ?? null) as T | null);
  }

  async findMany<T = Document>(
    table: string,
    filter: Filter,
    opts?: { limit?: number; offset?: number; order?: [string, 'asc' | 'desc'] },
  ): Promise<T[]> {
    return withConnectionRetry(() =>
      this.delegate(table).findMany({
        where: this.sanitizeFilter(filter),
        take: opts?.limit ?? 100,
        skip: opts?.offset ?? 0,
        orderBy: opts?.order ? { [opts.order[0]]: opts.order[1] } : undefined,
      }),
    ).then((rows) => rows as T[]);
  }

  async insert<T = Document>(table: string, doc: Document): Promise<T> {
    return (await this.delegate(table).create({ data: doc })) as T;
  }

  async update<T = Document>(table: string, filter: Filter, patch: Document): Promise<T[]> {
    const delegate = this.delegate(table);
    const where = this.sanitizeFilter(filter);
    const result = await delegate.updateMany({ where, data: patch });
    if (result.count === 0) return [];
    // Re-query by id (NOT the full filter, which may no longer match after
    // the patch changed a filter field — e.g., filter={id, status:'queued'}
    // and the patch sets status='printing'; re-querying by the full filter
    // would return nothing and callers would misread "0 rows" as a lost
    // race). Falls back to the full filter for non-id filters.
    const idFilter = where.id ? { id: where.id } : where;
    return (await delegate.findMany({ where: idFilter })) as T[];
  }

  async delete(table: string, filter: Filter): Promise<number> {
    return (await this.delegate(table).deleteMany({ where: this.sanitizeFilter(filter) })).count;
  }

  async count(table: string, filter: Filter): Promise<number> {
    return withConnectionRetry(() =>
      this.delegate(table).count({ where: this.sanitizeFilter(filter) }),
    );
  }

  async transaction<T>(work: (tx: TxLike) => Promise<T>): Promise<T> {
    const txLike: TxLike = {
      rollback: async () => {
        // Throwing the sentinel makes Prisma roll the interactive
        // transaction back; the error propagates to the caller exactly as
        // the previous (non-atomic) implementation did, so existing
        // catch-and-report behavior is unchanged.
        throw new Error(ROLLBACK_SENTINEL);
      },
    };

    const outer = currentTx() as PrismaClient | undefined;
    if (outer) {
      // Already inside a transaction: JOIN it. A nested unit of work is
      // part of the same atomic commit — writes from both levels commit
      // together, and a rollback at either level rolls back both. (Prisma
      // tx clients do not support opening a second interactive transaction
      // on themselves; joining is the only correct semantics.)
      return work(txLike);
    }

    // timeout: generous bound for a unit of work that may touch several
    // tables over a pooled connection; maxWait: how long to wait for a
    // connection from the pool before failing.
    return this.prisma.$transaction(
      (tx) => runInTx(tx as unknown as TxClient, () => work(txLike)),
      { timeout: 15_000, maxWait: 5_000 },
    );
  }

  async ping(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
