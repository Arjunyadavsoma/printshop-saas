import { withAdminPermission } from '@/lib/admin/permissions';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';
import { isSubscriptionsCatalogueEnabled } from '@/lib/subscriptions/entitlements-v2';
import {
  AnalyticsWindowSchema,
  DEFAULT_WINDOW_DAYS,
  computeSubscriptionAnalytics,
} from '@/lib/subscriptions/analytics';

/**
 * GET /api/v1/admin/analytics/subscriptions?window=30 (Phase J.1) — the
 * subscription analytics surface (permission `analytics.read`, the same
 * read permission as the existing platform analytics route; every metric is
 * read-only so no higher grant is needed).
 *
 * Query: `window` — rolling window in DAYS for churn + payment success
 * rate, zod-validated with sane bounds (integer 1–90, default 30).
 * Out-of-bounds/non-numeric values are a 400 VALIDATION_ERROR, not a silent
 * default (an admin asking for a 400-day window is asking for a number the
 * methodology does not support).
 *
 * Response: the full methodology-annotated report. Every section carries
 * `dataAvailable` — false means "the input rows do not exist yet" and the
 * zeros are HONEST zeros (05-ADMIN-UX-SPEC §3: no fabricated statistics,
 * no seeded production numbers). The `methodology` block is a one-line
 * formula string per metric, so the API response documents itself.
 *
 * NOT gated by SUBSCRIPTIONS_ENABLED (deliberate, documented): the report
 * reads the tables directly and returns honest zeros when the platform is
 * disabled; the `subscriptionsEnabled` flag in the response lets the UI say
 * "subscription platform disabled" instead of the misleading "no
 * subscribers yet".
 */
export const GET = withAdminPermission('analytics.read', async (req) => {
  const raw = req.nextUrl.searchParams.get('window');
  const parsed = AnalyticsWindowSchema.safeParse(raw === null ? DEFAULT_WINDOW_DAYS : raw);
  if (!parsed.success) {
    throw new AppError(
      `Invalid 'window' parameter: ${parsed.error.issues[0]?.message ?? 'must be an integer number of days between 1 and 90'}`,
      'VALIDATION_ERROR',
      400,
      { issues: parsed.error.issues },
    );
  }

  const [report, subscriptionsEnabled] = await Promise.all([
    computeSubscriptionAnalytics({ windowDays: parsed.data }),
    isSubscriptionsCatalogueEnabled(),
  ]);

  return ok({ ...report, subscriptionsEnabled });
});
