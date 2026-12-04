'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Notifications.
 *
 * The operator's inbox: order, payment, device and security events.
 * Rows are mark-as-read actions (single tap) with a bulk "mark all read"
 * in the header. Unread rows carry a soft primary tint + "New" chip.
 */

import { useState } from 'react';
import {
  AlertTriangle, Banknote, Bell, CheckCheck, ClipboardList, Printer,
  Settings2, ShieldCheck, Wifi, XCircle, type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Chip, CountTabs, EmptyState, ErrorState, PageHeader, RelativeTime,
  SectionCard, useApiAction,
} from '../kit';
import { useConsole, useConsoleFetch } from '../data';
import type { NotificationDTO } from '../types';

type NotificationFilter = 'all' | 'unread';

interface NotificationsPayload {
  notifications: NotificationDTO[];
  unread: number;
}

/** Icon + tint per notification kind. Colors only via px-* tokens. */
const KIND_STYLES: Record<string, { Icon: LucideIcon; bg: string; ink: string }> = {
  new_order: { Icon: ClipboardList, bg: 'var(--px-primary-soft)', ink: 'var(--px-primary)' },
  payment_received: { Icon: Banknote, bg: 'var(--px-success-soft)', ink: 'var(--px-success-ink)' },
  print_completed: { Icon: Printer, bg: 'var(--px-success-soft)', ink: 'var(--px-success-ink)' },
  job_failed: { Icon: XCircle, bg: 'var(--px-danger-soft)', ink: 'var(--px-danger-ink)' },
  printer_offline: { Icon: AlertTriangle, bg: 'var(--px-warning-soft)', ink: 'var(--px-warning-ink)' },
  device_disconnected: { Icon: AlertTriangle, bg: 'var(--px-warning-soft)', ink: 'var(--px-warning-ink)' },
  device_reconnected: { Icon: Wifi, bg: 'var(--px-success-soft)', ink: 'var(--px-success-ink)' },
  config_changed: { Icon: Settings2, bg: 'var(--px-neutral-soft)', ink: 'var(--px-neutral-ink)' },
  security: { Icon: ShieldCheck, bg: 'var(--px-violet-soft)', ink: 'var(--px-violet)' },
};

const FALLBACK_KIND: { Icon: LucideIcon; bg: string; ink: string } = {
  Icon: Bell, bg: 'var(--px-neutral-soft)', ink: 'var(--px-neutral-ink)',
};

export function NotificationsView() {
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const { refreshBootstrap } = useConsole();
  const { data, error, loading, refetch } =
    useConsoleFetch<NotificationsPayload>(`/api/console/notifications?filter=${filter}`);
  const { busy, run } = useApiAction();

  const markRead = (body: { id: string } | { all: true }) =>
    void run(
      () =>
        authFetch('/api/console/notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      {
        onDone: () => {
          void refetch();
          void refreshBootstrap();
        },
      },
    );

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="px-skeleton h-7 w-56" />
        <div className="px-card p-2">
          {Array.from({ length: 7 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 border-b border-[var(--px-border)] px-3 py-3 last:border-0"
            >
              <div className="px-skeleton size-8 flex-none rounded-full" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="px-skeleton h-3.5 w-2/5" />
                <div className="px-skeleton h-3 w-3/5" />
              </div>
              <div className="px-skeleton h-3 w-12 flex-none" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return <ErrorState message={error} onRetry={() => void refetch()} />;
  }

  if (!data) return null;

  const unread = data.unread;
  const notifications = data.notifications;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notifications"
        description="Orders, payments, devices and security events"
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => markRead({ all: true })}
            disabled={unread === 0 || busy}
          >
            <CheckCheck className="size-4" aria-hidden="true" />
            Mark all read
          </Button>
        }
      />

      <CountTabs<NotificationFilter>
        tabs={[
          { id: 'all', label: 'All' },
          { id: 'unread', label: 'Unread', count: unread },
        ]}
        value={filter}
        onChange={setFilter}
        aria-label="Filter notifications"
      />

      <SectionCard>
        {notifications.length === 0 ? (
          filter === 'unread' ? (
            <EmptyState
              icon={<CheckCheck className="size-5" />}
              title="You're all caught up"
              description="No unread notifications."
            />
          ) : (
            <EmptyState
              icon={<Bell className="size-5" />}
              title="No notifications yet"
              description="Order, payment, device and security events will appear here."
            />
          )
        ) : (
          <ul className="divide-y divide-[var(--px-border)]" aria-label="Notifications">
            {notifications.map((n) => {
              const { Icon, bg, ink } = KIND_STYLES[n.kind] ?? FALLBACK_KIND;
              const clickable = !n.read;
              return (
                <li
                  key={n.id}
                  role={clickable ? 'button' : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  aria-label={clickable ? `Mark "${n.title}" as read` : undefined}
                  onClick={clickable ? () => markRead({ id: n.id }) : undefined}
                  onKeyDown={
                    clickable
                      ? (e) => {
                          if (e.key === 'Enter') markRead({ id: n.id });
                        }
                      : undefined
                  }
                  className={
                    'flex items-start gap-3 px-4 py-3' +
                    (clickable
                      ? ' cursor-pointer bg-[var(--px-primary-soft)]/40 transition-colors hover:bg-[var(--px-primary-soft)]/70'
                      : '')
                  }
                >
                  <span
                    className="mt-0.5 flex size-8 flex-none items-center justify-center rounded-full"
                    style={{ background: bg, color: ink }}
                    aria-hidden="true"
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p
                        className={
                          'text-[13px] font-bold leading-5' +
                          (n.read ? ' text-[var(--px-ink-2)]' : '')
                        }
                      >
                        {n.title}
                      </p>
                      {!n.read && <Chip>New</Chip>}
                    </div>
                    <p className="mt-0.5 text-[12px] leading-4 text-[var(--px-ink-3)]">{n.body}</p>
                  </div>
                  <RelativeTime
                    iso={n.createdAt}
                    className="flex-none pt-0.5 text-right text-[11px] text-[var(--px-ink-4)]"
                  />
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}
