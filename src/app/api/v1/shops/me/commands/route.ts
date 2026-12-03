import { withAuth, withRateLimit } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { AppError } from '@platform/core/errors';

/**
 * GET /api/v1/shops/me/commands?status=&limit= — shopkeeper-authed.
 *
 * Recent DeviceCommand history across every device of the caller's shop —
 * the "what did we ask the machines to do, and what happened" view for the
 * Diagnostics page (unified-platform M3, gap D-3). Issuing commands stays on
 * POST /shops/me/devices/:deviceId/commands; this route is read-only.
 *
 * `?status=` filters by command status; `?limit=` caps the response
 * (default 25, max 100). Rows are newest-first and carry the target
 * device's name (resolved tenant-scoped) plus parsed payload/result JSON —
 * payloads are small control messages the shopkeeper authored themselves.
 */
const COMMAND_STATUSES = [
  'requested',
  'delivered',
  'accepted',
  'executing',
  'succeeded',
  'failed',
  'outcome_unknown',
  'rejected',
  'expired',
  'cancelled',
] as const;

interface DeviceCommandRow {
  id: string;
  shopId: string;
  agentId: string;
  commandType: string;
  payload: string;
  status: string;
  initiatedBy: string;
  result: string | null;
  idempotencyKey: string;
  expiresAt: Date;
  deliveredAt: Date | null;
  executedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const GET = withRateLimit(
  'commands-history',
  60,
  60,
  withAuth(async (req, _ctx, principal) => {
    const shopId = principal.shopId;
    if (!shopId) {
      throw new AppError('No shop scope on token', 'UNAUTHORIZED', 401);
    }

    const url = new URL(req.url);
    const status = url.searchParams.get('status');
    if (status && !(COMMAND_STATUSES as readonly string[]).includes(status)) {
      throw new AppError(`Unknown command status filter '${status}'`, 'VALIDATION_ERROR', 400);
    }

    const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '25', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 25;

    const db = getContainer().db;
    const filter: Record<string, unknown> = { shopId };
    if (status) filter.status = status;
    const rows = await db.findMany<DeviceCommandRow>('deviceCommand', filter);
    const sorted = rows
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, limit);

    // Resolve device names once — tenant-scoped by the filter on agentId.
    const agentIds = [...new Set(sorted.map((r) => r.agentId))];
    const agentNames = new Map<string, string>();
    for (const agentId of agentIds) {
      const agent = await db.findOne<{ id: string; name: string }>('printAgent', { id: agentId, shopId });
      if (agent) agentNames.set(agentId, agent.name);
    }

    const commands = sorted.map((r) => ({
      commandId: r.id,
      commandType: r.commandType,
      status: r.status,
      deviceId: r.agentId,
      deviceName: agentNames.get(r.agentId) ?? '(unknown device)',
      payload: safeParse(r.payload),
      result: r.result ? safeParse(r.result) : null,
      initiatedBy: r.initiatedBy,
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      expiresAt: r.expiresAt instanceof Date ? r.expiresAt.toISOString() : String(r.expiresAt),
      deliveredAt: r.deliveredAt ? r.deliveredAt.toISOString() : null,
      executedAt: r.executedAt ? r.executedAt.toISOString() : null,
    }));

    return ok({ commands });
  }),
);

/** Parse a JSON column defensively; `{}` on null/garbage. */
function safeParse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
