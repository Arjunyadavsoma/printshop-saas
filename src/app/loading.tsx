/**
 * Root loading — Sprint 1 "states are design": the old full-page spinner
 * (Loader2 + "Loading…") is replaced with a skeleton that matches the
 * final page layout (header slot, hero/section blocks) so navigation
 * feels structural, not like a blank app boot. Header/footer chrome stays
 * mounted on the page above this boundary; this skeleton only occupies
 * the content column, at the unified 1200px container.
 *
 * No pop-in: blocks are fixed-height (aspect reserved) and pulse gently;
 * `motion-reduce` stops the pulse.
 */
export default function Loading() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 lg:px-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading page…</span>
      {/* Title block */}
      <div className="h-8 w-[min(420px,60%)] rounded-lg bg-[var(--fill)] motion-safe:animate-pulse" />
      <div className="mt-3 h-4 w-[min(520px,70%)] rounded-md bg-[var(--fill)] motion-safe:animate-pulse" />
      {/* Section cards */}
      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="h-[168px] rounded-[16px] border border-[var(--hairline)] bg-[var(--surface)]"
          >
            <div className="h-full w-full overflow-hidden rounded-[15px] motion-safe:animate-pulse">
              <div className="h-[72px] border-b border-[var(--hairline)] bg-[var(--fill)]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
