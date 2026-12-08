import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { repos } from '@/lib/repositories';
import { SUPPORT_STATUSES } from '@/lib/repositories/support.repository';
import { AppError } from '@platform/core/errors';
import { ok, fail } from '@/lib/api/envelope';
import { withAdminAuth } from '@/lib/admin/permissions';

/**
 * PATCH /api/v1/admin/support/tickets/[ref] — status transition + note.
 *
 * Authorization: admin role (withAdminAuth). The path parameter is the
 * PUBLIC ticket reference (PX-SUP-XXXXXX), not the database id.
 * Audit-logged through the platform audit log (support.ticket action).
 */

const PatchSchema = z.object({
  status: z.enum(SUPPORT_STATUSES),
  internalNote: z.string().trim().max(2000).optional(),
});

export const PATCH = withAdminAuth<{ id: string }>(async (req, _principal, ctx): Promise<NextResponse> => {
  // The path segment is the PUBLIC ticket reference (PX-SUP-XXXXXX).
  const ref = (await ctx.params).id;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail(new AppError('Request body must be valid JSON.', 'VALIDATION_ERROR', 400));
  }
  const parsed = PatchSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(new AppError(`${issue.path.join('.') || 'body'}: ${issue.message}`, 'VALIDATION_ERROR', 400));
  }

  const updated = await repos.supportTickets.updateStatus(
    ref.toUpperCase(),
    parsed.data.status,
    parsed.data.internalNote ?? undefined,
  );
  if (!updated) {
    return fail(new AppError('No ticket with that reference.', 'NOT_FOUND', 404));
  }

  // Best-effort audit (never blocks the mutation).
  try {
    const { getContainer } = await import('@/lib/container');
    const container = getContainer();
    await repos.audit.log({
      action: 'support.ticket.status_changed',
      entityType: 'supportTicket',
      entityId: updated.id,
      metadata: { ticketRef: updated.ticketRef, status: parsed.data.status },
    });
    void container;
  } catch {
    /* audit is best-effort */
  }

  const { accessToken: _token, ...safe } = updated;
  return ok({
    ticket: {
      ...safe,
      createdAt: safe.createdAt instanceof Date ? safe.createdAt.toISOString() : String(safe.createdAt),
      updatedAt: safe.updatedAt instanceof Date ? safe.updatedAt.toISOString() : String(safe.updatedAt),
      resolvedAt: safe.resolvedAt
        ? safe.resolvedAt instanceof Date
          ? safe.resolvedAt.toISOString()
          : String(safe.resolvedAt)
        : null,
    },
  });
});
