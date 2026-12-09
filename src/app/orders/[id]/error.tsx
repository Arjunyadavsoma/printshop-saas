'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertCircle, RotateCcw } from 'lucide-react';

/**
 * Route-level error boundary for a single order's flow page.
 *
 * Without this, a failed fetch mid-flow (expired token, network blip on
 * first load, cold-compile timeout) bubbled to the root error boundary —
 * which threw away the consumer tab bar and every way back into the app.
 * A refresh "fixed" it, which is exactly the defect class this boundary
 * closes: retry in place, keep the app chrome, offer the way out.
 */
export default function OrderFlowError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Surfaced for observability; the boundary itself keeps the UI calm.
    console.error('[orders/[id]] flow error:', error);
  }, [error]);

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-destructive/10">
        <AlertCircle className="size-6 text-destructive" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-foreground">
          Couldn&apos;t load this order
        </h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          The connection dropped or the order link expired. Try again — your
          order is safe.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-10 items-center gap-2 rounded-full bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand/90"
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Try again
        </button>
        <Link
          href="/orders"
          className="inline-flex h-10 items-center rounded-full border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
        >
          All orders
        </Link>
      </div>
    </div>
  );
}
