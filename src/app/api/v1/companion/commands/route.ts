import { z } from 'zod';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError } from '@platform/core/errors';
import { PRINTER_SCOPED_COMMAND_TYPES } from '@/lib/commands/catalogue';

/**
 * Device command queue — the PrintEXE companion polls for commands issued by
 * the shopkeeper from the website (refresh_printers, pause, test_print, …)
 * and reports back the result of each.
 *
 *   GET  /api/v1/companion/commands        — pull pending commands
 *   POST /api/v1/companion/commands        — report a command's result
 *
 * Both are device-token-authed (`withDeviceAuth`). The agent identity is the
 * tenant scope — a companion can only ever see / mutate commands addressed to
 * its own PrintAgent row.
 *
 * ── Phase C.2: printer desired-config piggyback ──
 * PRINTER-SCOPED commands (rename_printer, set_default_printer,
 * enable/disable_printer, apply_printer_settings — see
 * src/lib/commands/catalogue.ts) get a `printerConfig` block attached to
 * their served payload at POLL time:
 *
 *   payload.printerConfig = {
 *     systemName, desiredConfig, desiredConfigRev, configAckRev }
 *
 * Integration choice (documented per the Phase C spec): attaching at poll
 * time rather than persisting the block at emission guarantees the device
 * sees the CURRENT desired config even when several pushes landed between
 * emission and poll — one pull then carries everything needed to apply AND
 * acknowledge the configuration via POST /api/v1/agents/config/ack, closing
 * the web→device→ack→web round-trip without an extra endpoint round-trip.
 * The full-snapshot path (companion/shop-snapshot's `printers` array) is the
 * reconciliation fallback for devices that missed the command (offline past
 * the TTL). Old clients ignore the extra payload field (additive wire
 * change, same pattern as every companion protocol addition).
 */

/** A device command row, as persisted in the deviceCommand table. */
interface DeviceCommandRow {
  id: string;
  shopId: string;
  agentId: string;
  commandType: string;
  payload: string; // JSON string
  status: string; // requested|delivered|accepted|executing|succeeded|failed|expired|cancelled
  initiatedBy: string;
  result: string | null; // JSON string
  idempotencyKey: string;
  expiresAt: Date;
  deliveredAt: Date | null;
  executedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Shape returned to the companion for each pending command. */
interface PendingCommandDto {
  commandId: string;
  commandType: string;
  payload: Record<string, unknown>;
  issuedAt: string;
  expiresAt: string;
}

/** Terminal + intermediate statuses the companion may report.
 *
 * Phase 3 addition: `outcome_unknown` — the companion reports this when a
 * command was executing but the process crashed/restarted before confirming
 * the side effect's result. The shopkeeper must manually resolve these —
 * the system must NEVER automatically re-execute or auto-fail them.
 *
 * Phase 9 addition: `rejected` — the companion reports this when it cannot
 * execute a command (unsupported command type for this agent kind, missing
 * printer, unsafe state). Distinct from `failed` (execution attempted and
 * errored) and `outcome_unknown` (crashed mid-execution). */
const REPORTABLE_STATUSES = [
  'delivered',
  'accepted',
  'executing',
  'succeeded',
  'failed',
  'outcome_unknown',
  'rejected',
] as const;

/**
 * Terminal statuses — once reached, the command's lifecycle is closed. A
 * subsequent status report for a terminal command is absorbed only if it is
 * the SAME status (idempotent replay); a DIFFERENT status is rejected with
 * 409 so a replayed/out-of-order report cannot move a terminal command back
 * to an intermediate state (e.g. 'succeeded' -> 'executing' would hide the
 * outcome from the shopkeeper).
 *
 * Phase 9 — terminal-state protection.
 */
const TERMINAL_STATUSES = new Set([
  'succeeded',
  'failed',
  'outcome_unknown',
  'rejected',
  'expired',
  'cancelled',
]);

const ReportSchema = z.object({
  commandId: z.string().min(1),
  status: z.enum(REPORTABLE_STATUSES),
  result: z.record(z.string(), z.unknown()).optional(),
});

/**
 * GET /api/v1/companion/commands — device-token-authed.
 *
 * Returns all commands for this device whose status is 'requested' and that
 * have not yet expired. Commands past their expiresAt are flipped to
 * 'expired' (best-effort) and excluded so the companion never acts on a
 * stale command.
 */
export const GET = withDeviceAuth(async (_req, _ctx, { agent }) => {
  const db = getContainer().db;
  const rows = await db.findMany<DeviceCommandRow>(
    'deviceCommand',
    { agentId: agent.id, status: 'requested' },
    { order: ['createdAt', 'asc'], limit: 50 },
  );

  const now = Date.now();
  const pending: PendingCommandDto[] = [];
  for (const row of rows) {
    if (row.expiresAt.getTime() < now) {
      // Best-effort expire — don't let stale commands linger in 'requested'.
      void db
        .update('deviceCommand', { id: row.id, status: 'requested' }, { status: 'expired' })
        .catch(() => {});
      continue;
    }
    pending.push({
      commandId: row.id,
      commandType: row.commandType,
      payload: await withPrinterConfig(agent.shopId, row.commandType, safeParse(row.payload)),
      issuedAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    });
  }

  // Mark the batch as delivered (best-effort) so the dashboard sees that the
  // companion received them. We only flip rows still in 'requested' to avoid
  // clobbering a concurrent status report from the companion itself.
  for (const p of pending) {
    void db
      .update(
        'deviceCommand',
        { id: p.commandId, status: 'requested' },
        { status: 'delivered', deliveredAt: new Date() },
      )
      .catch(() => {});
  }

  return ok({ agentId: agent.id, commands: pending });
});

/**
 * POST /api/v1/companion/commands — device-token-authed.
 *
 * Body: { commandId, status, result? }
 *
 * The companion reports the outcome (or an intermediate progress state) of a
 * command it pulled via GET. The command must belong to this device; a
 * cross-device commandId is rejected with 404 (not 403) to avoid leaking the
 * existence of commands addressed to other devices.
 */
export const POST = withDeviceAuth(async (req, _ctx, { agent }) => {
  const body = ReportSchema.parse(await req.json().catch(() => ({} as unknown)));
  const db = getContainer().db;

  const row = await db.findOne<DeviceCommandRow>('deviceCommand', {
    id: body.commandId,
    agentId: agent.id,
  });
  if (!row) {
    throw new NotFoundError('Command not found for this device.');
  }

  // The reported status is already validated by zod against the reportable
  // set (delivered|accepted|executing|succeeded|failed|outcome_unknown|rejected).
  // `outcome_unknown` and `rejected` are terminal — the companion crashed
  // during execution or cannot execute the command; they must NOT be
  // auto-retried.
  const isTerminal =
    body.status === 'succeeded' ||
    body.status === 'failed' ||
    body.status === 'outcome_unknown' ||
    body.status === 'rejected';

  // Phase 9 — terminal-state protection. If the command is ALREADY terminal,
  // absorb an identical-status report (idempotent replay) but reject a
  // different-status report with 409 so an out-of-order/replayed report
  // cannot resurrect an intermediate state on a closed lifecycle.
  if (TERMINAL_STATUSES.has(row.status)) {
    if (row.status === body.status) {
      return ok({
        commandId: row.id,
        status: row.status,
        updatedAt: row.updatedAt.toISOString(),
        idempotentReplay: true,
        reason: `command already terminal ('${row.status}') — duplicate report absorbed`,
      });
    }
    return ok({
      commandId: row.id,
      status: row.status,
      updatedAt: row.updatedAt.toISOString(),
      skipped: true,
      reason: `command is terminal ('${row.status}') — cannot transition to '${body.status}' (lifecycle closed; outcome preserved)`,
    });
  }

  const patch: Partial<DeviceCommandRow> = {
    status: body.status,
    result: body.result ? JSON.stringify(body.result) : row.result,
    updatedAt: new Date(),
  };
  if (isTerminal && !row.executedAt) {
    patch.executedAt = new Date();
  }

  await db.update('deviceCommand', { id: row.id }, patch);

  return ok({ commandId: row.id, status: body.status, updatedAt: patch.updatedAt!.toISOString() });
});

/** Parse a JSON payload column defensively; `{}` on null/garbage. */
function safeParse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The printer columns the desired-config piggyback reads. */
interface PrinterConfigRow {
  id: string;
  systemName: string;
  desiredConfig: string | null;
  desiredConfigRev: number | null;
  configAckRev: number | null;
}

/**
 * Phase C.2 — attach the printer's desired-config block to a printer-scoped
 * command payload (see the module header for the integration rationale).
 * Best-effort per command: an unresolvable/foreign printerId leaves the
 * payload untouched (the command still executes; the device falls back to
 * the snapshot printers array for config). Attach for known printer-scoped
 * types, and for UNKNOWN types (a future catalogue entry this server build
 * doesn't know) whose payload carries a printerId — forward-compatible: a
 * newer command type that addresses a printer still gets its config block.
 */
const CORE_NON_PRINTER_TYPES = new Set([
  'refresh_printers', 'pause', 'resume', 'cancel_job', 'retry_job', 'test_print',
  'diagnostics', 'rename_device', 'restart_sync', 'refresh_cloud_connection',
  'restart_application',
]);

async function withPrinterConfig(
  shopId: string,
  commandType: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const printerId = typeof payload.printerId === 'string' ? payload.printerId : null;
  if (!printerId) return payload; // not printer-scoped (or malformed) — as-is
  if (!PRINTER_SCOPED_COMMAND_TYPES.has(commandType) && CORE_NON_PRINTER_TYPES.has(commandType)) {
    return payload; // known non-printer type that happens to carry a printerId
  }
  try {
    const printer = await getContainer().db.findOne<PrinterConfigRow>('printer', {
      id: printerId,
      shopId,
    });
    if (!printer) return payload;
    let desiredConfig: unknown = null;
    if (printer.desiredConfig) {
      try {
        desiredConfig = JSON.parse(printer.desiredConfig);
      } catch {
        desiredConfig = null; // corrupt blob — the ack loop will surface it
      }
    }
    return {
      ...payload,
      printerConfig: {
        systemName: printer.systemName,
        desiredConfig,
        desiredConfigRev: printer.desiredConfigRev ?? 0,
        configAckRev: printer.configAckRev ?? 0,
      },
    };
  } catch {
    return payload; // best-effort — never block command delivery on this
  }
}
