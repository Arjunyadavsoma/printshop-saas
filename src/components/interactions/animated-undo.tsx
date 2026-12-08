'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Undo2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Animated undo — motion pattern 13: a reversible removal gets a short
 * undo window with visible feedback.
 *
 * Contract (never fake reversibility):
 *  - `onHide` runs immediately (the item leaves the visible state at
 *    request time, so every other consumer of that state — counts,
 *    validation, pricing — stays consistent).
 *  - The irreversible part (`onCommit` — aborts, server deletes) is
 *    deferred until the window EXPIRES, so an undo is a true no-op:
 *    nothing but the list re-render ever happened.
 *  - One pending window at a time; a second removal commits the first
 *    immediately, then opens a new window (no duplicate undo paths).
 *  - Unmount with a pending window commits it (no leaked timers) and
 *    the finalize still runs — the removal was already user-confirmed.
 *  - Only for genuinely reversible, pre-submission actions (e.g. removing
 *    an uploaded file). NEVER for payments, submitted orders or print
 *    execution.
 */
export interface UndoableItem {
  id: string;
}

export interface UndoResolver<T> {
  item: T;
  /** Index in the owning list at removal time (for restore positioning). */
  index: number;
}

export interface UseUndoableRemoveOptions<T> {
  /** Undo window in ms (default 5000). */
  windowMs?: number;
  /** Find the item + its index. Return undefined to refuse a removal. */
  resolve: (id: string) => UndoResolver<T> | undefined;
  /** Remove the item from the visible state (runs immediately). */
  onHide: (id: string) => void;
  /** Re-insert the item at its original index (undo). */
  onRestore: (item: T, index: number) => void;
  /** Run the irreversible part (abort / server-side delete). */
  onCommit: (item: T) => void;
}

export interface UndoableRemoveState<T> {
  /** Open a removal window. Commits any pending one first. */
  request: (id: string) => void;
  /** Cancel the pending removal and restore the item. No-op if none. */
  undo: () => void;
  /** Commit the pending removal now (user dismissed the notice). */
  dismiss: () => void;
  /** Present notice state for rendering (item + live seconds left). */
  pending: { item: T; secondsLeft: number } | null;
}

export function useUndoableRemove<T extends UndoableItem>(
  options: UseUndoableRemoveOptions<T>,
): UndoableRemoveState<T> {
  const windowMs = options.windowMs ?? 5000;
  const optsRef = useRef(options);
  optsRef.current = options;

  interface Stash<T2> {
    item: T2;
    index: number;
    expiresAt: number;
    timer: number;
  }
  const stashRef = useRef<Stash<T> | null>(null);
  const [pending, setPending] = useState<{ item: T; secondsLeft: number } | null>(null);
  const tickRef = useRef<number | null>(null);

  const stopTick = useCallback(() => {
    if (tickRef.current != null) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
  }, []);

  const clearStash = useCallback(() => {
    const stash = stashRef.current;
    if (stash) clearTimeout(stash.timer);
    stashRef.current = null;
    stopTick();
    setPending(null);
  }, [stopTick]);

  const commit = useCallback(() => {
    const stash = stashRef.current;
    if (!stash) return;
    stashRef.current = null;
    stopTick();
    setPending(null);
    clearTimeout(stash.timer);
    optsRef.current.onCommit(stash.item);
  }, [stopTick]);

  const request = useCallback(
    (id: string) => {
      // One window at a time: a new request finalizes the previous.
      if (stashRef.current) commit();
      const found = optsRef.current.resolve(id);
      if (!found) return;
      optsRef.current.onHide(id);
      const expiresAt = Date.now() + windowMs;
      const timer = window.setTimeout(() => {
        commit();
      }, windowMs);
      stashRef.current = { item: found.item, index: found.index, expiresAt, timer };
      setPending({ item: found.item, secondsLeft: Math.ceil(windowMs / 1000) });
      stopTick();
      tickRef.current = window.setInterval(() => {
        const stash = stashRef.current;
        if (!stash) {
          stopTick();
          return;
        }
        const left = Math.max(0, Math.ceil((stash.expiresAt - Date.now()) / 1000));
        setPending((prev) =>
          prev && prev.item === stash.item && prev.secondsLeft === left ? prev : { item: stash.item, secondsLeft: left },
        );
      }, 250);
    },
    [commit, stopTick, windowMs],
  );

  const undo = useCallback(() => {
    const stash = stashRef.current;
    if (!stash) return; // duplicate undo is a no-op
    stashRef.current = null;
    clearTimeout(stash.timer);
    stopTick();
    setPending(null);
    optsRef.current.onRestore(stash.item, stash.index);
  }, [stopTick]);

  const dismiss = useCallback(() => {
    commit();
  }, [commit]);

  /* Unmount with a pending window: finalize it (no leaked timers/listeners;
     the removal intent stands and the irreversible part must still run). */
  useEffect(
    () => () => {
      const stash = stashRef.current;
      if (stash) {
        clearTimeout(stash.timer);
        stashRef.current = null;
        optsRef.current.onCommit(stash.item);
      }
      if (tickRef.current != null) clearInterval(tickRef.current);
    },
    [],
  );

  return { request, undo, dismiss, pending };
}

/**
 * UndoNotice — the visible undo feedback. Rendered below the affected
 * list; a polite live region so screen readers hear the removal and the
 * available action. The Undo action is a real 44px+ control, never
 * hover-only.
 */
export function UndoNotice({
  name,
  secondsLeft,
  onUndo,
  onDismiss,
  className,
}: {
  name: string;
  secondsLeft: number;
  onUndo: () => void;
  onDismiss: () => void;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex min-h-[52px] items-center gap-3 rounded-[14px] border border-[var(--hairline)] bg-[var(--surface)] px-4 py-2',
        className,
      )}
    >
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-tint)] text-[var(--accent)]"
        aria-hidden="true"
      >
        <Undo2 className="size-4" strokeWidth={2} />
      </span>
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-[var(--label-2)]">
        <span className="font-semibold text-[var(--label)]">{name}</span>{' '}
        removed. Undo available for {secondsLeft}s.
      </p>
      <button
        type="button"
        onClick={onUndo}
        className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-full px-4 text-[14px] font-semibold text-[var(--accent)] transition-colors duration-150 hover:bg-[var(--accent-tint)] active:scale-[0.97]"
      >
        <Undo2 className="size-4" strokeWidth={2} aria-hidden="true" />
        Undo
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-[var(--label-3)] transition-colors duration-150 hover:bg-[var(--ground)] hover:text-[var(--label-2)] active:scale-[0.96]"
      >
        <X className="size-4" strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

export default UndoNotice;
