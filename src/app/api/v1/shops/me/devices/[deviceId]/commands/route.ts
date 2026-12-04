import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError, ValidationError } from '@platform/core/errors';
import { shopChannel } from '@platform/core/interfaces';
import {
  ALLOWED_COMMAND_TYPES,
  validateCommandPayload,
  agentSupportsCommandType,
} from '@/lib/commands/command-types';

/**
 * POST /api/v1/shops/me/devices/:deviceId/commands — owner/staff.
 *
 * Sends a remote command to a PrintEXE companion device. The command is
 * persisted with status='requested' + a per-type TTL; the companion picks it
 * up on its next GET /api/v1/companion/commands poll and reports the result
 * via POST /api/v1/companion/commands.
 *
 * Body: { commandType, payload?, idempotencyKey? }
 *
 * Unified-device-control (ADR-7) hardening on top of the prior 7-type route:
 *   - 23-type allowlist from the shared registry (single source of truth).
 *   - SERVER-SIDE per-type payload validation (zod) — malformed payloads are
 *     rejected at issue time, never reach a device.
 *   - Capability gating: the 16 new types require the `commands.v2`
 *     capability; issuing one to an old agent fails fast with an actionable
 *     "update the app" error instead of a command that silently expires.
 *   - Tenant-scoped entity refs: printer/job payloads are resolved against
 *     THIS shop before the command is queued (cross-shop targets → 404).
 *   - Per-type TTL (read-only commands 2 min; the rest 5 min).
 */

const SendCommandSchema = z.object({
  commandType: z.enum(ALLOWED_COMMAND_TYPES as [string, ...string[]]),
  payload: z
    .record(z.string(), z.unknown())
    .optional()
    // Bound the serialized payload (commands are small control messages; the
    // device stores them verbatim in its local queue).
    .refine((v) => v === undefined || Buffer.byteLength(JSON.stringify(v)) <= 16384, {
      message: 'Command payload must serialize to at most 16 KB.',
    }),
  idempotencyKey: z.string().min(1).max(120).optional(),
});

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

interface AgentRow {
  id: string;
  name: string;
  isEnabled: boolean;
  capabilities: string | null;
}

export const POST = withAuth(async (req, ctx, principal) => {
  if (!principal.shopId) throw new NotFoundError('Device not found in your shop.');
  const { deviceId } = await ctx.params;
  const shopId = principal.shopId;

  const body = SendCommandSchema.parse(await req.json().catch(() => ({} as unknown)));

  // Resolve the device (tenant-scoped) — 404 if it doesn't belong to this shop.
  const agent = await getContainer().db.findOne<AgentRow>('printAgent', { id: deviceId, shopId });
  if (!agent) throw new NotFoundError('Device not found in your shop.');

  // A disabled device will not poll, so refuse to enqueue new commands —
  // otherwise the shopkeeper sees a command stuck in 'requested' forever.
  if (!agent.isEnabled) {
    throw new ValidationError('Device is disabled. Enable it first to send commands.', { deviceId });
  }

  // ── Capability gate (ADR-7/ADR-15): fail fast with an actionable error
  // when the device's app version cannot execute this command type. ──
  if (!agentSupportsCommandType(agent.capabilities, body.commandType)) {
    throw new ValidationError(
      `This device's PrintEXE version does not support the '${body.commandType}' command yet. ` +
        'Update the PrintEXE app on that computer, then try again.',
      { deviceId, commandType: body.commandType, requiresCapability: 'commands.v2' },
    );
  }

  // ── Per-type server-side payload validation (ADR-7.2). Throws zod errors →
  // 400 with field details; never persisted unvalidated. ──
  const validatedPayload = validateCommandPayload(body.commandType, body.payload ?? {});

  // ── Tenant-scoped entity checks (generalized from the Phase-9 cancel_job
  // guard): a command may only target printers/jobs of THIS shop. ──
  const { COMMAND_TYPES } = await import('@/lib/commands/command-types');
  const def = COMMAND_TYPES[body.commandType as keyof typeof COMMAND_TYPES];
  if (def.entityRef === 'job' || body.commandType === 'cancel_job' || body.commandType === 'retry_job') {
    const jobId = (validatedPayload as { jobId?: string }).jobId;
    if (!jobId) throw new ValidationError('This command requires a payload.jobId.', { commandType: body.commandType });
    const job = await getContainer().db.findOne<{ id: string; status: string; shopId: string }>('printJob', { id: jobId });
    if (!job || job.shopId !== shopId) {
      // Tenant-scoped — 404 for cross-tenant or missing.
      throw new NotFoundError('Job not found in your shop.');
    }
    if (body.commandType === 'cancel_job') {
      // Server-side cancel_job safety (Phase 9, preserved): cancellable ONLY
      // pre-spooler — never 'printing' (paper may come out), never terminal,
      // never uncertain (operator must resolve).
      const CANCELLABLE = new Set(['queued', 'dispatched']);
      if (!CANCELLABLE.has(job.status)) {
        throw new ValidationError(
          `Job is '${job.status}' — cannot cancel a job that has reached or passed the spooler (physical outcome may have occurred). Use the operator-resolution endpoint for uncertain jobs.`,
          { jobId, jobStatus: job.status },
        );
      }
    }
    if (body.commandType === 'retry_job') {
      // Only FAILED jobs may be retried — never uncertain/needs_review
      // (physical outcome unknown) and never terminal-success.
      const RETRYABLE = new Set(['failed']);
      if (!RETRYABLE.has(job.status)) {
        throw new ValidationError(
          `Job is '${job.status}' — only failed jobs can be retried. Uncertain jobs must be resolved by an operator.`,
          { jobId, jobStatus: job.status },
        );
      }
    }
  }
  if (def.entityRef === 'printer') {
    const printerId = (validatedPayload as { printerId?: string }).printerId;
    if (!printerId) throw new ValidationError('This command requires a payload.printerId.', { commandType: body.commandType });
    const printer = await getContainer().db.findOne<{ id: string; shopId: string; agentId: string | null; systemName: string }>('printer', { id: printerId });
    if (!printer || printer.shopId !== shopId) {
      throw new NotFoundError('Printer not found in your shop.');
    }
    // A printer-scoped command must target the printer OF THIS DEVICE — the
    // dashboard groups printers per device, and a cross-device printerId is
    // always a client bug or tampering.
    if (printer.agentId && printer.agentId !== agent.id) {
      throw new ValidationError(
        'That printer belongs to a different device. Send the command to the device that owns the printer.',
        { printerId, ownerDeviceId: printer.agentId, commandDeviceId: agent.id },
      );
    }
    // Enrich the payload with the Windows queue name (systemName) so the
    // agent can resolve the printer locally — it knows printers by name,
    // not by the SaaS UUID (which only the server assigns).
    validatedPayload.systemName = printer.systemName;
  }
  // get_printer_status carries an OPTIONAL printerId — check it only when present.
  if (body.commandType === 'get_printer_status') {
    const printerId = (validatedPayload as { printerId?: string }).printerId;
    if (printerId) {
      const printer = await getContainer().db.findOne<{ id: string; shopId: string }>('printer', { id: printerId });
      if (!printer || printer.shopId !== shopId) throw new NotFoundError('Printer not found in your shop.');
    }
  }

  const db = getContainer().db;
  const idempotencyKey = body.idempotencyKey ?? crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + def.ttlSeconds * 1000);
  const payloadJson = JSON.stringify(validatedPayload);

  // Idempotency: if a command with this key already exists, return it as-is.
  // This makes a shopkeeper "Send test print" double-click safe. The
  // idempotencyKey column is UNIQUE so a concurrent insert would collide —
  // the second call lands here on re-read instead.
  const existing = await db.findOne<DeviceCommandRow>('deviceCommand', { idempotencyKey });
  if (existing) {
    return ok({
      commandId: existing.id,
      commandType: existing.commandType,
      status: existing.status,
      payload: safeParse(existing.payload),
      idempotencyKey: existing.idempotencyKey,
      expiresAt: existing.expiresAt.toISOString(),
      createdAt: existing.createdAt.toISOString(),
      idempotentReplay: true,
    });
  }

  const row = await db.insert<DeviceCommandRow>(
    'deviceCommand',
    {
      id: crypto.randomUUID(),
      shopId,
      agentId: agent.id,
      commandType: body.commandType,
      payload: payloadJson,
      status: 'requested',
      initiatedBy: principal.userId,
      result: null,
      idempotencyKey,
      expiresAt,
      deliveredAt: null,
      executedAt: null,
      createdAt: now,
      updatedAt: now,
    },
  );

  // Realtime nudge — the companion may be connected via a long-poll; a push
  // lets it wake immediately instead of waiting for the next poll tick.
  void getContainer().realtime
    .publish(shopChannel(shopId), 'device.command.issued', {
      agentId: agent.id,
      commandId: row.id,
      commandType: row.commandType,
    })
    .catch(() => {
      /* best-effort */
    });

  // Best-effort audit trail.
  void db
    .insert('auditLog', {
      id: crypto.randomUUID(),
      shopId,
      userId: principal.userId,
      action: 'device.command.sent',
      entityType: 'DeviceCommand',
      entityId: row.id,
      metadata: JSON.stringify({
        agentId: agent.id,
        commandType: row.commandType,
        idempotencyKey,
      }),
      ip: req.headers.get('x-forwarded-for') || null,
      createdAt: now,
    })
    .catch(() => {
      /* best-effort */
    });

  return ok({
    commandId: row.id,
    commandType: row.commandType,
    status: row.status,
    payload: safeParse(row.payload),
    idempotencyKey: row.idempotencyKey,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    idempotentReplay: false,
  });
}, ['owner', 'staff']);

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
