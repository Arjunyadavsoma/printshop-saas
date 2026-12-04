import { withDeviceAuth } from '@/lib/api/with-auth';
import { ok } from '@/lib/api/envelope';
import {
  pullSince,
  getOrCreateSyncState,
  updateSyncCursor,
} from '@/lib/repositories/sync.repository';

/**
 * GET /api/v1/sync/pull?cursor=&limit= — device-token-authed.
 *
 * Incremental pull of changes since the cursor for the device's shop.
 * The cursor is an ISO timestamp; the initial cursor is the epoch
 * (`1970-01-01T00:00:00Z`) which pulls everything on first sync.
 *
 * The shopId comes from the authenticated device token (AgentPrincipal) —
 * NEVER from the query string. This is the tenant boundary.
 *
 * After a successful pull, the device's persisted sync cursor advances to
 * the latest `updatedAt` in the returned batch. The client should call this
 * again immediately if `hasMore` is true (a per-entity limit was hit).
 */
export const GET = withDeviceAuth(async (req, _ctx, agentPrincipal) => {
  const url = new URL(req.url);
  const clientCursor =
    url.searchParams.get('cursor') || '1970-01-01T00:00:00Z';

  // Cap the limit at 500 to bound a single response. Default 100.
  const limitParam = parseInt(url.searchParams.get('limit') || '100', 10);
  const limit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 500) : 100;

  // ── Phase B.3: DEPRECATION TELEMETRY ──
  // The Gen-1 timestamp-cursor sync (pull/push/status) is superseded by the
  // Gen-2 transactional outbox (companion/shop-snapshot?cursor=R — a
  // strictly monotonic integer rev with no same-millisecond collision or
  // clock-skew failure modes; see src/lib/sync/outbox.ts). This endpoint
  // keeps working (legacy devices depend on it) but every use is counted
  // so the removal PR (planned after PrintEXE v1.1.0 ships snapshot-only
  // sync) is backed by real traffic numbers, not guesses.
  try {
    const { getContainer } = await import('@/lib/container');
    getContainer().logger.warn(
      'deprecated sync/pull used (Gen-1 timestamp cursor) — migrate to shop-snapshot?cursor=',
      { agentId: agentPrincipal.agent.id, shopId: agentPrincipal.shopId, metric: 'syncpull.deprecated' },
    );
  } catch {
    // telemetry must never break the request
  }

  // Resolve the device's persisted cursor — used as a fallback when the
  // client doesn't pass one (or passes an empty string). The client should
  // always pass its last `nextCursor`, but this guards against lost state.
  const state = await getOrCreateSyncState(
    agentPrincipal.shopId,
    agentPrincipal.agent.id,
  );
  const effectiveCursor = clientCursor || state.syncCursor;

  const result = await pullSince(agentPrincipal.shopId, effectiveCursor, limit);

  // Advance the device's persisted cursor only if we actually returned
  // changes — otherwise we'd write the same cursor back (a no-op write
  // that bumps `updatedAt` on the state row for no reason).
  if (result.changes.length > 0) {
    await updateSyncCursor(state.id, result.nextCursor);
  }

  const res = ok(result);
  // Standard deprecation signalling (RFC 8594 Sunset + a human hint).
  res.headers.set('Deprecation', 'true');
  res.headers.set('Sunset', 'Sat, 01 Aug 2026 00:00:00 GMT'); // target: after PrintEXE v1.1.0
  res.headers.set('Link', '</api/v1/companion/shop-snapshot>; rel="successor-version"');
  return res;
});
