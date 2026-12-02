import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';

/**
 * GET /api/v1/companion/device-config — device-token-authed.
 *
 * The agent's desired-configuration pull (ADR-10). Returns:
 *   - device-level desired state (DeviceConfigState: version, desired JSON)
 *   - the agent's last-acked appliedVersion (so a restarted agent knows
 *     where it left off without re-applying)
 *   - per-printer desired states for THIS device's printers (printerId,
 *     desiredConfig, desiredVersion) — the agent reconciles each printer
 *     whose desiredVersion exceeds what it has applied, and acks via
 *     POST /companion/device-config/ack.
 *
 * The agent rejects stale versions: it never applies a desiredVersion lower
 * than one it already applied (monotonic guard, program brief §13.2).
 */
interface ConfigStateRow {
  agentId: string;
  version: number;
  desired: string;
  desiredAt: Date | null;
  appliedVersion: number;
  appliedAt: Date | null;
}

interface PrinterRow {
  id: string;
  agentId: string | null;
  shopId: string;
  desiredConfig: string | null;
  desiredVersion: number | null;
}

export const GET = withDeviceAuth(async (_req, _ctx, { agent, shopId }) => {
  const db = getContainer().db;

  const state = await db.findOne<ConfigStateRow>('deviceConfigState', { agentId: agent.id });
  const printers = await db.findMany<PrinterRow>('printer', { shopId, agentId: agent.id });

  return ok({
    device: {
      version: state?.version ?? 0,
      desired: safeParse(state?.desired ?? null),
      desiredAt: state?.desiredAt ? state.desiredAt.toISOString() : null,
      appliedVersion: state?.appliedVersion ?? 0,
    },
    printers: printers.map((p) => ({
      printerId: p.id,
      desiredConfig: safeParse(p.desiredConfig),
      desiredVersion: p.desiredVersion ?? 0,
    })),
    serverTime: new Date().toISOString(),
  });
});

function safeParse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
