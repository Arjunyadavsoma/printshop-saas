import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError, ValidationError } from '@platform/core/errors';

/**
 * PUT /api/v1/shops/me/devices/:deviceId/config — owner/staff.
 *
 * Authors the DEVICE-level desired configuration (ADR-10): a small validated
 * JSON document the device reconciles toward and acks via
 * POST /companion/device-config/ack. Version bumps monotonically; the agent
 * rejects versions below what it already applied (stale-config guard).
 *
 * Per-printer desired state lives on the Printer rows (see
 * /shops/me/printers/:id PATCH) — this route is device-scope only:
 *   { acceptNewJobs?: boolean, defaultPrinterId?: string|null, processingPrefs?: {...} }
 */
const DesiredSchema = z
  .object({
    acceptNewJobs: z.boolean().optional(),
    defaultPrinterId: z.string().min(8).max(64).nullable().optional(),
    processingPrefs: z
      .object({
        /** Max concurrent local print executions. */
        maxConcurrentJobs: z.number().int().min(1).max(10).optional(),
        /** Hold jobs larger than N pages for manual release. */
        holdThresholdPages: z.number().int().min(1).max(10000).nullable().optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Set at least one field.' });

interface ConfigStateRow {
  id: string;
  agentId: string;
  version: number;
  desired: string;
  desiredBy: string | null;
  desiredAt: Date | null;
  appliedVersion: number;
}

export const PUT = withAuth(async (req, ctx, principal) => {
  if (!principal.shopId) throw new ValidationError('No shop scope on this token.');
  const { deviceId } = await ctx.params;
  const shopId = principal.shopId;
  const db = getContainer().db;

  // Tenant-scoped device resolution + capability gate (desired-state needs
  // the commands.v2 agent to reconcile it).
  const agent = await db.findOne<{ id: string; capabilities: string | null; isEnabled: boolean }>(
    'printAgent', { id: deviceId, shopId },
  );
  if (!agent) throw new NotFoundError('Device not found in your shop.');
  let caps: unknown = [];
  try { caps = agent.capabilities ? JSON.parse(agent.capabilities) : []; } catch { caps = []; }
  if (!Array.isArray(caps) || !caps.includes('commands.v2')) {
    throw new ValidationError(
      "This device runs an older PrintEXE that does not support remote configuration. Update the app on that computer first.",
    );
  }

  const body = DesiredSchema.parse(await req.json().catch(() => ({} as unknown)));

  // defaultPrinterId (when set) must be one of THIS shop's printers — and to
  // avoid cross-device confusion, one owned by THIS device when it has one.
  if (body.defaultPrinterId) {
    const printer = await db.findOne<{ id: string; shopId: string; agentId: string | null }>(
      'printer', { id: body.defaultPrinterId },
    );
    if (!printer || printer.shopId !== shopId) throw new NotFoundError('Printer not found in your shop.');
    if (printer.agentId && printer.agentId !== deviceId) {
      throw new ValidationError('That printer belongs to a different device.');
    }
  }

  // Merge with existing desired state; bump version monotonically.
  const existing = await db.findOne<ConfigStateRow>('deviceConfigState', { agentId: deviceId });
  const current = safeParse(existing?.desired ?? null);
  const merged = { ...current, ...body };
  const newVersion = (existing?.version ?? 0) + 1;
  const now = new Date();

  if (existing) {
    await db.update('deviceConfigState', { agentId: deviceId }, {
      version: newVersion,
      desired: JSON.stringify(merged),
      desiredBy: principal.userId,
      desiredAt: now,
      updatedAt: now,
    });
  } else {
    await db.insert('deviceConfigState', {
      id: crypto.randomUUID(),
      agentId: deviceId,
      version: newVersion,
      desired: JSON.stringify(merged),
      desiredBy: principal.userId,
      desiredAt: now,
      appliedVersion: 0,
      appliedAt: null,
      applyError: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  void db.insert('auditLog', {
    id: crypto.randomUUID(), shopId, userId: principal.userId,
    action: 'device.config.desired_updated', entityType: 'PrintAgent', entityId: deviceId,
    metadata: JSON.stringify({ version: newVersion, fields: Object.keys(body) }),
    ip: null, createdAt: now,
  }).catch(() => {});

  return ok({ deviceId, version: newVersion, desired: merged });
}, ['owner', 'staff']);

function safeParse(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
