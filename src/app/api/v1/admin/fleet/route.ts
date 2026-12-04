import { withAdminPermission } from '@/lib/admin/permissions';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { presenceTier } from '@/lib/sync/presence';

/**
 * GET /api/v1/admin/fleet — cross-shop Devices & Printers fleet view
 * (Phase D.3, permission `fleet.read`).
 *
 * Read-only. Two sections in one response (the admin UI renders them as
 * sibling tables):
 *
 *   agents  — every PrintAgent with its SERVER-DERIVED presence tier
 *             (fresh ≤ 90s / stale ≤ 5min / dead — the canonical model in
 *             src/lib/sync/presence.ts, Phase B.1). Presence is computed
 *             from lastSeenAt at read time, never from the isOnline flag
 *             (which is only as fresh as the last sweep) — the admin must
 *             see honest presence, and the UI copy must never guess beyond
 *             what the server can prove ("dead" = no heartbeat, NOT "the
 *             PC is off").
 *   printers — every Printer with its enablement, last-known status, and
 *             the desired-vs-acknowledged config revision gap from Phase
 *             C.2 (desiredConfigRev > configAckRev ⇒ settings are still
 *             pending on the device; nulls = never pushed / never acked).
 *
 * SECURITY: agent token hashes (tokenHash/prevTokenHash — the device
 * credentials) are NEVER serialized. Shop identity is included as
 * id + name only.
 */
export const GET = withAdminPermission('fleet.read', async () => {
  const [agents, printers, shops] = await Promise.all([
    repos.printAgents.listAll(1000),
    // Printers have no cross-shop list on the shop-scoped repository (by
    // design — tenant isolation); the admin route reads through the
    // container's db adapter directly so the shop-scoped surface stays
    // untouched (same pattern as the admin analytics route's raw counters).
    getContainer().db.findMany('printer', {}, { limit: 1000, order: ['createdAt', 'desc'] }),
    repos.shops.listAll(500, 0),
  ]);
  const shopNameById = new Map(shops.map((s) => [s.id, s.name] as const));

  const now = Date.now();
  return ok({
    agents: agents.map((a) => ({
      id: a.id,
      name: a.agentName ?? a.name,
      rawName: a.name,
      shopId: a.shopId,
      shopName: shopNameById.get(a.shopId) ?? null,
      kind: a.kind ?? 'PC',
      platform: a.platform ?? null,
      version: a.appVersion ?? a.version ?? null,
      isEnabled: a.isEnabled,
      // Canonical presence tier — computed HERE, server-side, from
      // lastSeenAt (never client-claimed).
      presenceTier: presenceTier(a.lastSeenAt, now),
      // Phase B.1 diagnostics as reported by the device (nullable — old
      // clients never send them; unknown vocabulary renders verbatim).
      connectionState: a.connectionState ?? null,
      updateState: a.updateState ?? null,
      lastSeenAt: a.lastSeenAt,
    })),
    printers: printers.map((p) => {
      // Raw adapter rows: the Printer domain type is shop-scoped, so this
      // route reads the plain row shape (same columns as PrinterRow).
      const row = p as {
        id: string;
        shopId: string;
        displayName: string;
        systemName: string;
        enabled: boolean;
        status: string;
        desiredConfigRev?: number | null;
        configAckRev?: number | null;
        lastSeenAt?: Date | null;
      };
      const desired = row.desiredConfigRev ?? null;
      const acked = row.configAckRev ?? null;
      return {
        id: row.id,
        name: row.displayName,
        systemName: row.systemName,
        shopId: row.shopId,
        shopName: shopNameById.get(row.shopId) ?? null,
        enabled: row.enabled,
        status: row.status,
        // Phase C.2 config-rev state: 'synced' (acks cover the desire),
        // 'pending' (device hasn't confirmed the latest push), or
        // 'never_pushed' (no desired config ever recorded).
        configState:
          desired === null
            ? ('never_pushed' as const)
            : (acked ?? 0) >= desired
              ? ('synced' as const)
              : ('pending' as const),
        desiredConfigRev: desired,
        configAckRev: acked,
        lastSeenAt: row.lastSeenAt ?? null,
      };
    }),
    // Fleet-level counts so the UI header can summarise honestly without
    // re-deriving anything client-side.
    summary: {
      agentsTotal: agents.length,
      agentsFresh: agents.filter((a) => presenceTier(a.lastSeenAt, now) === 'fresh').length,
      agentsStale: agents.filter((a) => presenceTier(a.lastSeenAt, now) === 'stale').length,
      agentsDead: agents.filter((a) => presenceTier(a.lastSeenAt, now) === 'dead').length,
      printersTotal: printers.length,
      printersEnabled: printers.filter((p) => (p as { enabled?: boolean }).enabled === true).length,
    },
  });
});
