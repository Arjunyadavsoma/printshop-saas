import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { repos } from '@/lib/repositories';
import { SUPPORT_STATUSES } from '@/lib/repositories/support.repository';
import { AppError } from '@platform/core/errors';
import { ok, fail } from '@/lib/api/envelope';
import { withAdminAuth } from '@/lib/admin/permissions';

/**
 * GET /api/v1/admin/support/tickets?status= — admin support inbox.
 *
 * Authorization: admin role (withAdminAuth). Lists newest-first with an
 * optional status filter. Rows include internalNote (admin-only surface);
 * accessToken is NEVER returned — the admin does not need the customer's
 * lookup credential.
 */

const ListSchema = z.object({
  status: z.enum(SUPPORT_STATUSES).optional(),
});

export const GET = withAdminAuth(async (req: NextRequest): Promise<NextResponse> => {
  const url = new URL(req.url);
  const parsed = ListSchema.safeParse({ status: url.searchParams.get('status') ?? undefined });
  if (!parsed.success) {
    return fail(new AppError('Invalid status filter.', 'VALIDATION_ERROR', 400));
  }

  const rows = await repos.supportTickets.listAdmin(parsed.data.status);
  // Strip the access token from the admin view (never needed here).
  const tickets = rows.map(({ accessToken: _token, ...rest }) => ({
    ...rest,
    createdAt: rest.createdAt instanceof Date ? rest.createdAt.toISOString() : String(rest.createdAt),
    updatedAt: rest.updatedAt instanceof Date ? rest.updatedAt.toISOString() : String(rest.updatedAt),
    resolvedAt: rest.resolvedAt
      ? rest.resolvedAt instanceof Date
        ? rest.resolvedAt.toISOString()
        : String(rest.resolvedAt)
      : null,
  }));
  return ok({ tickets, count: tickets.length });
});
