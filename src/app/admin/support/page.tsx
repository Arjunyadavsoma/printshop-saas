'use client';

import { useEffect, useState, useCallback } from 'react';
import { RefreshCw, Inbox } from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import { unwrap } from '@/components/portal/admin-types';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/**
 * /admin/support — the support-ticket inbox (P0 support system).
 *
 * Lists every ticket newest-first, filterable by status; each row's status
 * can be advanced through the lifecycle (open → in_progress →
 * waiting_customer → resolved → closed) with an optional internal note.
 * Data comes from GET/PATCH /api/v1/admin/support/tickets (withAdminAuth).
 */

interface AdminTicket {
  id: string;
  ticketRef: string;
  name: string;
  email: string;
  phone: string | null;
  category: string;
  orderRef: string | null;
  subject: string;
  description: string;
  status: string;
  internalNote: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

const STATUSES = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'] as const;

const STATUS_BADGE: Record<string, string> = {
  open: 'bg-blue-50 text-blue-700 border-blue-200',
  in_progress: 'bg-amber-50 text-amber-700 border-amber-200',
  waiting_customer: 'bg-purple-50 text-purple-700 border-purple-200',
  resolved: 'bg-green-50 text-green-700 border-green-200',
  closed: 'bg-slate-100 text-slate-600 border-slate-200',
};

function formatDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  try {
    return new Date(s).toLocaleString('en-IN', {
      month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return s;
  }
}

export default function AdminSupportPage() {
  const api = useApiClient();
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('');
  const [busyRef, setBusyRef] = useState<string | null>(null);

  const load = useCallback(
    async (status?: string) => {
      setLoading(true);
      setError(null);
      try {
        const q = status ? `?status=${encodeURIComponent(status)}` : '';
        const res = await api.request<{ tickets: AdminTicket[] }>(
          'GET',
          `/admin/support/tickets${q}`,
        );
        setTickets(res.data?.tickets ?? []);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load tickets.');
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function updateStatus(ref: string, status: string) {
    setBusyRef(ref);
    try {
      await api.request('PATCH', `/admin/support/tickets/${encodeURIComponent(ref)}`, {
        body: { status },
      });
      await load(filter || undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Status update failed.');
    } finally {
      setBusyRef(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Support tickets"
        description="Customer tickets submitted from the contact page. Advance the status as you work them; notes stay internal."
      />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Inbox</CardTitle>
            <CardDescription>{tickets.length} ticket{tickets.length === 1 ? '' : 's'}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                void load(e.target.value || undefined);
              }}
              className="h-9 rounded-md border border-input bg-background px-3 text-sm"
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace('_', ' ')}
                </option>
              ))}
            </select>
            <Button variant="outline" size="sm" onClick={() => void load(filter || undefined)}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={5} />
          ) : error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : tickets.length === 0 ? (
            <EmptyState
              icon={<Inbox className="size-8" aria-hidden="true" />}
              title="No tickets yet"
              description="Customer tickets submitted from /contact appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Reference</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Order</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tickets.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-mono text-xs font-semibold">{t.ticketRef}</TableCell>
                      <TableCell>
                        <div className="text-sm font-medium">{t.name}</div>
                        <div className="text-xs text-muted-foreground">{t.email}</div>
                        {t.phone && <div className="text-xs text-muted-foreground">{t.phone}</div>}
                      </TableCell>
                      <TableCell className="max-w-[280px]">
                        <div className="truncate text-sm font-medium" title={t.subject}>
                          {t.subject}
                        </div>
                        <div className="truncate text-xs text-muted-foreground" title={t.description}>
                          {t.description}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">{t.category.replace('-', ' ')}</TableCell>
                      <TableCell className="text-xs">{t.orderRef ?? '—'}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {formatDateTime(t.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={STATUS_BADGE[t.status] ?? ''}>
                          {t.status.replace('_', ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <select
                          value={t.status}
                          disabled={busyRef === t.ticketRef}
                          onChange={(e) => void updateStatus(t.ticketRef, e.target.value)}
                          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                          aria-label={`Update status of ${t.ticketRef}`}
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s.replace('_', ' ')}
                            </option>
                          ))}
                        </select>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
