import { z } from 'zod';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { repos } from '@/lib/repositories';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { publishQueueEvent, QUEUE_EVENTS } from '@/lib/queue/queue-events';
import { shopChannel } from '@platform/core/interfaces';
import { currentShopRev } from '@/lib/sync/outbox';

const HeartbeatSchema = z.object({
  printerName: z.string().max(200).optional(),
  version: z.string().max(40).optional(),
  os: z.string().max(40).optional(),
  // ── Mobile executor / queue v2 (additive) ──
  /** App version reported by the agent (overrides the legacy `version`
   *  field when present; mobile apps use this). */
  appVersion: z.string().max(40).optional(),
  /** android | ios | windows | linux | … */
  platform: z.string().max(40).optional(),
  /** Capabilities array — stringified into the capabilities column. */
  capabilities: z.union([z.array(z.string().max(60)).max(50), z.string().max(2048)]).optional(),
  /** Human-readable device name (the dashboard shows this). */
  agentName: z.string().max(120).optional(),
  /** Online/offline state of any attached printers (best-effort). */
  printersOnline: z.number().int().min(0).max(50).optional(),
  // ── Device-sync Phase 5: sync hint cursor ──
  /** The shop sync revision the device last applied (from the
   *  shop-snapshot response's `cursor` field). When present, the server
   *  compares it to the shop's current rev and returns `syncHint.dirty`
   *  so the device knows to pull a delta immediately instead of waiting
   *  for its next snapshot poll. Old clients omit this; the hint is
   *  absent and behavior is unchanged. */
  lastSyncCursor: z.number().int().min(0).optional(),
  /** The number of non-terminal jobs in the device's local queue
   *  (best-effort observability — surfaces in dashboard diagnostics).
   *  Never job ids or document content. */
  localQueueCount: z.number().int().min(0).max(10000).optional(),
  // ── Phase B.1: presence diagnostics (additive, best-effort) ──
  /** Cloud-connection state as the client sees it (vocabulary in
   *  src/lib/sync/presence.ts). Distinguishes "reachable but degraded"
   *   from offline. Old clients omit it. */
  connectionState: z.enum(['connected', 'degraded', 'disconnected', 'reconnecting']).optional(),
  /** Local update-pipeline state (idle | syncing | error | paused). A
   *  device whose sync loop is wedged can now SAY so while its heartbeats
   *  keep flowing. */
  updateState: z.enum(['idle', 'syncing', 'error', 'paused']).optional(),
  // ── PC-first delivery: local storage telemetry (additive) ──
  /** State of the companion's own document store (%APPDATA%\Printelyx\storage).
   *  Sent by Windows companions that keep print files on the shop PC; the
   *  Devices page shows it as "PC storage: 312 MB · 12 files". Bytes are
   *  converted to MB before persisting (Int4-safe). */
  storage: z.object({
    usedBytes: z.number().int().min(0),
    fileCount: z.number().int().min(0),
    quotaMb: z.number().int().min(0),
    freeDiskBytes: z.number().int().min(0),
  }).optional(),
});

/**
 * The server's recommended heartbeat cadence. Devices SHOULD use this as
 * their base interval (with jitter — see DEVICE_SYNC_ARCHITECTURE.md §6).
 * The value is deliberately constant for now; a future server-side
 * backoff hint (e.g. reduced cadence under sustained 429s) can override
 * it per-agent without a protocol change.
 */
const HEARTBEAT_INTERVAL_SECONDS = 30;

/**
 * POST /api/v1/agents/heartbeat — device-token-authed. Refreshes presence so
 * the dispatch path knows an agent is reachable, and reports the local
 * printer name / agent version / mobile executor fields for the dashboard.
 *
 * v2 additions (all optional, additive — old clients keep working):
 *   - appVersion, platform, capabilities, agentName
 *
 * Phase 5 (device-sync): the response now carries `serverTime` (for
 * clock-skew-aware lease predicates on the client), `syncHint` (the shop's
 * current sync revision + a `dirty` flag when the device's reported
 * `lastSyncCursor` lags behind it — tells the device to pull a delta
 * snapshot immediately), and `heartbeatIntervalSeconds` (the server's
 * recommended base cadence). All additive; old clients ignore them.
 *
 * Every successful heartbeat publishes an `agent.status` realtime event so
 * the dashboard's device list updates live.
 */
export const POST = withDeviceAuth(async (req, _ctx, { agent, shopId }) => {
  const body = HeartbeatSchema.parse(await req.json().catch(() => ({})));
  const capabilitiesStr = body.capabilities === undefined
    ? undefined
    : Array.isArray(body.capabilities)
      ? JSON.stringify(body.capabilities)
      : body.capabilities;
  await repos.printAgents.update(agent.id, {
    isOnline: true,
    lastSeenAt: new Date(),
    printerName: body.printerName ?? agent.printerName,
    version: body.version ?? agent.version,
    os: body.os ?? agent.os,
    appVersion: body.appVersion ?? agent.appVersion ?? null,
    platform: body.platform ?? agent.platform ?? null,
    capabilities: capabilitiesStr ?? agent.capabilities ?? '[]',
    agentName: body.agentName ?? agent.agentName ?? null,
    // Phase B.1: persist the client-reported diagnostics (null when the
    // client doesn't report them — leaves the last known value intact
    // rather than clobbering it with null).
    ...(body.connectionState !== undefined ? { connectionState: body.connectionState } : {}),
    ...(body.updateState !== undefined ? { updateState: body.updateState } : {}),
    // PC-first delivery: persist the storage telemetry as MB (Int4-safe;
    // byte precision is dashboard-irrelevant). Absent on old clients — the
    // last known value stays intact instead of being reset.
    ...(body.storage ? {
      storageUsedMb: Math.min(2_000_000_000, Math.round(body.storage.usedBytes / 1e6)),
      storageFileCount: body.storage.fileCount,
      storageQuotaMb: body.storage.quotaMb,
      storageFreeDiskMb: Math.min(2_000_000_000, Math.round(body.storage.freeDiskBytes / 1e6)),
      storageReportedAt: new Date(),
    } : {}),
  });

  // Realtime presence ping — the dashboard's device list updates live.
  await publishQueueEvent(shopId, QUEUE_EVENTS.agentStatus, {
    agentId: agent.id,
    online: true,
    kind: agent.kind ?? 'PC',
    ts: new Date().toISOString(),
  });
  void getContainer().realtime
    .publish(shopChannel(shopId), 'agent.heartbeat', { agentId: agent.id })
    .catch(() => {});

  // ── Phase 5: sync hint ── compare the device's reported cursor to the
  // shop's current rev. `dirty` tells the device to pull a delta now. The
  // cursor is always returned so a first-time device (no cursor sent) can
  // store it and start incremental sync on its next snapshot pull.
  let syncHint: { cursor: number; dirty: boolean };
  try {
    const currentRev = await currentShopRev(shopId);
    const dirty = body.lastSyncCursor !== undefined && currentRev > body.lastSyncCursor;
    syncHint = { cursor: currentRev, dirty };
  } catch {
    // The outbox column/table may not exist yet on a not-yet-migrated DB —
    // degrade gracefully (the device falls back to full snapshots).
    syncHint = { cursor: 0, dirty: false };
  }

  return ok({
    agentId: agent.id,
    online: true,
    ts: new Date().toISOString(),
    serverTime: new Date().toISOString(),
    syncHint,
    heartbeatIntervalSeconds: HEARTBEAT_INTERVAL_SECONDS,
  });
});
