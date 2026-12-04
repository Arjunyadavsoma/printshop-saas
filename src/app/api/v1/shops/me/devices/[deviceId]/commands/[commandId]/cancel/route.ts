import { withAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError, ValidationError } from '@platform/core/errors';
import { TERMINAL_COMMAND_STATUSES } from '@/lib/commands/command-types';

/**
 * POST /api/v1/shops/me/devices/:deviceId/commands/:commandId/cancel — owner/staff.
 *
 * Cancels a command that has not reached a terminal state (ADR-7.4 — the
 * prior program had no shopkeeper-facing cancellation; a mis-issued command
 * could only expire).
 *
 * Semantics:
 *   - Terminal commands (succeeded/failed/outcome_unknown/rejected/expired/
 *     cancelled) cannot be cancelled — their lifecycle is closed and their
 *     outcome is preserved (same protection as the report POST).
 *   - A command already picked up by the device ('delivered'/'accepted'/
 *     'executing') is cancelled BEST-EFFORT: the row flips to 'cancelled',
 *     and the device observes the terminal state on its next report — the
 *     agent's DurableCommandStore never re-executes a command the server
 *     marked terminal, and an in-flight execution completes and reports into
 *     the closed lifecycle (absorbed/skipped, outcome recorded in the result
 *     of the cancel, not the command).
 *   - 'requested' commands are the primary use case: nobody picked them up,
 *     so cancellation is clean and immediate.
 */
interface DeviceCommandRow {
  id: string;
  shopId: string;
  agentId: string;
  commandType: string;
  status: string;
  updatedAt: Date;
}

export const POST = withAuth(async (_req, ctx, principal) => {
  if (!principal.shopId) throw new NotFoundError('Command not found in your shop.');
  const { deviceId, commandId } = await ctx.params;
  const shopId = principal.shopId;
  const db = getContainer().db;

  // Tenant-scoped resolution: the command must belong to this shop AND this
  // device. 404 for anything else (no cross-tenant existence oracle).
  const row = await db.findOne<DeviceCommandRow>('deviceCommand', {
    id: commandId,
    agentId: deviceId,
    shopId,
  });
  if (!row) throw new NotFoundError('Command not found for this device in your shop.');

  if (TERMINAL_COMMAND_STATUSES.has(row.status)) {
    throw new ValidationError(
      `Command is already '${row.status}' — its lifecycle is closed and the outcome is preserved. Terminal commands cannot be cancelled.`,
      { commandId, status: row.status },
    );
  }

  const now = new Date();
  await db.update('deviceCommand', { id: row.id }, { status: 'cancelled', updatedAt: now });

  // Best-effort audit.
  void db
    .insert('auditLog', {
      id: crypto.randomUUID(),
      shopId,
      userId: principal.userId,
      action: 'device.command.cancelled',
      entityType: 'DeviceCommand',
      entityId: row.id,
      metadata: JSON.stringify({ agentId: deviceId, commandType: row.commandType, priorStatus: row.status }),
      ip: null,
      createdAt: now,
    })
    .catch(() => {
      /* best-effort */
    });

  return ok({ commandId: row.id, status: 'cancelled', cancelledAt: now.toISOString() });
}, ['owner', 'staff']);
