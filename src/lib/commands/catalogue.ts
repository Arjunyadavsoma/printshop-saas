/**
 * Remote command catalogue (Phase C.1 — remote management).
 *
 * Single source of truth for EVERY command type the cloud may enqueue as a
 * `DeviceCommand` row: the allowlist, the per-type payload zod schema, the
 * emission-time semantics (which cloud state changes when the command is
 * SENT, not when the device executes it), and the terminal-state contract.
 *
 * Why a shared module (and not another inline allowlist): Phase C adds 9
 * command types across THREE emission surfaces — the shopkeeper dashboard
 * route (`/api/v1/shops/me/devices/:deviceId/commands`), the operator
 * console device route (`/api/console/devices/:id`) and the console printer
 * route (`/api/console/printers/:id`). Before Phase C each surface carried
 * its own inline list (the dashboard the 7-type full list, the console a
 * deliberate 4-type subset); a 16-type catalogue copied three times would
 * drift on first change. The route allowlists now DERIVE from this module —
 * a type becomes issuable only by declaring it here with a payload schema.
 *
 * Design rules inherited from the shipped core (docs/ecosystem/
 * 03-DEVICE-ARCHITECTURE.md §8):
 *   - ALLOWLIST ONLY. There is no "arbitrary command" escape hatch — the
 *     forbidden set (shell/PowerShell, remote desktop, file access, driver
 *     installs, silent queue deletion, OS config) cannot be expressed.
 *   - Every type carries a zod payload schema, validated SERVER-side at
 *     emission (fail-closed) and again by the companion at execution.
 *   - Every type documents its idempotency rule, expiry, authorization
 *     tier, audit action and terminal-state semantics (below, per entry).
 *
 * Lifecycle (unchanged, shipped): the row is persisted with
 * status='requested' + a TTL; the companion pulls it via
 * GET /api/v1/companion/commands and reports progress through
 * POST /api/v1/companion/commands. Terminal states: `succeeded` (the
 * "completed" terminal), `failed`, `outcome_unknown`, `rejected`, plus the
 * server-side `expired`/`cancelled`. Terminal-state protection (Phase 9)
 * prevents a replayed report from reopening a closed lifecycle.
 */

import { z } from 'zod';
import { ValidationError, NotFoundError } from '@platform/core/errors';
import type { DatabaseAdapter } from '@platform/core/interfaces';
import { appendSyncEvent } from '@/lib/sync/outbox';

// ─── The catalogue ────────────────────────────────────────────────────────

/** Every command type the cloud may persist as a DeviceCommand row. */
export const DEVICE_COMMAND_TYPES = [
  // ── Shipped core (unchanged semantics) ──
  'refresh_printers',
  'pause',
  'resume',
  'cancel_job',
  'retry_job',
  'test_print',
  'diagnostics',
  // ── Phase C.1 additions ──
  'rename_device',
  'rename_printer',
  'set_default_printer',
  'enable_printer',
  'disable_printer',
  'apply_printer_settings',
  'restart_sync',
  'refresh_cloud_connection',
  'restart_application',
] as const;

export type DeviceCommandType = (typeof DEVICE_COMMAND_TYPES)[number];

/**
 * Command types whose payload addresses a specific Printer row. The device
 * poll (companion/commands) attaches the printer's desired-config block to
 * these payloads so a single pull carries everything needed to apply AND
 * acknowledge the configuration (see C.2 integration notes in that route).
 */
export const PRINTER_SCOPED_COMMAND_TYPES: ReadonlySet<string> = new Set([
  'rename_printer',
  'set_default_printer',
  'enable_printer',
  'disable_printer',
  'apply_printer_settings',
]);

/**
 * Per-type payload schemas. `strict()` everywhere: an unknown payload field
 * is a client bug (or a probing attempt) — fail closed with 400 rather than
 * silently forwarding junk to a device that executes it.
 *
 * The shipped core types keep their historical contract (payload validated
 * per command type by the COMPANION, the server only bounds the size) —
 * re-typing them now would break PrintEXE builds that send, e.g., extra
 * test_print hints. They are deliberately absent from this map and fall
 * through to the size-bounded passthrough in `validateCommandPayload`.
 */
const PAYLOAD_SCHEMAS: Partial<Record<DeviceCommandType, z.ZodTypeAny>> = {
  /**
   * rename_device — the shopkeeper renames the device from the web.
   *
   * Emission semantics: PrintAgent.agentName is updated at EMISSION (the
   * cloud is the source of truth for the human-readable label; the device
   * mirrors it locally). Idempotent by nature (a rename to the same value is
   * a no-op). Expiry: standard 5–10 min TTL. Authorization: owner/staff
   * (dashboard) or console operator tier. Audit: `device.update` with
   * before/after + the command id. Terminal states: succeeded | failed |
   * outcome_unknown (companion-side rename of its local label).
   */
  rename_device: z
    .object({ name: z.string().trim().min(2).max(120) })
    .strict(),

  /**
   * rename_printer — display-name change for a specific printer.
   *
   * Emission semantics: Printer.displayName updates at EMISSION and a
   * `printer.config_changed` sync event (change:'renamed') fans out so
   * connected dashboards/devices re-render. Terminal states: succeeded |
   * failed | outcome_unknown.
   */
  rename_printer: z
    .object({
      printerId: z.string().min(1),
      displayName: z.string().trim().min(2).max(200),
    })
    .strict(),

  /**
   * set_default_printer — route new jobs of a purpose to this printer.
   *
   * Emission semantics: the chosen printer's isDefaultColor/isDefaultBw
   * flag is set and the SAME flag cleared on every other printer of the
   * shop for that purpose (exactly-one-default invariant); a
   * `printer.config_changed` event fans out. Idempotency: re-sending the
   * same purpose+printer converges (clears a no-op). Terminal states:
   * succeeded | failed | outcome_unknown.
   */
  set_default_printer: z
    .object({
      purpose: z.enum(['color', 'bw']),
      printerId: z.string().min(1),
    })
    .strict(),

  /**
   * enable_printer / disable_printer — flip the shopkeeper-controlled
   * Printer.enabled routing flag (job routing stops/starts on this
   * printer). These commands originate ONLY from authorized shopkeeper /
   * console surfaces (owner/staff JWT or console operator tier) — the
   * allowlist cannot be reached by devices or customers, so a device-side
   * "disable" can never be forged by a compromised companion payload.
   *
   * Emission semantics: Printer.enabled flips at EMISSION +
   * `printer.config_changed` fans out. (The device-side /shop/printers/sync
   * path NEVER clobbers `enabled` — that rule predates Phase C.)
   * Terminal states: succeeded | failed | outcome_unknown.
   */
  enable_printer: z.object({ printerId: z.string().min(1) }).strict(),
  disable_printer: z.object({ printerId: z.string().min(1) }).strict(),

  /**
   * apply_printer_settings — push a settings blob to a printer (desired
   * config, C.2).
   *
   * Emission semantics: Printer.desiredConfig is stored and
   * desiredConfigRev bumped (monotonic, (null → 1)); a
   * `printer.config_changed` event (change:'settings_applied') fans out
   * carrying the new revision + settings so delta-sync devices get the
   * payload without a full snapshot. The command payload delivered to the
   * device carries the desired-config block (see companion/commands) and
   * the device acknowledges via POST /api/v1/agents/config/ack — a
   * server-accepted command NEVER implies applied configuration.
   * Idempotency: each emission is a new revision (last-writer-wins);
   * same-settings re-sends still bump the rev so ack state stays truthful.
   * Terminal states: succeeded | failed | outcome_unknown. A failed
   * application is reported via config/ack (applied:false) AND must not
   * clear the desired config.
   */
  apply_printer_settings: z
    .object({
      printerId: z.string().min(1),
      settings: z
        .record(z.string(), z.unknown())
        // Same bound as the shipped command-payload guard (§11 hardening):
        // commands are small control messages, stored verbatim in the
        // device's local queue and mirrored into the sync outbox.
        .refine((v) => Buffer.byteLength(JSON.stringify(v)) <= 16384, {
          message: 'Printer settings must serialize to at most 16 KB.',
        }),
    })
    .strict(),

  /**
   * restart_sync — the device restarts its sync engine (local sync loop).
   *
   * Emission semantics: none (pure device-side self-healing). Terminal
   * states: succeeded | failed | outcome_unknown. If the device restarts
   * its sync loop in-place, the report arrives normally; if the loop crash
   * kills the poll cycle the command may expire server-side — expiry here
   * means "unconfirmed", not "failed".
   */
  restart_sync: z.object({}).strict(),

  /**
   * refresh_cloud_connection — the device re-establishes its realtime
   * socket + heartbeat (recovers from a half-open TCP/NAT timeout).
   *
   * Emission semantics: none. Terminal states: succeeded | failed |
   * outcome_unknown.
   */
  refresh_cloud_connection: z.object({}).strict(),

  /**
   * restart_application — HIGH-RISK: PrintEXE restarts ITSELF (the Windows
   * companion app). NEVER the OS, NEVER other processes.
   *
   * Guarded TWICE: (1) the sender UI must present a confirmation dialog
   * ("This will restart PrintEXE on the device. Continue?") and only then
   * emit with `confirm: true` — a literal(true) schema rejects omission,
   * false, and any other value with 400 (fail-closed); (2) the emission is
   * audited with the DISTINCT action `device.command.restart_application_sent`
   * so high-risk restarts are trivially greppable in the audit trail.
   *
   * Terminal-state caveat: the companion cannot report a terminal status
   * AFTER it exits — the expected terminal sequence is accepted/executing
   * then silence; the row expires server-side when the TTL lapses. For THIS
   * type, `expired` therefore means "restart was delivered, the device
   * never re-reported" — the definitive success signal is the device's
   * heartbeat/next poll after restart, not the command row.
   */
  restart_application: z.object({ confirm: z.literal(true) }).strict(),
};

/** Payload schemas that carry a printerId — used to enrich wire payloads. */
export type PrinterScopedPayload = {
  printerId: string;
  purpose?: 'color' | 'bw';
  displayName?: string;
  settings?: Record<string, unknown>;
};

/**
 * Validate an emission payload against the catalogue.
 *
 * Shipped core types (absent from PAYLOAD_SCHEMAS): passthrough — the
 * companion validates them per type, the server historically only bounds
 * the serialized size. Phase C types: strict schema, 400 on any mismatch.
 * `null` return = legacy passthrough accepted (caller applies its own size
 * bound); non-null = the parsed (trimmed/normalized) Phase C payload.
 */
export function validateCommandPayload(
  commandType: DeviceCommandType,
  payload: Record<string, unknown> | undefined,
): Record<string, unknown> | null {
  const schema = PAYLOAD_SCHEMAS[commandType];
  if (!schema) return null; // legacy type — companion-validated passthrough
  const parsed = schema.safeParse(payload ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path?.length ? String(issue.path[issue.path.length - 1]) : 'payload';
    throw new ValidationError(
      `${commandType}: ${field} ${issue?.message ?? 'failed payload validation'}`,
      { commandType, issues: parsed.error.issues },
    );
  }
  return parsed.data as Record<string, unknown>;
}

// ─── Emission-time side effects (cloud state) ─────────────────────────────

/** The printer columns the catalogue reads/writes (container-adapter rows). */
export interface PrinterConfigRow {
  id: string;
  shopId: string;
  agentId: string | null;
  systemName: string;
  displayName: string;
  enabled: boolean;
  isDefaultColor: boolean;
  isDefaultBw: boolean;
  desiredConfig: string | null;
  desiredConfigRev: number | null;
  configAckRev: number | null;
  configAckAt: Date | null;
}

/** The print-agent columns the catalogue writes for rename_device. */
export interface AgentNameRow {
  id: string;
  agentName: string | null;
}

/** Best-effort audit write — never throws (matches repos.audit.log). */
async function auditBestEffort(params: {
  db: DatabaseAdapter;
  shopId: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  ip: string | null;
}): Promise<void> {
  try {
    await params.db.insert('auditLog', {
      id: crypto.randomUUID(),
      shopId: params.shopId,
      userId: params.userId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      metadata: JSON.stringify(params.metadata),
      ip: params.ip,
      createdAt: new Date(),
    });
  } catch {
    // Swallow — auditing is best-effort (same discipline as every emitter).
  }
}

/**
 * Fan out a `printer.config_changed` sync event (Phase B.2 kind) so
 * connected dashboards and delta-sync devices re-render the printer. The
 * payload carries enough detail for a device to act without a refetch:
 * settings pushes include the full desired config + revision. Best-effort —
 * a not-yet-migrated outbox degrades to "dashboards refresh on next full
 * snapshot" (the call sites treat a throw as non-fatal after the state
 * change has committed).
 */
export async function emitPrinterConfigChanged(params: {
  shopId: string;
  printerId: string;
  change: string;
  extra?: Record<string, unknown>;
}): Promise<void> {
  await appendSyncEvent({
    shopId: params.shopId,
    kind: 'printer.config_changed',
    entityId: params.printerId,
    payload: { printerId: params.printerId, change: params.change, ...params.extra },
  });
}

/**
 * Apply the EMISSION-TIME semantics of a Phase C command: the cloud state
 * change that happens the moment the shopkeeper sends the command (the
 * device command row then tells the companion to mirror the change
 * locally; the command lifecycle tracks the device half).
 *
 * This is the "desired-config style" from 03-DEVICE-ARCHITECTURE §8: for
 * stateful changes the cloud records the desired state FIRST and lets the
 * sync/ack loop reconcile, instead of fire-and-forget commands. Shipped
 * core types and the pure device-side Phase C types (restart_sync,
 * refresh_cloud_connection, restart_application) have NO emission side
 * effect — this function is a no-op for them.
 *
 * Every state change is audited with the action string the console already
 * uses for the same mutation (`printer.update` / `device.update`) plus a
 * `viaCommand` marker, so the audit trail shows WHO changed WHAT through
 * WHICH command — the emission audit row (written by the route) remains the
 * record of the command itself.
 *
 * The caller SHOULD run this inside the same transaction that inserts the
 * DeviceCommand row (the dashboard route does) so the state change and the
 * command are atomic: a lost idempotency race rolls both back together.
 *
 * @returns the WIRE payload to persist on the DeviceCommand row — the
 * validated caller payload, enriched for printer-scoped types with the
 * stable machine identifiers the companion needs (systemName etc., see
 * enrichPrinterCommandPayload).
 */
export async function applyCommandEmissionSideEffects(params: {
  db: DatabaseAdapter;
  shopId: string;
  /** The device the command is addressed to (rename target / command row). */
  agentId: string;
  commandType: DeviceCommandType;
  /** The VALIDATED payload (output of validateCommandPayload). */
  payload: Record<string, unknown>;
  /** Initiator — audited. `null` for system-initiated emissions. */
  userId: string | null;
  ip: string | null;
}): Promise<Record<string, unknown>> {
  const { db, shopId, agentId, commandType, payload, userId, ip } = params;

  switch (commandType) {
    case 'rename_device': {
      const name = payload.name as string;
      const agent = await db.findOne<AgentNameRow>('printAgent', { id: agentId, shopId });
      if (!agent) throw new NotFoundError('Device not found in your shop.');
      if (agent.agentName !== name) {
        await db.update('printAgent', { id: agentId }, { agentName: name, updatedAt: new Date() });
        await auditBestEffort({
          db, shopId, userId,
          action: 'device.update',
          entityType: 'PrintAgent',
          entityId: agentId,
          metadata: {
            agentName: { from: agent.agentName ?? null, to: name },
            viaCommand: 'rename_device',
          },
          ip,
        });
      }
      return { ...payload };
    }

    case 'rename_printer': {
      const printer = await requirePrinter(db, shopId, payload.printerId as string, agentId);
      const displayName = payload.displayName as string;
      if (printer.displayName !== displayName) {
        await db.update('printer', { id: printer.id }, { displayName, updatedAt: new Date() });
      }
      await emitPrinterConfigChanged({
        shopId,
        printerId: printer.id,
        change: 'renamed',
        extra: { from: printer.displayName, to: displayName },
      });
      await auditPrinterUpdate(db, shopId, userId, printer, ip, {
        changes: [`renamed to "${displayName}"`],
        viaCommand: 'rename_printer',
      });
      return enrichPrinterCommandPayload(commandType, printer, payload);
    }

    case 'set_default_printer': {
      const purpose = payload.purpose as 'color' | 'bw';
      const printer = await requirePrinter(db, shopId, payload.printerId as string, agentId);
      const flag = purpose === 'color' ? 'isDefaultColor' : 'isDefaultBw';
      if (printer[flag] !== true) {
        // Exactly-one-default: clear the flag on every other printer of the
        // shop for this purpose, then set it on the chosen one. Re-sending
        // the same purpose+printer converges to the same state (idempotent).
        await db.update('printer', { shopId, [flag]: true }, { [flag]: false, updatedAt: new Date() });
        await db.update('printer', { id: printer.id }, { [flag]: true, updatedAt: new Date() });
      }
      await emitPrinterConfigChanged({
        shopId,
        printerId: printer.id,
        change: purpose === 'color' ? 'default_color_changed' : 'default_bw_changed',
        extra: { purpose, systemName: printer.systemName },
      });
      await auditPrinterUpdate(db, shopId, userId, printer, ip, {
        changes: [`set as default ${purpose === 'color' ? 'color' : 'B&W'}`],
        viaCommand: 'set_default_printer',
      });
      return enrichPrinterCommandPayload(commandType, printer, payload);
    }

    case 'enable_printer':
    case 'disable_printer': {
      const printer = await requirePrinter(db, shopId, payload.printerId as string, agentId);
      const enabled = commandType === 'enable_printer';
      if (printer.enabled !== enabled) {
        await db.update('printer', { id: printer.id }, { enabled, updatedAt: new Date() });
      }
      await emitPrinterConfigChanged({
        shopId,
        printerId: printer.id,
        change: enabled ? 'enabled' : 'disabled',
        extra: { systemName: printer.systemName },
      });
      await auditPrinterUpdate(db, shopId, userId, printer, ip, {
        changes: [enabled ? 'enabled' : 'disabled'],
        viaCommand: commandType,
      });
      return enrichPrinterCommandPayload(commandType, printer, payload);
    }

    case 'apply_printer_settings': {
      const printer = await requirePrinter(db, shopId, payload.printerId as string, agentId);
      const settings = payload.settings as Record<string, unknown>;
      // Monotonic revision: NULL (never pushed) seeds at 1. The bump happens
      // at EMISSION, before the device row exists — a device polling later
      // always sees desiredConfigRev >= the revision this command describes.
      const nextRev = (printer.desiredConfigRev ?? 0) + 1;
      await db.update('printer', { id: printer.id }, {
        desiredConfig: JSON.stringify(settings),
        desiredConfigRev: nextRev,
        updatedAt: new Date(),
      });
      await emitPrinterConfigChanged({
        shopId,
        printerId: printer.id,
        change: 'settings_applied',
        // The event payload carries the full desired config so delta-sync
        // devices can apply it without falling back to a full snapshot.
        extra: { desiredConfig: settings, desiredConfigRev: nextRev },
      });
      await auditPrinterUpdate(db, shopId, userId, printer, ip, {
        changes: [`settings pushed at revision ${nextRev}`],
        viaCommand: 'apply_printer_settings',
        desiredConfigRev: nextRev,
      });
      return enrichPrinterCommandPayload(commandType, printer, payload);
    }

    // Pure device-side self-healing commands — no cloud state to change.
    // restart_application additionally passed its confirm gate in the
    // payload schema before this function ran.
    case 'restart_sync':
    case 'refresh_cloud_connection':
    case 'restart_application':
    // Shipped core types — historically no emission side effects.
    case 'refresh_printers':
    case 'pause':
    case 'resume':
    case 'cancel_job':
    case 'retry_job':
    case 'test_print':
    case 'diagnostics':
      return { ...payload };
  }
}

/** Tenant-scoped printer lookup — 404 for cross-shop/missing ids (no
 *  existence leak; the dashboard already uses this convention).
 *
 *  When `agentId` is provided (dashboard emission path) the printer must
 *  belong to THAT device: the DeviceCommand row is addressed to a single
 *  agent, and a command asking device A to rename device B's printer could
 *  never execute — fail closed with 400 instead of queueing a doomed row.
 *  (The console printer route enqueues to the printer's OWN agent for the
 *  same reason and therefore bypasses this check.) */
async function requirePrinter(
  db: DatabaseAdapter,
  shopId: string,
  printerId: unknown,
  agentId?: string,
): Promise<PrinterConfigRow> {
  if (typeof printerId !== 'string' || !printerId) {
    throw new ValidationError('A printerId is required for this command.');
  }
  const printer = await db.findOne<PrinterConfigRow>('printer', { id: printerId, shopId });
  if (!printer) throw new NotFoundError('Printer not found in your shop.');
  if (agentId !== undefined && printer.agentId !== agentId) {
    throw new ValidationError(
      'This printer is not attached to the selected device — send the command from the device that owns the printer.',
      { printerId, printerAgentId: printer.agentId, commandAgentId: agentId },
    );
  }
  return printer;
}

async function auditPrinterUpdate(
  db: DatabaseAdapter,
  shopId: string,
  userId: string | null,
  printer: PrinterConfigRow,
  ip: string | null,
  metadata: Record<string, unknown>,
): Promise<void> {
  await auditBestEffort({
    db,
    shopId,
    userId,
    action: 'printer.update',
    entityType: 'Printer',
    entityId: printer.id,
    metadata: { printer: printer.systemName, ...metadata },
    ip,
  });
}

/**
 * Build the wire payload persisted on the DeviceCommand row for a
 * printer-scoped Phase C command: the validated caller payload plus the
 * stable machine identifiers the companion needs to resolve the printer
 * locally (systemName — the Windows queue name — and the owning agentId).
 *
 * For set_default_printer a legacy `scope: 'BW'|'COLOR'` alias is included
 * alongside `purpose` because the pre-Phase-C console emitter shipped that
 * shape and older PrintEXE parsers may still read it (additive wire field;
 * new parsers prefer `purpose`).
 */
export function enrichPrinterCommandPayload(
  commandType: DeviceCommandType,
  printer: Pick<PrinterConfigRow, 'id' | 'systemName' | 'agentId'>,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const enriched: Record<string, unknown> = {
    ...payload,
    printerId: printer.id,
    systemName: printer.systemName,
    agentId: printer.agentId,
  };
  if (commandType === 'set_default_printer' && payload.purpose === 'color') {
    enriched.scope = 'COLOR';
  } else if (commandType === 'set_default_printer') {
    enriched.scope = 'BW';
  }
  return enriched;
}
