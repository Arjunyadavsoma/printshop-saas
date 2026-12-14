/**
 * /orders/[id]/loading — Sprint 1 "states are design": the order-detail
 * boot spinner is replaced with an order-page-shaped skeleton — a
 * token-slip-style summary card, a status-timeline column, and a files
 * list block — matching the final layout so the swap-in is invisible.
 */
export default function OrderFlowLoading() {
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 py-8" role="status" aria-live="polite">
      <span className="sr-only">Loading your order…</span>
      {/* Summary card */}
      <div className="rounded-[16px] border border-[var(--hairline)] bg-[var(--surface)] p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="h-6 w-32 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
          <div className="h-5 w-20 rounded-full bg-[var(--fill)] motion-safe:animate-pulse" />
        </div>
        <div className="mt-4 h-9 w-44 rounded-md bg-[var(--fill)] motion-safe:animate-pulse" />
        <div className="mt-4 flex items-center justify-between border-t border-[var(--hairline)] pt-4">
          <div className="h-4 w-24 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
          <div className="h-6 w-28 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
        </div>
      </div>
      {/* Timeline */}
      <div className="mt-4 rounded-[16px] border border-[var(--hairline)] bg-[var(--surface)] p-5">
        <div className="h-4 w-20 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
        <div className="mt-4 space-y-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <div className="size-6 rounded-full bg-[var(--fill)] motion-safe:animate-pulse" />
              <div className="h-4 flex-1 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
              <div className="h-4 w-16 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
            </div>
          ))}
        </div>
      </div>
      {/* Files block */}
      <div className="mt-4 overflow-hidden rounded-[16px] border border-[var(--hairline)] bg-[var(--surface)]">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3 last:border-0">
            <div className="h-4 w-36 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
            <div className="h-5 w-14 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
    </div>
  );
}
