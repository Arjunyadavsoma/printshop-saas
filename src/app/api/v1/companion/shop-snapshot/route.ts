import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { ORDER_STATUSES, type OrderStatus } from '@platform/core/domain';
import { formatINRFromPaise } from '@platform/utils';
import { getEventsSince, currentShopRev, type SyncEventRow } from '@/lib/sync/outbox';
import { getSubscriptionSummary } from '@/lib/subscriptions/summary';

/**
 * GET /api/v1/companion/shop-snapshot — device-token-authed.
 *
 * The companion's SyncEngine pulls shop data through `shops/me/*`, which are
 * SHOPKEEPER-SESSION endpoints (JWT of a user). A Windows PC that paired via
 * a pairing ticket / device token has NO user session — it authenticated as a
 * DEVICE — so it could heartbeat, poll commands and auto-print, but its
 * Orders/Overview pages stayed empty forever. This follows the Universal
 * Print model instead: the device gets a read-only snapshot of ITS OWN
 * shop's queue through its own device credential. No user session is minted
 * and no session-scoped endpoint is opened to device JWTs.
 *
 * The response mirrors the exact wire shapes the companion already parses
 * for `shops/me`, `shops/me/orders` and `shops/me/analytics` — the rows come
 * from the same repositories, so the app maps them with its existing
 * mappers.
 *
 * Analytics follows the same entitlement rule as the shopkeeper dashboard
 * ('analytics' entitlement, starter plan+); a free-tier shop gets
 * `analytics: null` and the app shows em-dashes.
 *
 * ── Phase 6: cursor-based incremental sync ──
 * `?cursor=R` (the shop's monotonic sync revision from a previous response)
 * switches the endpoint to DELTA mode: the response carries the ordered
 * SyncEvent list since R (`changes`) instead of the full order list, plus
 * the advanced cursor. The client applies upserts/deletes keyed by entity
 * id — no full re-transfer, no missed rows (the rev is strictly monotonic,
 * unlike timestamps). When the cursor predates the retained event window
 * (device offline > retention) or is invalid, the endpoint answers with a
 * FULL snapshot and `full: true` — the client replaces its local state.
 * Clients that send no cursor always get a full snapshot (legacy shape,
 * plus the cursor field they may ignore).
 *
 * ── Phase B.2: subscription block ──
 * Both delta and full responses now carry `subscription` (the
 * server-resolved summary — tier, status, effective tier, entitlements)
 * and `entitlementsRev` (the rev of the last subscription.updated event).
 * PrintEXE renders its subscription status strip from this block; the
 * numbers are identical to the web dashboard because both come from the
 * same server resolver (src/lib/subscriptions/summary.ts). The block is
 * best-effort: a resolver failure yields null and the device keeps its
 * last-known state.
 *
 * ── Phase C.2: printers (desired config) block ──
 * The FULL response additionally carries a `printers` array — the
 * reconciliation surface of the desired/reported config loop
 * (03-DEVICE-ARCHITECTURE §7): id, systemName, displayName, enabled,
 * desiredConfig, desiredConfigRev, configAckRev per shop printer. A device
 * that MISSED a printer-scoped command (offline past the command TTL)
 * compares desiredConfigRev to the revision it last applied, pulls the
 * settings from this array, applies them, and acknowledges via
 * POST /api/v1/agents/config/ack. DELTA responses deliberately omit the
 * array — printer.config_changed sync events (emitted with every config
 * push, carrying the desired config + revision for settings changes) are
 * the delta-mode carrier; a device that needs the full picture falls back
 * to the full snapshot exactly like the order sync path. The command poll
 * (companion/commands) attaches the same block to printer-scoped command
 * payloads, so the common path needs neither the array nor an event.
 */
export const GET = withDeviceAuth(async (req, _ctx, { shopId }) => {
  const shop = await repos.shops.findById(shopId);
  if (!shop) {
    return ok({ shop: null, orders: [], analytics: null });
  }

  // ── Delta mode (Phase 6) ──
  const cursorParam = new URL(req.url).searchParams.get('cursor');
  if (cursorParam !== null) {
    const cursor = Number.parseInt(cursorParam, 10);
    if (Number.isFinite(cursor) && cursor >= 0) {
      const delta = await getEventsSince(shop.id, cursor);
      if (delta.deltaSafe) {
        // Phase B.2: subscription block rides every delta response too —
        // a device catching up gets the CURRENT truth even if it missed the
        // subscription.updated event window.
        let subscription: Record<string, unknown> | null = null;
        let entitlementsRev = 0;
        try {
          const summary = await getSubscriptionSummary(shop.id);
          if (summary) {
            entitlementsRev = summary.entitlementsRev;
            subscription = { ...summary };
          }
        } catch {
          subscription = null;
        }
        return ok({
          shop: { id: shop.id, name: shop.name, slug: shop.slug, timezone: shop.timezone },
          delta: true,
          cursor: delta.nextCursor,
          hasMore: delta.hasMore,
          changes: delta.events.map(serializeEvent),
          subscription,
          entitlementsRev,
        });
      }
      // Delta unsafe (pruned window / future cursor) — fall through to the
      // full snapshot; the client replaces its state wholesale.
    }
  }

  // Orders: same serializer as GET /shops/me/orders (limit 50, newest first)
  // — with the customer's per-order bearer credential STRIPPED (blueprint
  // Phase 16 [FIX]: token material must never travel in sync payloads; the
  // WPF companion never reads customerToken, and devices persist these rows
  // into their local sync store).
  const rawOrders = await repos.orders.listByShop(shop.id, { limit: 50 });
  const orders = rawOrders.map((o) => {
    const { customerToken: _stripped, ...wire } = o as unknown as { customerToken: string; [k: string]: unknown };
    return wire;
  });

  // Analytics: same computation as GET /shops/me/analytics, gated by the
  // same entitlement. Failure to prove entitlement → null (not an error) so
  // the snapshot still delivers the queue to free-tier devices.
  let analytics: Record<string, unknown> | null = null;
  try {
    const { requireEntitlement } = await import('@/lib/api/entitlements');
    await requireEntitlement(shop.id, 'analytics');

    const all = await repos.orders.listByShop(shop.id, { limit: 200 });
    const paid = all.filter((o) => o.status !== 'cancelled' && o.status !== 'awaiting_payment');
    const revenuePaise = paid.reduce((acc, o) => acc + o.totalAmountPaise, 0);

    const byStatus = ORDER_STATUSES.reduce(
      (acc, s) => {
        acc[s] = all.filter((o) => o.status === s).length;
        return acc;
      },
      {} as Record<OrderStatus, number>,
    );

    const fileAgg = { color: 0, bw: 0, duplex: 0, simplex: 0, a4: 0, a3: 0, other: 0 };
    const filesByOrder = await repos.files.findByOrderIds(paid.map((o) => o.id));
    for (const o of paid) {
      const files = filesByOrder.get(o.id) ?? [];
      for (const f of files) {
        if (f.colorMode === 'color') fileAgg.color++; else fileAgg.bw++;
        if (f.duplex) fileAgg.duplex++; else fileAgg.simplex++;
        if (f.paperSize === 'a4') fileAgg.a4++; else if (f.paperSize === 'a3') fileAgg.a3++; else fileAgg.other++;
      }
    }

    const hours = new Array(24).fill(0) as number[];
    for (const o of all) hours[o.createdAt.getUTCHours()] = (hours[o.createdAt.getUTCHours()] ?? 0) + 1;
    const peakHour = hours.indexOf(Math.max(...hours));

    analytics = {
      revenue: { totalPaise: revenuePaise, formatted: formatINRFromPaise(revenuePaise) },
      orderCount: { total: all.length, paid: paid.length },
      byStatus,
      popular: fileAgg,
      peakHourUtc: peakHour >= 0 ? peakHour : null,
      hours,
    };
  } catch {
    analytics = null; // entitlement not proven (or computation failed) — queue still syncs
  }

  // The current shop revision — clients that understand cursors store this
  // and send ?cursor=R next time; legacy clients ignore it.
  const cursor = await currentShopRev(shop.id);

  // ── Phase C.2: printers block (desired/reported config) ──
  // Best-effort read of the shop's printers (device-visible fields only —
  // no tokens, no internal flags). A failed read yields an empty array: the
  // snapshot's job is the queue; the config loop falls back to the
  // command-payload piggyback and the printer.config_changed events. A
  // corrupt per-printer blob degrades to desiredConfig:null for THAT row —
  // one bad row never blanks the whole array.
  let printers: Array<Record<string, unknown>> = [];
  try {
    const rows = await repos.printers.listForShop(shop.id);
    printers = rows.map((p) => {
      let desiredConfig: unknown = null;
      if (p.desiredConfig) {
        try {
          desiredConfig = JSON.parse(p.desiredConfig);
        } catch {
          desiredConfig = null; // corrupt blob — the device re-pulls via the next push
        }
      }
      return {
        id: p.id,
        systemName: p.systemName,
        displayName: p.displayName,
        enabled: p.enabled,
        desiredConfig,
        desiredConfigRev: p.desiredConfigRev ?? 0,
        configAckRev: p.configAckRev ?? 0,
      };
    });
  } catch {
    printers = []; // best-effort — the queue still syncs
  }

  // ── Phase B.2: subscription block (server-resolved, best-effort) ──
  let subscription: Record<string, unknown> | null = null;
  let entitlementsRev = 0;
  try {
    const summary = await getSubscriptionSummary(shop.id);
    if (summary) {
      entitlementsRev = summary.entitlementsRev;
      subscription = { ...summary };
    }
  } catch {
    subscription = null; // resolver failure — device keeps last-known state
  }

  return ok({
    shop: { id: shop.id, name: shop.name, slug: shop.slug, timezone: shop.timezone },
    full: true, // explicit for cursor-aware clients: replace local state wholesale
    orders,
    analytics,
    subscription,
    entitlementsRev,
    printers,
    cursor,
  });
});

/** Wire form of a sync event (JSON-safe: dates as ISO strings). */
function serializeEvent(e: SyncEventRow) {
  return {
    rev: e.rev,
    kind: e.kind,
    entityId: e.entityId,
    payload: e.payload ?? null,
    at: e.createdAt instanceof Date ? e.createdAt.toISOString() : e.createdAt,
  };
}
