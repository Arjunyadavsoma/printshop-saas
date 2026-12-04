import { repos } from '@/lib/repositories';

/**
 * Phase F sweep entry point (cron hook).
 *
 * Deletes EXPIRED PriceQuoteSnapshots and releases the coupon redemption
 * budget they hold — see PromotionsRepository.sweepExpiredQuoteSnapshots for
 * the semantics (idempotent, bounded, per-snapshot transactions) and
 * promotions.repository.ts's header for WHY redemption is counted at
 * snapshot time and only freed here.
 *
 * This wrapper exists so the cron route can import a NON-THROWING entry
 * point (same posture as pruneSyncEvents): a pre-migration database without
 * the Phase-F tables returns zeros instead of failing the whole cron run —
 * the sweep is self-healing on the next run after the migration lands.
 */
export async function sweepExpiredQuoteSnapshots(
  now: Date = new Date(),
): Promise<{ sweptSnapshots: number; releasedRedemptions: number }> {
  try {
    return await repos.promotions.sweepExpiredQuoteSnapshots(now);
  } catch {
    // Tables absent (pre-migration DB) or transient adapter failure — the
    // next cron run retries. Fail-closed: nothing is released that should
    // not be (the catch only ever means "swept less", never "swept wrong").
    return { sweptSnapshots: 0, releasedRedemptions: 0 };
  }
}
