import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withAdminPermission } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';

const AuditQuerySchema = z.object({
  /** Action-PREFIX filter (case-sensitive — audit actions are lowercase by
   * convention): 'admin.' matches admin.permission.denied, admin.reauth.*,
   * …; 'auth.' matches auth.login, auth.logout, … */
  action: z.string().trim().max(200).optional(),
  /** 1-based page number. */
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  /** Page size (default 50, hard cap 200 — same cap the pre-D.4 route had). */
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  /** LEGACY page-size alias: the Monitoring page calls ?limit=20. Kept so
   * existing callers keep working; `pageSize` wins when both are sent. */
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

/** Default page size for the audit list. */
const DEFAULT_PAGE_SIZE = 50;

/**
 * GET /api/v1/admin/audit?action=&page=&pageSize= — the platform audit
 * trail (Phase D.4 extension of the original route).
 *
 * New in Phase D:
 *   - permission-gated (`audit.read` — 05-ADMIN-UX-SPEC §5 matrix) with
 *     denials audited (the guard does that for every gated route);
 *   - ACTION-PREFIX filtering (e.g. `admin.` to watch admin activity,
 *     `device.` for the command/fleet trail);
 *   - server-side pagination with an honest total.
 *
 * Does NOT expose raw webhook bodies, credentials, or payment payloads —
 * the audit log's metadata is already scrubbed at write time by its
 * emitters; this route only projects the storage shape.
 */
export const GET = withAdminPermission('audit.read', async (req: NextRequest) => {
  const params = AuditQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));

  const page = params.page ?? 1;
  const pageSize = Math.min(params.pageSize ?? params.limit ?? DEFAULT_PAGE_SIZE, 200);
  const offset = (page - 1) * pageSize;

  const { entries, total } = await repos.audit.listPage({
    actionPrefix: params.action,
    limit: pageSize,
    offset,
  });

  return ok({
    entries: entries.map((e) => ({
      id: e.id,
      shopId: e.shopId,
      userId: e.userId,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      metadata: e.metadata,
      ip: e.ip,
      createdAt: e.createdAt,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});
