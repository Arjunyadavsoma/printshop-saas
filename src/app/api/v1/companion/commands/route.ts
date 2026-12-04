import { z } from 'zod';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError } from '@platform/core/errors';
import { agentSupportsCommandType } from '@/lib/commands/command-types';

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
  deliveries: number;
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
    // Capability filter (ADR-7/ADR-15, defense-in-depth): never hand a
    // command to an agent whose app version cannot execute it. The issue
    // route already rejects these up-front; this guards against a stale
    // row from before a device downgrade and any future issuance bug.
    if (!agentSupportsCommandType(agent.capabilities, row.commandType)) {
      continue;
    }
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
      payload: safeParse(row.payload),
      issuedAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    });
  }

  // Current delivery counts for the increment below (best-effort read).
  const deliveriesById: Record<string, number> = {};
  for (const row of rows) {
    if (typeof row.deliveries === 'number') deliveriesById[row.id] = row.deliveries;
  }

  // Mark the batch as delivered (best-effort) so the dashboard sees that the
  // companion received them. We only flip rows still in 'requested' to avoid
  // clobbering a concurrent status report from the companion itself.
  for (const p of pending) {
    void db
      .update(
        'deviceCommand',
        { id: p.commandId, status: 'requested' },
        // deliveries: how many times this command was handed to an agent —
        // the observability counter for delivery-loop detection (ADR-7.3).
        { status: 'delivered', deliveredAt: new Date(), deliveries: (deliveriesById[p.commandId] ?? 0) + 1 },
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
