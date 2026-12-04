'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  History,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  unwrap,
  type AdminAuditListResponse,
  type AdminAuditEntry,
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
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    return s;
  }
}

/** Render the audit metadata compactly. Most entries carry structured
 * context (e.g. Phase D permission denials record permission + route);
 * surfacing it makes the trail actionable instead of just present. Never
 * renders secrets — the emitters scrub metadata at write time. */
function MetadataSummary({ metadata }: { metadata: Record<string, unknown> }) {
  const keys = Object.keys(metadata ?? {});
  if (keys.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <span className="block max-w-72 truncate font-mono text-xs text-muted-foreground" title={JSON.stringify(metadata)}>
      {keys.slice(0, 3).map((k) => `${k}=${String(metadata[k])}`).join(' · ')}
      {keys.length > 3 ? ` · +${keys.length - 3} more` : ''}
    </span>
  );
}

/** Quick action-prefix filters (common audit namespaces) — one tap instead
 * of typing. Honest: only filters, never fabricates categories. */
const QUICK_FILTERS = [
  { label: 'All', value: '' },
  { label: 'admin.', value: 'admin.' },
  { label: 'auth.', value: 'auth.' },
  { label: 'device.', value: 'device.' },
  { label: 'payment.', value: 'payment.' },
  { label: 'order.', value: 'order.' },
] as const;

/**
 * /admin/audit — the platform audit trail (Phase D.4).
 *
 * Full-page audit explorer with ACTION-PREFIX filtering + server-side
 * pagination (GET /api/v1/admin/audit?action=&page=). This extends the
 * recent-audit card on /admin/monitoring (which stays as the operational
 * snapshot) with the complete, filterable trail the spec's §5 requires.
 *
 * Every Phase D permission denial is written as `admin.permission.denied`
 * with the attempted permission + route in metadata — filter `admin.` to
 * review authorization probes.
 */
export default function AdminAuditPage() {
  const api = useApiClient();
  const [entries, setEntries] = useState<AdminAuditEntry[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 50, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const a = actionFilter.trim();
      const res = await api.request<unknown>(
        'GET',
        `/api/v1/admin/audit?page=${page}&pageSize=50${a ? `&action=${encodeURIComponent(a)}` : ''}`,
      );
      const data = unwrap<AdminAuditListResponse>(res);
      setEntries(data.entries ?? []);
      setPagination(data.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [api, page, actionFilter]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  function handleFilterSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    void load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Logs"
        description={`Platform-wide audit trail (${pagination.total} entries). Sensitive fields (raw webhook bodies, credentials, UTRs) are never stored.`}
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

      {/* Action-prefix filter — free text + quick chips */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">Filter by action prefix</CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Case-sensitive prefix match on the action name (actions are lowercase), e.g.{' '}
            <code className="font-mono text-xs">admin.permission.denied</code> matches{' '}
            <code className="font-mono text-xs">admin.</code>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={handleFilterSubmit} className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                placeholder="Action prefix, e.g. admin. or auth.login"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                className="pl-9 font-mono text-sm"
                aria-label="Filter audit entries by action prefix"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" disabled={loading} className="min-h-[44px]">
              Apply
            </Button>
          </form>
          <div className="flex flex-wrap items-center gap-2">
            {QUICK_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => {
                  setActionFilter(f.value);
                  setPage(1);
                }}
                className={`rounded-md border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  actionFilter === f.value
                    ? 'border-brand-border bg-brand-soft text-brand'
                    : 'border-border bg-surface text-muted-foreground hover:bg-surface-elevated'
                }`}
                aria-pressed={actionFilter === f.value}
              >
                {f.label}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {error && (
        <Card className="border-danger-border bg-danger-soft">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load audit log</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="bg-surface">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={12} cols={6} />
            </div>
          ) : entries.length === 0 ? (
            <EmptyState
              icon={<History className="size-6" aria-hidden="true" />}
              title={actionFilter.trim() ? 'No entries match this prefix' : 'No audit entries'}
              description={
                actionFilter.trim()
                  ? 'Nothing has been recorded under this action prefix — try another.'
                  : 'Entries appear here as actions are performed across the platform.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead className="hidden md:table-cell">Entity</TableHead>
                    <TableHead className="hidden lg:table-cell">Shop</TableHead>
                    <TableHead className="hidden lg:table-cell">User</TableHead>
                    <TableHead className="hidden xl:table-cell">Metadata</TableHead>
                    <TableHead className="hidden md:table-cell">IP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="text-xs tabular-nums">
                        {formatDateTime(e.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {e.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-xs md:table-cell">
                        <span className="font-mono">{e.entityType}</span>
                        <span className="ml-1 text-muted-foreground">#{truncate(e.entityId, 8)}</span>
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
                        {e.shopId ? truncate(e.shopId, 8) : '—'}
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
                        {e.userId ? truncate(e.userId, 8) : '—'}
                      </TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <MetadataSummary metadata={e.metadata} />
                      </TableCell>
                      <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">
                        {e.ip ?? '—'}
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
          Showing {entries.length === 0 ? 0 : (pagination.page - 1) * pagination.pageSize + 1}–
          {(pagination.page - 1) * pagination.pageSize + entries.length} of {pagination.total}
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
    </div>
  );
}
