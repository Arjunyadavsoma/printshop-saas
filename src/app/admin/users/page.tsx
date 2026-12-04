'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Users,
  ShieldCheck,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  unwrap,
  type AdminUserListResponse,
  type AdminUserListItem,
} from '@/components/portal/admin-types';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/loading-skeleton';
import { truncate } from '@/lib/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

function formatDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('en-IN', {
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return s;
  }
}

/** Role badge presentation — text carries the role name (status is never
 * color-alone). */
function RoleBadge({ role }: { role: string }) {
  return (
    <Badge variant="outline" className="font-mono text-xs">
      {role}
    </Badge>
  );
}

/** Admin-power badges: super-admin, admin with explicit permissions, or
 * plain shop user. Mirrors the Phase D.1 model exactly — no fabricated
 * grants (a row with isAdmin=false shows nothing). */
function AdminBadges({ user }: { user: AdminUserListItem }) {
  if (user.isSuperAdmin) {
    return (
      <span className="inline-flex flex-wrap gap-1.5">
        <Badge variant="outline" className="border-brand-border bg-brand-soft font-medium text-brand">
          super-admin
        </Badge>
        <Badge variant="outline" className="font-mono text-xs text-muted-foreground">
          all permissions
        </Badge>
      </span>
    );
  }
  if (user.isAdmin) {
    const perms = Array.isArray(user.permissions) ? user.permissions : [];
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className="border-info-border bg-info-soft font-medium text-info">
          admin
        </Badge>
        <span className="font-mono text-xs text-muted-foreground">
          {perms.length > 0
            ? `${perms.length} permission${perms.length === 1 ? '' : 's'}`
            : 'no permissions'}
        </span>
        {perms.length > 0 && (
          <span
            className="hidden max-w-56 truncate font-mono text-xs text-muted-foreground lg:inline"
            title={perms.join(', ')}
          >
            ({perms.join(', ')})
          </span>
        )}
      </span>
    );
  }
  return <span className="text-xs text-muted-foreground">—</span>;
}

/**
 * /admin/users — Users & Roles (Phase D.3, read-only).
 *
 * Lists platform users with their role, shop membership, and admin
 * permission grants (the Phase D.1 model). Search hits the server
 * (GET /api/v1/admin/users?q=&page=) — case-insensitive email substring.
 * Roles/permissions are NOT editable here yet; Phase E+ adds the write
 * surface behind `users.write` + step-up re-auth for high-risk grants.
 */
export default function AdminUsersPage() {
  const api = useApiClient();
  const [users, setUsers] = useState<AdminUserListItem[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = search.trim();
      const res = await api.request<unknown>(
        'GET',
        `/api/v1/admin/users?page=${page}&pageSize=25${q ? `&q=${encodeURIComponent(q)}` : ''}`,
      );
      const data = unwrap<AdminUserListResponse>(res);
      setUsers(data.users ?? []);
      setPagination(data.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, [api, page, search]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  // New search → back to the first page (server-side pagination).
  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    void load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users & Roles"
        description={`Every account on the platform — shopkeepers, staff, and platform admins (${pagination.total} total).`}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={load}
            disabled={loading}
            className="min-h-[44px] gap-2"
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {/* Search card — server-side email search */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">Search</CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Case-insensitive email substring — runs server-side
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSearchSubmit} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                placeholder="Search by email…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
                aria-label="Search users by email"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" disabled={loading} className="min-h-[44px]">
              Search
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && (
        <Card className="border-danger-border bg-danger-soft">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load users</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="bg-surface">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={10} cols={6} />
            </div>
          ) : users.length === 0 ? (
            <EmptyState
              icon={<Users className="size-6" aria-hidden="true" />}
              title={search.trim() ? 'No users match your search' : 'No users yet'}
              description={
                search.trim()
                  ? 'Try a different email substring.'
                  : 'Accounts appear here as shopkeepers register and admins are bootstrapped.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden md:table-cell">Shop</TableHead>
                    <TableHead>Admin access</TableHead>
                    <TableHead className="hidden lg:table-cell">Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <span className="block max-w-64 truncate text-sm font-medium text-foreground" title={u.email}>
                          {u.email}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">{truncate(u.id, 8)}</span>
                      </TableCell>
                      <TableCell>
                        <RoleBadge role={u.role} />
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        {u.shopId ? (
                          <>
                            <span className="block text-sm">{u.shopName ?? 'Unknown shop'}</span>
                            <span className="font-mono text-xs text-muted-foreground">{truncate(u.shopId, 8)}</span>
                          </>
                        ) : (
                          <span className="text-xs text-muted-foreground">— (platform)</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <AdminBadges user={u} />
                      </TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {formatDateTime(u.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Pagination (server-side) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs tabular-nums text-muted-foreground">
          Showing {users.length === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1}–
          {(pagination.page - 1) * pagination.pageSize + users.length} of {pagination.total}
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1 || loading}
            className="min-h-[44px] min-w-[44px] gap-1"
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" aria-hidden="true" /> Prev
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
            disabled={page >= pagination.totalPages || loading}
            className="min-h-[44px] min-w-[44px] gap-1"
            aria-label="Next page"
          >
            Next <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Permission model explainer — what the badges mean (honest docs,
          matches src/lib/admin/permissions.ts) */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
            Permission model
          </CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Server-enforced on every admin API route — hiding a button is never the control.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">super-admin</span> — the env-credential
            bootstrap owner (<code className="font-mono text-xs">ADMIN_EMAIL</code>); bypasses all
            permission checks.
          </p>
          <p>
            <span className="font-medium text-foreground">admin</span> — holds only the explicit
            permissions granted on the row (registry keys such as{' '}
            <code className="font-mono text-xs">audit.read</code>,{' '}
            <code className="font-mono text-xs">fleet.read</code>). Every denial is audited.
          </p>
          <p>
            Role &amp; permission editing arrives with Phase E (behind{' '}
            <code className="font-mono text-xs">users.write</code> + step-up re-auth).
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
