import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { ORDER_STATUSES, type OrderStatus } from '@platform/core/domain';
import { subAsTime } from '@/lib/subscriptions/billing/subscription.repository';

/**
 * GET /api/v1/admin/analytics — platform-wide metrics (admin only).
 *
 * Phase D.1: now permission-gated (`analytics.read`) in addition to the
 * admin role check — the read side of the 05-ADMIN-UX-SPEC §5 matrix. The
 * env-credential super-admin (the only admin today) bypasses permission
 * checks, so behavior is unchanged for the bootstrap owner; future
 * non-super admins need the explicit grant.
 *
 * Metrics are derived from persisted records using consistent definitions:
 * - grossPaidValuePaise = sum of totalAmountPaise for orders NOT in cancelled/awaiting_payment
 * - shopEarningsPaise = same as grossPaidValue (the platform charges no commission —
 *   the shopkeeper receives the full customer payment via UPI directly)
 * - platformRevenuePaise = 0 (no commission model in this product — documented)
 *
 * All amounts are integer paise. Never float.
 */
export const GET = withAdminPermission('analytics.read', async (req) => {
  const url = req.nextUrl;
  // Optional date filter (ISO date string, e.g. 2026-10-22)
  const dateFilter = url.searchParams.get('date');

  const allShops = await repos.shops.listAll(500, 0);
  const allOrders = await repos.orders.listAll({ limit: 500 });

  // Apply date filter if provided
  let orders = allOrders;
  if (dateFilter) {
    const dayStart = new Date(dateFilter + 'T00:00:00Z').getTime();
    const dayEnd = dayStart + 24 * 60 * 60 * 1000;
    orders = allOrders.filter((o) => {
      const t = o.createdAt.getTime();
      return t >= dayStart && t < dayEnd;
    });
  }

  const byStatus = ORDER_STATUSES.reduce(
    (acc, s) => {
      acc[s] = orders.filter((o) => o.status === s).length;
      return acc;
    },
    {} as Record<OrderStatus, number>,
  );

  const paidOrders = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'awaiting_payment');
  const grossPaidValuePaise = paidOrders.reduce((acc, o) => acc + o.totalAmountPaise, 0);

  // Shop-wise breakdown
  const shopMap = new Map<string, { name: string; slug: string }>();
  for (const s of allShops) {
    shopMap.set(s.id, { name: s.name, slug: s.slug });
  }

  const shopWise = new Map<string, { shopId: string; shopName: string; orders: number; paidOrders: number; revenuePaise: number }>();
  for (const o of orders) {
    if (!shopWise.has(o.shopId)) {
      const info = shopMap.get(o.shopId);
      shopWise.set(o.shopId, { shopId: o.shopId, shopName: info?.name ?? 'Unknown', orders: 0, paidOrders: 0, revenuePaise: 0 });
    }
    const entry = shopWise.get(o.shopId)!;
    entry.orders++;
    if (o.status !== 'cancelled' && o.status !== 'awaiting_payment') {
      entry.paidOrders++;
      entry.revenuePaise += o.totalAmountPaise;
    }
  }

  // Service health (from the container's ready-check components)
  const container = getContainer();
  let dbHealthy = false;
  try { dbHealthy = await container.db.ping(); } catch { dbHealthy = false; }

  const agents = await repos.printAgents.listAll();
  const onlineAgents = agents.filter((a) => a.isOnline).length;
  const offlineAgents = agents.length - onlineAgents;

  // ── Phase 14 — operational counters (queue depth, operator-attention
  // work, webhook health, device heartbeat age). Derived from the same
  // persisted records as the metrics above, using the same integer-paise /
  // plain-count conventions. Errors in one counter never take the whole
  // endpoint down: each section degrades to a null + error note.
  const operations = await collectOperations(container, agents);

  return ok({
    platform: {
      totalShops: allShops.length,
      activeShops: allShops.filter((s) => s.isActive).length,
      inactiveShops: allShops.filter((s) => !s.isActive).length,
      totalOrders: orders.length,
      ordersByStatus: byStatus,
      paidOrders: paidOrders.length,
      grossPaidValuePaise,
      shopEarningsPaise: grossPaidValuePaise, // 0% commission — shop receives full amount
      platformRevenuePaise: 0, // NO commission model — documented
      pendingPaymentVerification: byStatus.awaiting_payment,
      // ARCH-006 fix: was `(byStatus.cancelled ?? 0) + orders.filter(... === 'cancelled').length`
      // — DOUBLE-COUNTED cancelled orders (byStatus.cancelled is ALREADY the
      // count of cancelled orders; adding the filter result again doubled it).
      failedOrDisputed: byStatus.cancelled ?? 0,
    },
    shops: Array.from(shopWise.values()).sort((a, b) => b.revenuePaise - a.revenuePaise),
    health: {
      database: dbHealthy ? 'healthy' : 'unhealthy',
      storage: container.storage.provider,
      cache: container.cache.provider,
      realtime: container.realtime.provider,
      agentsOnline: onlineAgents,
      agentsOffline: offlineAgents,
    },
    operations,
  });
});

/**
 * Phase 14 operational counters, computed defensively. Every sub-section is
 * individually try/caught so a provider failure degrades that counter to a
 * readable error string instead of failing the whole admin report.
 *
 * - printQueue.byStatus — queue depth per PrintJob status (the platform-wide
 *   version of the shopkeeper queue view). 'uncertain' and 'needs_review'
 *   are surfaced separately because those tasks are NEVER auto-retried —
 *   they wait for a human, so their count is the operator-attention backlog.
 * - paymentWebhooks — PaymentEvent receipt health: signature rejections and
 *   processing failures are the webhook equivalent of error rates.
 * - subscriptionWebhooks (Phase J.3) — the BILLING operational health
 *   surface, from REAL SubscriptionWebhookEvent rows only: events by type
 *   in the last 24h, the signature-invalid count (every rejection the
 *   fail-closed webhook route logged) and the latest 10 processing errors
 *   with their error text. Permission: this rides the same route as the
 *   other operations counters (analytics.read — a read-only operational
 *   health view; audit.read is not needed because raw event payloads are
 *   NOT exposed, only counts + error strings).
 * - devices — heartbeat age: how stale the OLDEST online-marked heartbeat
 *   is (the device-health clock, same 90s staleness window the shopkeeper
 *   UI uses, reported as raw milliseconds so the consumer can render it).
 */
async function collectOperations(
  container: ReturnType<typeof getContainer>,
  agents: Array<{ lastSeenAt: Date | null; isEnabled: boolean; isOnline: boolean }>,
): Promise<{
  printQueue: { byStatus: Record<string, number>; held: number; needsReview: number; claimedByMobile: number } | { error: string };
  paymentWebhooks: { received: number; signatureRejected: number; processingFailed: number } | { error: string };
  subscriptionWebhooks:
    | {
        windowHours: number;
        received24h: number;
        byType: Record<string, number>;
        signatureInvalid: number;
        processingErrors: Array<{ eventType: string; eventId: string; error: string; receivedAt: string }>;
      }
    | { error: string };
  devices: { total: number; enabled: number; online: number; staleHeartbeatMs: number | null } | { error: string };
}> {
  // ── Print queue depth ──
  let printQueue:
    | { byStatus: Record<string, number>; held: number; needsReview: number; claimedByMobile: number }
    | { error: string };
  try {
    const tasks = (await container.db.findMany('PrintJob', {}, { limit: 5000 })) as Array<{
      status: string;
      isHeld?: boolean;
      claimedByAgentId?: string | null;
    }>;
    const byStatus: Record<string, number> = {};
    for (const t of tasks) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    printQueue = {
      byStatus,
      held: tasks.filter((t) => t.isHeld === true).length,
      // Uncertain physical outcomes are terminal-pending-review — never
      // auto-retried. Both historical spellings are counted.
      needsReview: (byStatus.uncertain ?? 0) + (byStatus.needs_review ?? 0),
      claimedByMobile: tasks.filter((t) => t.claimedByAgentId != null).length,
    };
  } catch (err) {
    printQueue = { error: err instanceof Error ? err.message : 'print queue query failed' };
  }

  // ── Payment webhook health ──
  let paymentWebhooks:
    | { received: number; signatureRejected: number; processingFailed: number }
    | { error: string };
  try {
    const events = (await container.db.findMany('PaymentEvent', {}, { limit: 5000 })) as Array<{
      signatureValid?: boolean;
      processingStatus?: string;
    }>;
    paymentWebhooks = {
      received: events.length,
      signatureRejected: events.filter((e) => e.signatureValid === false).length,
      processingFailed: events.filter((e) => e.processingStatus === 'failed').length,
    };
  } catch (err) {
    paymentWebhooks = { error: err instanceof Error ? err.message : 'payment event query failed' };
  }

  // ── Subscription billing ops health (Phase J.3) ──
  // Reads REAL SubscriptionWebhookEvent rows via the billing repository
  // (the dedup-wall table itself — every razorpay/prepaid/simulator/admin
  // transition event lands there). 24h window on receivedAt; the latest 10
  // processing errors carry their error text verbatim (bounded, no payload
  // JSON is exposed).
  let subscriptionWebhooks:
    | {
        windowHours: number;
        received24h: number;
        byType: Record<string, number>;
        signatureInvalid: number;
        processingErrors: Array<{ eventType: string; eventId: string; error: string; receivedAt: string }>;
      }
    | { error: string };
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const events = await repos.subscriptions.listWebhookEventsSince(since, 1000);
    const byType: Record<string, number> = {};
    for (const e of events) byType[e.eventType] = (byType[e.eventType] ?? 0) + 1;
    const errored = events
      .filter((e) => typeof e.processingError === 'string' && e.processingError.length > 0)
      .slice(0, 10)
      .map((e) => ({
        eventType: e.eventType,
        eventId: e.eventId,
        error: e.processingError as string,
        receivedAt: new Date(subAsTime(e.receivedAt) ?? Date.now()).toISOString(),
      }));
    subscriptionWebhooks = {
      windowHours: 24,
      received24h: events.length,
      byType,
      signatureInvalid: events.filter((e) => e.signatureValid === false).length,
      processingErrors: errored,
    };
  } catch (err) {
    subscriptionWebhooks = {
      error: err instanceof Error ? err.message : 'subscription webhook query failed',
    };
  }

  // ── Device heartbeat age ──
  const now = Date.now();
  const seenAges = agents
    .filter((a) => a.isEnabled && a.lastSeenAt != null)
    .map((a) => now - new Date(a.lastSeenAt as unknown as string | Date).getTime())
    .filter((ms) => Number.isFinite(ms));
  const devices = {
    total: agents.length,
    enabled: agents.filter((a) => a.isEnabled).length,
    online: agents.filter((a) => a.isOnline).length,
    // The stalest heartbeat among ENABLED devices, in ms (null when no
    // enabled device has ever been seen). This is the heartbeat-age metric:
    // a large value with devices marked online is the reconciliation gap.
    staleHeartbeatMs: seenAges.length > 0 ? Math.max(...seenAges) : null,
  };

  return { printQueue, paymentWebhooks, subscriptionWebhooks, devices };
}
