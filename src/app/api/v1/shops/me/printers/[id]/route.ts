import { z } from 'zod';
import { withAuth } from '@/lib/api/with-auth';
import { getContainer } from '@/lib/container';
import { ok } from '@/lib/api/envelope';
import { NotFoundError, ValidationError } from '@platform/core/errors';

/**
 * GET  /api/v1/shops/me/printers/:id — owner/staff. Single printer detail.
 * PATCH /api/v1/shops/me/printers/:id — owner/staff. Desired-state update
 *   (ADR-10): writing `desiredConfig` bumps `desiredVersion` monotonically;
 *   the owning device reconciles toward it and acks its appliedVersion.
 *
 * The PATCH here is deliberately separate from the pre-existing
 * /shop/printers/:id PATCH (which manages the legacy displayName/default
 * flags): this route owns the DESIRED-STATE contract only. Both remain
 * tenant-scoped; this one additionally 404s when the printer's owning
 * device does not advertise commands.v2 (desired-state needs the new
 * agent to reconcile it).
 */
const DesiredConfigSchema = z
  .object({
    colorMode: z.enum(['monochrome', 'color']).optional(),
    duplex: z.enum(['one-sided', 'two-sided-long-edge', 'two-sided-short-edge']).optional(),
    paperSize: z.string().min(1).max(60).optional(),
    copies: z.number().int().min(1).max(999).optional(),
    enabledForPrintelyx: z.boolean().optional(),
  })
  .strict();

const PatchSchema = z.object({ desiredConfig: DesiredConfigSchema }).refine(
  (v) => Object.keys(v.desiredConfig).length > 0,
  { message: 'desiredConfig must set at least one field.' },
);

interface PrinterRow {
  id: string;
  shopId: string;
  agentId: string | null;
  desiredConfig: string | null;
  desiredVersion: number | null;
  displayName: string;
  status: string;
  enabled: boolean;
}

async function findPrinter(id: string, shopId: string): Promise<PrinterRow> {
  const row = await getContainer().db.findOne<PrinterRow>('printer', { id, shopId });
  if (!row) throw new NotFoundError('Printer not found in your shop.');
  return row;
}

export const GET = withAuth<{ id: string }>(async (_req, ctx, principal) => {
  if (!principal.shopId) throw new ValidationError('No shop scope on this token.');
  const { id } = await ctx.params;
  const row = await findPrinter(id, principal.shopId);
  return ok({ printer: { ...row, desiredConfig: safeParse(row.desiredConfig) } });
}, ['owner', 'staff']);

export const PATCH = withAuth<{ id: string }>(async (req, ctx, principal) => {
  if (!principal.shopId) throw new ValidationError('No shop scope on this token.');
  const { id } = await ctx.params;
  const db = getContainer().db;
  const row = await findPrinter(id, principal.shopId);

  // Desired-state requires an owning device with commands.v2 (the new agent
  // reconciles + acks); a legacy device would silently never apply it.
  if (!row.agentId) throw new ValidationError('This printer has no owning device to apply configuration.');
  const agent = await db.findOne<{ id: string; capabilities: string | null }>('printAgent', { id: row.agentId });
  const caps = (() => { try { return agent?.capabilities ? JSON.parse(agent.capabilities) : []; } catch { return []; } })();
  if (!Array.isArray(caps) || !caps.includes('commands.v2')) {
    throw new ValidationError(
      "This printer's device runs an older PrintEXE that does not support remote configuration. Update the app on that computer first.",
    );
  }

  const body = PatchSchema.parse(await req.json().catch(() => ({} as unknown)));

  // Merge with the existing desired config (partial updates are per-field).
  const current = safeParse(row.desiredConfig) as Record<string, unknown>;
  const merged = { ...current, ...body.desiredConfig };
  const newVersion = Math.max(row.desiredVersion ?? 0, 0) + 1;

  await db.update('printer', { id }, {
    desiredConfig: JSON.stringify(merged),
    desiredVersion: newVersion,
    updatedAt: new Date(),
  });

  // Best-effort audit.
  void db.insert('auditLog', {
    id: crypto.randomUUID(),
    shopId: principal.shopId,
    userId: principal.userId,
    action: 'printer.desired_config_updated',
    entityType: 'Printer',
    entityId: id,
    metadata: JSON.stringify({ desiredVersion: newVersion, fields: Object.keys(body.desiredConfig) }),
    ip: null,
    createdAt: new Date(),
  }).catch(() => {});

  return ok({
    printerId: id,
    desiredConfig: merged,
    desiredVersion: newVersion,
    previousVersion: row.desiredVersion ?? 0,
  });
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
