import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError, ValidationError } from '@platform/core/errors';
import { shopChannel } from '@platform/core/interfaces';
import {
  DEVICE_COMMAND_TYPES,
  validateCommandPayload,
  applyCommandEmissionSideEffects,
} from '@/lib/commands/catalogue';

/**
 * POST /api/v1/shops/me/devices/:deviceId/commands — owner/staff.
 *
 * Sends a remote command to a PrintEXE companion device. The command is
 * persisted with status='requested' + a 5-minute TTL; the companion picks it
 * up on its next GET /api/v1/companion/commands poll and reports the result
 * via POST /api/v1/companion/commands.
 *
 * Body: { commandType, payload?, idempotencyKey? }
 *
 *   - commandType MUST be in the catalogue allowlist
 *     (src/lib/commands/catalogue.ts — the shipped 7-type core plus the
 *     Phase C remote-management types). Per-type payload schemas, emission
 *     semantics, audit actions and terminal-state contracts are documented
 *     on each catalogue entry.
 *   - payload: for Phase C types it is validated server-side against the
 *     type's strict zod schema (fail-closed); the shipped core types keep
 *     their historical contract (an arbitrary JSON object bounded to 16 KB,
 *     validated per command type by the companion).
 *   - idempotencyKey: if provided and a command with that key already exists,
 *     the existing command is returned unchanged (idempotent retry). If
 *     omitted, a fresh UUID is minted.
 *
 * Phase C: for stateful types (rename_printer, set_default_printer,
 * enable/disable_printer, apply_printer_settings, rename_device) the CLOUD
 * state change is applied at emission, in the SAME transaction that inserts
 * the command row (desired-config style — 03-DEVICE-ARCHITECTURE §8), and a
 * `printer.config_changed` sync event fans out. restart_application is the
 * one HIGH-RISK type: it requires payload `{ confirm: true }` from the
 * sender's confirmation dialog and is audited under the DISTINCT action
 * `device.command.restart_application_sent`.
 */

const ALLOWED_COMMAND_TYPES = DEVICE_COMMAND_TYPES;

const SendCommandSchema = z.object({
  commandType: z.enum(ALLOWED_COMMAND_TYPES),
  payload: z
    .record(z.string(), z.unknown())
    .optional()
    // Phase 2 §11 hardening: bound the serialized payload (commands are small
    // control messages; the device stores them verbatim in its local queue).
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

export const POST = withAuth(async (req, ctx, principal) => {
  if (!principal.shopId) throw new NotFoundError('Device not found in your shop.');
  const { deviceId } = await ctx.params;
  const shopId = principal.shopId;

  const body = SendCommandSchema.parse(await req.json().catch(() => ({} as unknown)));

  // Phase C.1: per-type payload validation. Catalogue types get their strict
  // zod schema; legacy types return null (companion-validated passthrough —
  // the 16 KB bound in SendCommandSchema is their server-side guard).
  const parsedPayload = validateCommandPayload(body.commandType, body.payload);

  // Phase C.1: HIGH-RISK gate — restart_application is meaningless without an
  // explicit confirmation from the sender UI. The zod literal(true) schema in
  // the catalogue already rejects omission/false; this re-check keeps the
  // failure message actionable at the route boundary.
  if (body.commandType === 'restart_application' && body.payload?.confirm !== true) {
    throw new ValidationError(
      'restart_application requires payload { confirm: true } — confirm the restart in the UI first.',
      { commandType: body.commandType },
    );
  }

  // Resolve the device (tenant-scoped) — 404 if it doesn't belong to this shop.
  const agent = await getContainer().db.findOne<{ id: string; name: string; isEnabled: boolean }>(
    'printAgent',
    { id: deviceId, shopId },
  );
  if (!agent) throw new NotFoundError('Device not found in your shop.');

  // A disabled device will not poll, so refuse to enqueue new commands —
  // otherwise the shopkeeper sees a command stuck in 'requested' forever.
  if (!agent.isEnabled) {
    throw new ValidationError(
      'Device is disabled. Enable it first to send commands.',
      { deviceId },
    );
  }

  const db = getContainer().db;
  const idempotencyKey = body.idempotencyKey ?? crypto.randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000); // 5-minute TTL

  // Phase 9 — server-side cancel_job safety. A job may be cancelled ONLY if
  // it has not reached a state where physical printing may have started.
  // Cancellable: 'queued' (not yet dispatched), 'dispatched' (claimed, lease
  // live, no spooler submission yet). NOT cancellable: 'printing' (spooler
  // submission in progress — paper may come out), 'completed', 'failed',
  // 'uncertain'/'needs_review' (outcome unknown — operator must resolve).
  // This mirrors the Phase 7 invariant: never silently act on a job whose
  // physical outcome is uncertain.
  if (body.commandType === 'cancel_job') {
    const jobId = (body.payload as { jobId?: string } | undefined)?.jobId;
    if (!jobId || typeof jobId !== 'string') {
      throw new ValidationError('cancel_job requires a payload.jobId.', { commandType: body.commandType });
    }
    const job = await db.findOne<{ id: string; status: string; shopId: string }>('printJob', { id: jobId });
    if (!job || job.shopId !== shopId) {
      // Tenant-scoped — 404 for cross-tenant or missing.
      throw new NotFoundError('Job not found in your shop.');
    }
    const CANCELLABLE = new Set(['queued', 'dispatched']);
    if (!CANCELLABLE.has(job.status)) {
      throw new ValidationError(
        `Job is '${job.status}' — cannot cancel a job that has reached or passed the spooler (physical outcome may have occurred). Use the operator-resolution endpoint for uncertain jobs.`,
        { jobId, jobStatus: job.status },
      );
    }
  }

  // Idempotency: if a command with this key already exists, return it as-is.
  // This makes a shopkeeper "Send test print" double-click safe. The
  // idempotencyKey column is UNIQUE so a concurrent insert would collide —
  // the second call lands here on re-read instead. NOTE: this check runs
  // BEFORE the Phase C side effects below, so an idempotent replay never
  // re-applies a state change (and never double-bumps desiredConfigRev).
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

  // Phase C: emission-time semantics + command insert in ONE transaction —
  // the cloud state change (e.g. desiredConfigRev bump, rename) and the
  // DeviceCommand row commit together or not at all. A unique-key race on
  // the insert (concurrent same-idempotency-key emission that slipped past
  // the check above) rolls the side effects back with it, so the retry lands
  // on the idempotent-replay path with a consistent state. The sync outbox
  // joins the ambient transaction (appendSyncEvent), preserving the
  // state+event atomicity invariant. Legacy types (no side effects) still
  // route through the same transaction — the insert alone benefits nothing
  // from being outside it, and one code path keeps the ordering guarantees
  // identical for every type.
  const row = await db.transaction(async () => {
    const wirePayload = await applyCommandEmissionSideEffects({
      db,
      shopId,
      agentId: agent.id,
      commandType: body.commandType,
      payload: (parsedPayload ?? body.payload ?? {}) as Record<string, unknown>,
      userId: principal.userId,
      ip: req.headers.get('x-forwarded-for'),
    });
    return db.insert<DeviceCommandRow>(
      'deviceCommand',
      {
        id: crypto.randomUUID(),
        shopId,
        agentId: agent.id,
        commandType: body.commandType,
        payload: JSON.stringify(wirePayload),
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
  });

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

  // Best-effort audit trail. restart_application carries a DISTINCT action
  // string so high-risk application restarts are greppable in the audit log
  // without parsing metadata (Phase C requirement).
  void db
    .insert('auditLog', {
      id: crypto.randomUUID(),
      shopId,
      userId: principal.userId,
      action:
        body.commandType === 'restart_application'
          ? 'device.command.restart_application_sent'
          : 'device.command.sent',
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
