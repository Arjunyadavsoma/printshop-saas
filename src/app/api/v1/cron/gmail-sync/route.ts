import { getContainer } from '@/lib/container';
import { syncAllGmailConnections } from '@/lib/payments/gmail-reconciliation';

/**
 * GET /api/v1/cron/gmail-sync — Gmail payment reconciliation poll
 * (blueprint Phase 13 [SPEC], now implemented).
 *
 * For every shop with an active ShopGmailConnection:
 *   refresh token → search credit notifications → parse (amount/UTR/VPA/
 *   sender) → persist PaymentEvidence → auto-confirm ONLY on the full rule
 *   set (allowlisted sender + exact amount + unique UTR + receiving VPA ==
 *   shop's UPI id + exactly one matching awaiting_payment order), else route
 *   to the manual-review bucket. See gmail-reconciliation.ts for the
 *   invariants; gmail-parser.ts for the pure parsing rules.
 *
 * Authentication: CRON_SECRET bearer (fail-closed — 401 when unset or
 * mismatched, identical to the sibling cron routes; no query-string
 * fallback, the secret never travels in URLs).
 *
 * Schedule (vercel.json): every 30 minutes — payment evidence ages quickly
 * and the lookback window is 3 days, so a missed run self-heals.
 */
export async function GET(req: Request) {
  const authHeader = req.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const expectedSecret = process.env.CRON_SECRET ?? process.env.SETUP_KEY ?? '';

  if (!expectedSecret || token !== expectedSecret) {
    return Response.json(
      {
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Missing or invalid Authorization header' },
      },
      { status: 401 },
    );
  }

  const logger = getContainer().logger;

  try {
    const results = await syncAllGmailConnections();
    const summary = {
      shops: results.length,
      scanned: results.reduce((n, r) => n + r.scanned, 0),
      evidenceCreated: results.reduce((n, r) => n + r.evidenceCreated, 0),
      autoConfirmed: results.reduce((n, r) => n + r.autoConfirmed, 0),
      pendingReview: results.reduce((n, r) => n + r.pendingReview, 0),
      duplicates: results.reduce((n, r) => n + r.skippedDuplicates, 0),
    };
    const failures = results.filter((r) => r.error).map((r) => ({ shopId: r.shopId, error: r.error }));
    if (failures.length > 0) {
      logger.warn('gmail-sync: per-shop failures', { failures: failures.slice(0, 10) });
    }
    logger.info('gmail-sync complete', summary);
    return Response.json({ success: true, data: { summary, results } });
  } catch (cause) {
    logger.error('gmail-sync failed', { error: cause instanceof Error ? cause.message : String(cause) });
    return Response.json(
      {
        success: false,
        error: { code: 'GMAIL_SYNC_FAILED', message: 'Gmail reconciliation failed — see server logs.' },
      },
      { status: 500 },
    );
  }
}
