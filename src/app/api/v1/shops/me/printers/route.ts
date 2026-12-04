import { withAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { repos } from '@/lib/repositories';

/**
 * GET /api/v1/shops/me/printers — owner/staff.
 *
 * The shop-wide printer inventory (unified-device-control ADR-9/§8.4): every
 * printer of this shop, each annotated with its OWNING device (the Windows
 * installation that discovered it) and that device's live presence, so the
 * dashboard can render the shop → device → printer tree and never present a
 * stale printer as ready when its owning PC is offline.
 *
 * Also returns each printer's desired-vs-applied configuration state
 * (ADR-10): desiredVersion (dashboard-authored target) and the device's
 * appliedVersion, so the UI can label pending-vs-applied configuration.
 */
interface PrinterRow {
  id: string;
  shopId: string;
  agentId: string | null;
  systemName: string;
  displayName: string;
  supportsColor: boolean;
  supportsDuplex: boolean;
  paperSizes: unknown;
  status: string;
  statusDetail: string | null;
  stateReasons: string | null;
  defaultColorMode: string | null;
  defaultDuplex: string | null;
  defaultPaperSize: string | null;
  desiredConfig: string | null;
  desiredVersion: number | null;
  speedPpm: number;
  lastSeenAt: Date | null;
  enabled: boolean;
  printerUuid: string | null;
  createdAt: Date;
}

interface AgentRow {
  id: string;
  name: string;
  isOnline: boolean;
  lastSeenAt: Date | null;
  appVersion: string | null;
  kind: string | null;
}

interface ConfigStateRow {
  agentId: string;
  appliedVersion: number;
  appliedAt: Date | null;
}

function safeParseJson(raw: string | null, fallback: unknown): unknown {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export const GET = withAuth(async (_req, _ctx, principal) => {
  if (!principal.shopId) return ok({ printers: [] });
  const shopId = principal.shopId;
  const db = getContainer().db;

  const printers = await db.findMany<PrinterRow>(
    'printer',
    { shopId },
    { order: ['createdAt', 'asc'] },
  );
  const agents = await db.findMany<AgentRow>('printAgent', { shopId });
  const agentById = new Map(agents.map((a) => [a.id, a]));
  const configStates = await db.findMany<ConfigStateRow>('deviceConfigState', {});
  const appliedByAgent = new Map(configStates.map((c) => [c.agentId, c]));

  const dtos = printers.map((p) => {
    const agent = p.agentId ? agentById.get(p.agentId) : undefined;
    const agentConfig = p.agentId ? appliedByAgent.get(p.agentId) : undefined;
    return {
      id: p.id,
      systemName: p.systemName,
      displayName: p.displayName,
      owningDevice: agent
        ? {
            id: agent.id,
            name: agent.name,
            kind: agent.kind ?? 'PC',
            // Live presence of the OWNING device — a printer is only as live
            // as the PC that discovered it (program brief §8.4).
            isOnline: agent.isOnline === true,
            lastSeenAt: agent.lastSeenAt ? agent.lastSeenAt.toISOString() : null,
            appVersion: agent.appVersion ?? null,
          }
        : null,
      capabilities: {
        supportsColor: p.supportsColor,
        supportsDuplex: p.supportsDuplex,
        paperSizes: safeParseJson(
          typeof p.paperSizes === 'string' ? p.paperSizes : JSON.stringify(p.paperSizes ?? []),
          [],
        ),
        speedPpm: p.speedPpm,
      },
      status: {
        state: p.status,
        detail: p.statusDetail,
        // CUPS-style fine reasons (ADR-9) — reported by the agent.
        reasons: (safeParseJson(p.stateReasons, []) as string[]),
        lastSeenAt: p.lastSeenAt ? p.lastSeenAt.toISOString() : null,
      },
      reportedDefaults: {
        colorMode: p.defaultColorMode,
        duplex: p.defaultDuplex,
        paperSize: p.defaultPaperSize,
      },
      configuration: {
        desired: safeParseJson(p.desiredConfig, null),
        desiredVersion: p.desiredVersion ?? 0,
        // The owning device's last-confirmed applied config version —
        // desiredVersion > appliedVersion means "pending, not yet applied".
        appliedVersion: agentConfig?.appliedVersion ?? 0,
        appliedAt: agentConfig?.appliedAt ? agentConfig.appliedAt.toISOString() : null,
      },
      enabled: p.enabled,
      printerUuid: p.printerUuid,
      createdAt: p.createdAt.toISOString(),
    };
  });

  // Consistency: enforce the owner-scoped shop lookup (stale-JWT defence).
  await repos.shops.getByOwner(principal.userId);

  return ok({ printers: dtos });
}, ['owner', 'staff']);
