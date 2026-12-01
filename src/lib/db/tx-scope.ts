import { AsyncLocalStorage } from 'node:async_hooks';
import { setMemoryTxWrap } from '@platform/adapters';

/**
 * Transaction scope — the AsyncLocalStorage that makes a database
 * transaction AMBIENT to everything running inside it.
 *
 * Why this exists (device-sync Phase 6, transactional outbox): the
 * outbox invariant is "business state + associated event row commit
 * atomically, or neither does". That requires the event append to run
 * on the SAME transaction client as the business mutation — but the
 * mutation flows through repositories → DatabaseAdapter while the
 * outbox is a separate module. Rather than threading a tx handle
 * through every signature (a breaking change to every repo), the active
 * transaction client is stored in an AsyncLocalStorage: any adapter
 * call (or outbox call) made inside `db.transaction(work)` transparently
 * joins the transaction, and `currentTx()` lets the outbox decide
 * whether to join an existing transaction or open its own.
 *
 * Scope semantics:
 *  - The store is set ONLY by an adapter's `transaction()` (Prisma: the
 *    interactive `$transaction` client; in-memory: a marker) for the
 *    dynamic extent of the work callback.
 *  - Reads outside a transaction return `undefined`.
 *  - Nested `transaction()` calls JOIN the outer transaction (a nested
 *    unit of work is part of the same atomic commit — rollback of either
 *    rolls back both).
 */

/**
 * Structural view of a transaction-capable client: it exposes the model
 * delegates (the same surface `PrismaDatabaseAdapter.delegate` resolves)
 * and can open nested interactive transactions. Kept structural so we do
 * not couple this module to Prisma's generated types.
 */
export interface TxClient {
  [model: string]: unknown;
  $transaction?: (fn: (tx: TxClient) => Promise<unknown>) => Promise<unknown>;
}

/** Marker client used by adapters whose transactions are not Prisma-based. */
const MEMORY_TX_MARKER: TxClient = { __memoryTx: true };

const txScope = new AsyncLocalStorage<TxClient>();

/** Run `fn` with `tx` as the ambient transaction client. */
export function runInTx<T>(tx: TxClient, fn: () => Promise<T>): Promise<T> {
  return txScope.run(tx, fn);
}

/**
 * Run `fn` with an ambient "in-transaction" marker for adapters that
 * implement transactions without a client object (InMemoryDatabaseAdapter).
 * `currentTx()` returns a truthy marker so outbox/appends can detect the
 * active transaction and join it instead of opening a nested one.
 */
export function runInMemoryTx<T>(fn: () => Promise<T>): Promise<T> {
  return txScope.run(MEMORY_TX_MARKER, fn);
}

/** The ambient transaction client, or `undefined` outside a transaction. */
export function currentTx(): TxClient | undefined {
  return txScope.getStore();
}

/** True when running inside any adapter transaction (Prisma or memory). */
export function inTransaction(): boolean {
  return txScope.getStore() !== undefined;
}

// Install the in-memory adapter bridge: InMemoryDatabaseAdapter.transaction
// wraps its work in `runInMemoryTx` so `inTransaction()` is truthful for the
// memory provider too (the sync outbox depends on it to decide join-vs-open).
// Import side effect — safe to run multiple times (idempotent install).
setMemoryTxWrap(runInMemoryTx);
