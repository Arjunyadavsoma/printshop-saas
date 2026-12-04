'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApiClient } from '@/components/portal/use-api-client';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { CardSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { cn, timeAgo } from '@/lib/utils';
import { formatINRFromPaise } from '@platform/utils';
import {
  Bell,
  BellOff,
  CheckCheck,
  ClipboardList,
  CreditCard,
  PackageCheck,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  ExternalLink,
  Loader2,
} from 'lucide-react';

/**
 * Shopkeeper notifications page (unified-platform M2, gap D-2).
 *
 * Renders the shop's notification stream — the same durable rows the order
 * flow has always written (new_order, payment_submitted, payment_confirmed,
 * order_ready) but which no surface previously displayed. Unread rows are
 * emphasized and can be marked read individually or all at once; rows that
 * carry an orderId deep-link to the order.
 *
 * A paired Windows PC reads the SAME stream through
 * GET /api/v1/companion/notifications (device-token, read-only) — read state
 * is shop-scoped, so clearing it here clears it everywhere.
 */

/** A notification row as returned by GET /api/v1/shops/me/notifications. */
interface NotificationRow {
  id: string;
  kind: string;
  orderId: string | null;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

const POLL_INTERVAL_MS = 15_000;

const KIND_META: Record<
  string,
  { label: string; icon: typeof Bell; tone: string }
> = {
  new_order: { label: 'New order', icon: ClipboardList, tone: 'text-[var(--shop-accent)]' },
  payment_submitted: { label: 'Payment submitted', icon: CreditCard, tone: 'text-[var(--shop-warning)]' },
  payment_confirmed: { label: 'Payment confirmed', icon: CheckCircle2, tone: 'text-[var(--shop-success)]' },
  order_ready: { label: 'Order ready', icon: PackageCheck, tone: 'text-[var(--shop-success)]' },
};

function kindMeta(kind: string) {
  return KIND_META[kind] ?? { label: 'Notification', icon: Bell, tone: 'text-muted-foreground' };
}

/** Human description built from the kind + payload (defensive: payload may be null). */
function describe(n: NotificationRow): string {
  const p = n.payload ?? {};
  switch (n.kind) {
    case 'new_order': {
      const total = typeof p.totalPaise === 'number' ? formatINRFromPaise(p.totalPaise) : null;
      const files = typeof p.files === 'number' ? `${p.files} file${p.files === 1 ? '' : 's'}` : null;
      const ref = typeof p.orderNumber === 'string' ? `#${p.orderNumber}` : null;
      const parts = [ref, total, files].filter(Boolean);
      const urgent = p.urgent === true ? ' · urgent' : '';
      return `${parts.length ? parts.join(' · ') : 'A new order was placed'}${urgent}`;
    }
    case 'payment_submitted': {
      const total = typeof p.amountPaise === 'number' ? formatINRFromPaise(p.amountPaise) : null;
      const method = typeof p.method === 'string' ? p.method.replace(/_/g, ' ') : null;
      const utr = typeof p.utr === 'string' && p.utr ? ` · UTR ${p.utr}` : '';
      const parts = [total, method].filter(Boolean);
      return `${parts.length ? `${parts.join(' via ')} submitted` : 'A payment was submitted'}${utr} — needs verification`;
    }
    case 'payment_confirmed': {
      const total = typeof p.amountPaise === 'number' ? formatINRFromPaise(p.amountPaise) : null;
      const method = typeof p.method === 'string' ? p.method.replace(/_/g, ' ') : null;
      const parts = [total, method].filter(Boolean);
      return parts.length ? `${parts.join(' via ')} confirmed — queue cleared` : 'Payment confirmed';
    }
    case 'order_ready':
      return 'Order is ready for pickup';
    default:
      return 'Shop notification';
  }
}

export default function ShopNotificationsPage() {
  const api = useApiClient();

  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 'all' | 'unread' — client-side filter over the merged stream. */
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  useEffect(() => {
    document.title = 'Notifications · Printelyx';
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (!api.ready) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const r = await api.request<{
          data?: { notifications?: NotificationRow[]; unreadCount?: number };
          error?: { message?: string };
        }>('GET', '/api/v1/shops/me/notifications?limit=50');
        if (r.status === 200 && r.data?.data) {
          setNotifications(r.data.data.notifications ?? []);
          setUnreadCount(r.data.data.unreadCount ?? 0);
        } else if (r.status === 401) {
          setError('Session expired. Please log in again.');
        } else {
          setError(r.data?.error?.message ?? 'Could not load notifications.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Network error.');
      } finally {
        if (silent) setRefreshing(false);
        else setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-refresh while visible — same cadence as Devices, so badge and
  // stream stay fresh without manual refreshes.
  useEffect(() => {
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void load(true);
      }
    };
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void load(true);
      }
    };
    const timer = setInterval(tick, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const markRead = useCallback(
    async (id: string) => {
      setMarkingId(id);
      try {
        const r = await api.request<{ data?: { notification?: NotificationRow } }>(
          'POST',
          `/api/v1/shops/me/notifications/${id}/read`,
        );
        if (r.status === 200) {
          // Optimistic-consistent: apply the server row (readAt now set).
          setNotifications((prev) =>
            prev.map((n) => (n.id === id && r.data?.data?.notification ? r.data.data.notification : n)),
          );
          setUnreadCount((c) => Math.max(0, c - 1));
        } else {
          toast.error('Could not mark notification read');
        }
      } catch {
        toast.error('Could not mark notification read');
      } finally {
        setMarkingId(null);
      }
    },
    [api],
  );

  const markAllRead = useCallback(async () => {
    setMarkingAll(true);
    try {
      const r = await api.request<{ data?: { marked?: number } }>(
        'POST',
        '/api/v1/shops/me/notifications/read-all',
      );
      if (r.status === 200) {
        setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
        setUnreadCount(0);
        toast.success('All notifications marked read');
      } else {
        toast.error('Could not mark notifications read');
      }
    } catch {
      toast.error('Could not mark notifications read');
    } finally {
      setMarkingAll(false);
    }
  }, [api]);

  const visible = useMemo(
    () => (filter === 'unread' ? notifications.filter((n) => n.readAt === null) : notifications),
    [notifications, filter],
  );

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Notifications" description="Order and payment activity for your shop" />
        <div className="space-y-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  if (error && notifications.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Notifications" description="Order and payment activity for your shop" />
        <Card className="border-danger/30 bg-danger-soft">
          <CardContent className="flex flex-col gap-3 pt-6">
            <p className="flex items-center gap-2 text-base font-medium text-danger">
              <AlertTriangle className="size-4" aria-hidden="true" />
              Couldn&apos;t load notifications
            </p>
            <p className="text-sm text-danger">{error}</p>
            <Button
              onClick={() => void load()}
              variant="outline"
              size="sm"
              className="min-h-[44px] w-fit gap-1.5"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Retry
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description={
          unreadCount > 0
            ? `${unreadCount} unread · order and payment activity for your shop`
            : 'Order and payment activity for your shop'
        }
        actions={
          <>
            <div
              className="flex rounded-lg border border-border bg-card p-0.5"
              role="tablist"
              aria-label="Notification filter"
            >
              {(['all', 'unread'] as const).map((f) => (
                <button
                  key={f}
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'min-h-[36px] rounded-md px-3 text-sm font-medium capitalize transition-colors',
                    filter === f
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {f === 'unread' ? `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}` : 'All'}
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load(true)}
              disabled={refreshing}
              className="min-h-[44px] gap-1.5"
              aria-label="Refresh notifications"
            >
              <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden="true" />
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void markAllRead()}
              disabled={markingAll || unreadCount === 0}
              className="min-h-[44px] gap-1.5"
              aria-label="Mark all notifications as read"
            >
              {markingAll ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCheck className="size-4" aria-hidden="true" />
              )}
              Mark all read
            </Button>
          </>
        }
      />

      {visible.length === 0 ? (
        <Card>
          <CardContent className="pt-6">
            <EmptyState
              icon={<BellOff className="size-6" aria-hidden="true" />}
              title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
              description={
                filter === 'unread'
                  ? 'You are all caught up — new order, payment and ready events will appear here.'
                  : 'New order, payment submitted, payment confirmed and order-ready events will appear here as they happen.'
              }
            />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="pt-6">
            <ul className="divide-y divide-border">
              {visible.map((n) => {
                const meta = kindMeta(n.kind);
                const Icon = meta.icon;
                const unread = n.readAt === null;
                return (
                  <li
                    key={n.id}
                    className={cn(
                      'flex items-start gap-3 py-3.5 first:pt-0 last:pb-0',
                      unread && 'bg-primary/[0.04] -mx-3 rounded-lg px-3',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted',
                        meta.tone,
                      )}
                      aria-hidden="true"
                    >
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={cn('text-sm font-medium', unread ? 'text-foreground' : 'text-muted-foreground')}>
                          {meta.label}
                        </span>
                        {unread && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-[var(--shop-danger)]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[var(--shop-danger)]"
                            aria-label="Unread"
                          >
                            <span className="size-1.5 rounded-full bg-[var(--shop-danger)]" aria-hidden="true" />
                            New
                          </span>
                        )}
                        <span className="text-xs text-muted-foreground" title={new Date(n.createdAt).toLocaleString()}>
                          {timeAgo(n.createdAt)}
                        </span>
                      </div>
                      <p className={cn('mt-0.5 text-sm', unread ? 'text-foreground/90' : 'text-muted-foreground')}>
                        {describe(n)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {n.orderId && (
                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="min-h-[36px] gap-1 text-muted-foreground"
                        >
                          <a href={`/shop/orders/${n.orderId}`} aria-label="Open the order for this notification">
                            <ExternalLink className="size-4" aria-hidden="true" />
                            Order
                          </a>
                        </Button>
                      )}
                      {unread && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void markRead(n.id)}
                          disabled={markingId === n.id}
                          className="min-h-[36px] gap-1"
                          aria-label="Mark this notification as read"
                        >
                          {markingId === n.id ? (
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="size-4" aria-hidden="true" />
                          )}
                          Mark read
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
