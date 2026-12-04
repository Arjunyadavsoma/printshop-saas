import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withAdminPermission, effectivePermissions } from '@/lib/admin/permissions';
import { repos } from '@/lib/repositories';
import { ok } from '@/lib/api/envelope';

const UsersQuerySchema = z.object({
  /** Case-insensitive email substring search. */
  q: z.string().trim().max(200).optional(),
  /** 1-based page number. */
  page: z.coerce.number().int().min(1).max(10_000).optional(),
  /** Page size (default 25, hard cap 100). */
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

/** Default + maximum page size for the users list. */
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/**
 * GET /api/v1/admin/users?q=&page=&pageSize= — the Users & Roles list
 * (Phase D.3, permission `users.read`).
 *
 * Read-only. Rows expose: email, role, shopId (+ resolved shop name),
 * admin flags (isAdmin / isSuperAdmin), the EFFECTIVE permission set
 * (registry keys; 'all' for super-admins), and createdAt. Password hashes
 * are NEVER included — the admin console has no use for them and the
 * column is the single most sensitive field on the row.
 *
 * Pagination is server-side (the registry search can match hundreds of
 * rows; the response carries the total so the UI's page count is honest).
 */
export const GET = withAdminPermission('users.read', async (req: NextRequest) => {
  const params = UsersQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));

  const page = params.page ?? 1;
  const pageSize = Math.min(params.pageSize ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  const offset = (page - 1) * pageSize;

  const [{ users, total }, shops] = await Promise.all([
    repos.users.listPage({ q: params.q, limit: pageSize, offset }),
    // Resolve shop names for the page's shopIds (cross-shop view — the
    // admin has no shop scope). One paged shop fetch beats N+1 lookups;
    // shops are few (hundreds) so a single listAll covers it.
    repos.shops.listAll(500, 0),
  ]);
  const shopNameById = new Map(shops.map((s) => [s.id, s.name] as const));

  return ok({
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      shopId: u.shopId,
      shopName: u.shopId ? (shopNameById.get(u.shopId) ?? null) : null,
      isAdmin: u.isAdmin === true,
      isSuperAdmin: u.isSuperAdmin === true,
      // Effective set (parsed + registry-filtered), not the raw JSON blob —
      // the UI must never display a permission that isn't enforceable.
      permissions: effectivePermissions(u),
      createdAt: u.createdAt,
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  });
});
