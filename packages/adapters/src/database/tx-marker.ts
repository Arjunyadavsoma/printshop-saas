/**
 * Memory-transaction ambient marker (device-sync Phase 6).
 *
 * The InMemoryDatabaseAdapter must not import application code (this
 * package is shared infrastructure), but the application's sync outbox
 * needs to know whether it is running INSIDE a transaction so an event
 * append can JOIN the active unit of work instead of opening a nested
 * one. This module provides an installable hook: the application's
 * tx-scope (src/lib/db/tx-scope.ts) installs `runInMemoryTx` at module
 * load; until then (or in package-local tests) the marker is a no-op
 * passthrough.
 */

type WrapFn = <T>(fn: () => Promise<T>) => Promise<T>;

let wrap: WrapFn | undefined;

/** Install (or clear) the ambient-transaction wrapper. */
export function setMemoryTxWrap(fn: WrapFn | undefined): void {
  wrap = fn;
}

/** Run `fn` inside the installed wrapper, or directly when none is set. */
export function markInMemoryTx<T>(fn: () => Promise<T>): Promise<T> {
  return wrap ? wrap<T>(fn) : fn();
}
