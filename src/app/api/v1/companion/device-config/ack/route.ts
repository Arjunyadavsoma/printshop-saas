import { z } from 'zod';
import { withDeviceAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError } from '@platform/core/errors';

/**
 * POST /api/v1/companion/device-config/ack — device-token-authed.
 *
 * The agent reports which desired-configuration version it has APPLIED
 * (ADR-10). Acks are monotonic: a lower appliedVersion than the stored one
 * is absorbed (idempotent replay / out-of-order report), never regresses.
 * `applyError` optionally carries a structured failure reason for the
 * version being acked (the dashboard surfaces it).
 *
 * Per-printer desired-states do not need individual ack records: the agent
 * reports them through command results (apply_printer_configuration) and
 * printer sync; this endpoint acks the DEVICE-level config version.
 */
const AckSchema = z.object({
  appliedVersion: z.number().int().min(0),
  applyError: z.string().max(2000).nullable().optional(),
});

interface ConfigStateRow {
  agentId: string;
  version: number;
  appliedVersion: number;
  appliedAt: Date | null;
}

export const POST = withDeviceAuth(async (req, _ctx, { agent }) => {
  const body = AckSchema.parse(await req.json().catch(() => ({} as unknown)));
  const db = getContainer().db;

  const state = await db.findOne<ConfigStateRow>('deviceConfigState', { agentId: agent.id });
  if (!state) {
    // No config row: the agent may still ack version 0 (nothing configured).
    if (body.appliedVersion === 0) {
      await db.insert('deviceConfigState', {
        id: crypto.randomUUID(),
        agentId: agent.id,
        version: 0,
        desired: '{}',
        desiredBy: null,
        desiredAt: null,
        appliedVersion: 0,
        appliedAt: new Date(),
        applyError: body.applyError ?? null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return ok({ agentId: agent.id, appliedVersion: 0, ackedAt: new Date().toISOString() });
    }
    throw new NotFoundError('No device configuration exists to acknowledge.');
  }

  // Monotonic ack: never regress the applied version.
  const newApplied = Math.max(state.appliedVersion, body.appliedVersion);
  const now = new Date();
  await db.update('deviceConfigState', { agentId: agent.id }, {
    appliedVersion: newApplied,
    appliedAt: now,
    applyError: body.applyError ?? null,
    updatedAt: now,
  });

  return ok({
    agentId: agent.id,
    appliedVersion: newApplied,
    regressed: newApplied !== body.appliedVersion && body.appliedVersion < state.appliedVersion,
    ackedAt: now.toISOString(),
  });
});
