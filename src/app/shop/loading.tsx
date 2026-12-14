/**
 * /shop/loading — Sprint 1 "states are design": the portal boot spinner
 * (full-page Loader2) is replaced with a dashboard-shaped skeleton —
 * topbar + four stat cards + a queue-table block — so entering the
 * portal reads as "dashboard arriving", not "app hanging". Fixed-height
 * blocks reserve the final layout (no pop-in); motion-reduce stills the
 * pulse.
 */
export default function ShopLoading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-8 lg:px-8" role="status" aria-live="polite">
      <span className="sr-only">Loading your shop dashboard…</span>
      {/* Topbar row */}
      <div className="flex items-center justify-between gap-4">
        <div className="h-7 w-40 rounded-lg bg-[var(--fill)] motion-safe:animate-pulse" />
        <div className="h-9 w-32 rounded-lg bg-[var(--fill)] motion-safe:animate-pulse" />
      </div>
      {/* Stat cards */}
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-[16px] border border-[var(--hairline)] bg-[var(--surface)] p-4">
            <div className="h-3.5 w-24 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
            <div className="mt-3 h-8 w-20 rounded-md bg-[var(--fill)] motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
      {/* Queue table block */}
      <div className="mt-6 overflow-hidden rounded-[16px] border border-[var(--hairline)] bg-[var(--surface)]">
        <div className="border-b border-[var(--hairline)] px-4 py-3">
          <div className="h-4 w-28 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
        </div>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center justify-between border-b border-[var(--hairline)] px-4 py-3 last:border-0">
            <div className="flex items-center gap-3">
              <div className="size-8 rounded-lg bg-[var(--fill)] motion-safe:animate-pulse" />
              <div className="h-4 w-40 rounded bg-[var(--fill)] motion-safe:animate-pulse" />
            </div>
            <div className="h-5 w-16 rounded-full bg-[var(--fill)] motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
    </div>
  );
}
