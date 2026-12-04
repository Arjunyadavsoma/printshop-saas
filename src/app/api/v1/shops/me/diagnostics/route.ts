import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';

/**
 * GET /api/v1/shops/me/diagnostics — shopkeeper-authed.
 *
 * One read-only aggregate for the Diagnostics page (unified-platform M3,
 * gap D-3): device presence + health, printer status with CUPS-style
 * reasons, queue health (operator-attention counts), command failures of
 * the last 24 h, and the unread notification count. Everything here is
 * derived from durable rows the existing surfaces already maintain — no new
 * write paths, no new state.
 *
 * The page layers this with GET /shops/me/commands for the command-history
 * table. Management actions remain on their own pages (Devices, Printers,
 * Print Jobs) — diagnostics is the aggregate "is anything wrong" view.
 */

interface PrintAgentRow {
  id: string;
  shopId: string;
  name: string;
  lastSeenAt: Date | null;
  isOnline: boolean;
  isEnabled: boolean;
  version: string | null;
  os: string | null;
  platform: string | null;
  appVersion: string | null;
}

interface PrinterRow {
  id: string;
  shopId: string;
  agentId: string | null;
  systemName: string;
  displayName: string;
  status: string; // ONLINE | OFFLINE | PAUSED | ERROR
  statusDetail: string | null;
  stateReasons: string | null;
  enabled: boolean;
  lastSeenAt: Date | null;
  desiredVersion: number | null;
}

interface PrintJobRow {
  id: string;
  shopId: string;
  status: string;
  createdAt: Date;
}

interface DeviceCommandRow {
  id: string;
  shopId: string;
  status: string;
  createdAt: Date;
}

export const GET = withRateLimit(
  'diagnostics',
  60,
  60,
  withAuth(async (_req, _ctx, principal) => {
    const shopId = principal.shopId;
    if (!shopId) {
      throw new AppError('No shop scope on token', 'UNAUTHORIZED', 401);
    }

    const db = getContainer().db;

    // ── Devices: presence + health (same semantics as /shops/me/devices) ──
    const agentRows = await db.findMany<PrintAgentRow>(
      'printAgent',
      { shopId },
      { order: ['createdAt', 'desc'] },
    );
    const devices = agentRows.map((r) => ({
      id: r.id,
      name: r.name,
      isOnline: r.isOnline,
      isEnabled: r.isEnabled,
      // ADR-8 grace window — identical to the devices route.
      connectedToControl: r.lastSeenAt !== null && Date.now() - r.lastSeenAt.getTime() < 45_000,
      lastSeenAt: r.lastSeenAt ? r.lastSeenAt.toISOString() : null,
      version: r.appVersion ?? r.version,
    }));

    // ── Printers: status + reasons, joined to the owning device ──
    const printerRows = await db.findMany<PrinterRow>('printer', { shopId });
    const agentNameById = new Map(agentRows.map((r) => [r.id, r.name]));
    const printers = printerRows.map((p) => ({
      id: p.id,
      systemName: p.systemName,
      displayName: p.displayName,
      status: p.status,
      statusDetail: p.statusDetail,
      stateReasons: p.stateReasons ? safeParseReasons(p.stateReasons) : [],
      enabled: p.enabled,
      agentId: p.agentId,
      agentName: p.agentId ? (agentNameById.get(p.agentId) ?? null) : null,
      lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null,
      desiredVersion: p.desiredVersion,
    }));

    // ── Queue health: operator-attention counts ──
    const jobRows = await db.findMany<PrintJobRow>('printJob', { shopId });
    const byStatus: Record<string, number> = {};
    for (const j of jobRows) byStatus[j.status] = (byStatus[j.status] ?? 0) + 1;
    const queue = {
      byStatus,
      needsReview: byStatus['needs_review'] ?? 0,
      uncertain: byStatus['uncertain'] ?? 0,
      failed: byStatus['failed'] ?? 0,
      inFlight:
        (byStatus['dispatched'] ?? 0) +
        (byStatus['received'] ?? 0) +
        (byStatus['printing'] ?? 0) +
        (byStatus['spooled'] ?? 0),
      waiting: (byStatus['queued'] ?? 0) + (byStatus['assigned'] ?? 0),
    };

    // ── Commands: failures in the last 24 h (expiry/rejection/failure) ──
    const commandRows = await db.findMany<DeviceCommandRow>('deviceCommand', { shopId });
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const failures24h = commandRows.filter(
      (c) =>
        (c.status === 'failed' ||
          c.status === 'rejected' ||
          c.status === 'expired' ||
          c.status === 'outcome_unknown') &&
        (c.createdAt?.getTime() ?? 0) >= since,
    ).length;

    // ── Notifications: unread stream size ──
    const unreadNotifications = await repos.notifications.unreadCount(shopId);

    return ok({
      devices,
      printers,
      queue,
      commands: {
        failures24h,
        totalRecent: commandRows.length,
      },
      notifications: { unreadCount: unreadNotifications },
      generatedAt: new Date().toISOString(),
    });
  }),
);

/** stateReasons is stored as a JSON array string; tolerate garbage. */
function safeParseReasons(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
