/**
 * Retention sweep for the append-only housekeeping tables (DB-7 fix,
 * blueprint Phases 26-27).
 *
 * AuditLog / Notification / OrderEvent rows previously had NO retention
 * policy — indefinite growth in production. This sweep bounds them:
 *
 *   AuditLog      180 days (security/compliance trail — long, finite)
 *   Notification   90 days (in-app notification rows — operational)
 *   OrderEvent    365 days (order timeline history — the ORDER row itself
 *                            is never deleted; only event history ages out)
 *
 * Rules (identical to the SyncEvent outbox prune):
 *   - Retention windows are env-overridable (AUDIT_RETENTION_DAYS,
 *     NOTIFICATION_RETENTION_DAYS, ORDER_EVENT_RETENTION_DAYS) for
 *     compliance-driven extension.
 *   - Bounded per invocation (500 rows per table) — the daily cron chews
 *     through any backlog gradually rather than one giant delete.
 *   - Non-fatal: a failure retries on the next cron run.
 *   - Deletes by id after a cutoff scan — no cross-table cascades, no
 *     business-record deletion (orders, payments, refunds are untouched).
 */

import { getContainer } from '@/lib/container';

const DEFAULT_AUDIT_DAYS = 180;
const DEFAULT_NOTIFICATION_DAYS = 90;
const DEFAULT_ORDER_EVENT_DAYS = 365;
const BATCH_LIMIT = 500;

function envDays(name: string, fallback: number): number {
  const raw = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

export interface RetentionSweepResult {
  auditLogs: number;
  notifications: number;
  orderEvents: number;
}

/** Delete rows older than the cutoff for one table. Bounded + counted. */
async function sweepTable(
  table: 'auditLog' | 'notification' | 'orderEvent',
  retentionDays: number,
  now: Date,
): Promise<number> {
  const db = getContainer().db;
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const stale = await db.findMany<{ id: string }>(
    table,
    { createdAt: { lt: cutoff } },
    { limit: BATCH_LIMIT },
  );
  let removed = 0;
  for (const row of stale) {
    removed += await db.delete(table, { id: row.id });
  }
  return removed;
}

/** The cron entry point — sweeps all three tables, each independently
 *  non-fatal (the caller wraps failures per-table). */
export async function sweepRetention(now: Date = new Date()): Promise<RetentionSweepResult> {
  const auditDays = envDays('AUDIT_RETENTION_DAYS', DEFAULT_AUDIT_DAYS);
  const notificationDays = envDays('NOTIFICATION_RETENTION_DAYS', DEFAULT_NOTIFICATION_DAYS);
  const orderEventDays = envDays('ORDER_EVENT_RETENTION_DAYS', DEFAULT_ORDER_EVENT_DAYS);

  const auditLogs = await sweepTable('auditLog', auditDays, now);
  const notifications = await sweepTable('notification', notificationDays, now);
  const orderEvents = await sweepTable('orderEvent', orderEventDays, now);
  return { auditLogs, notifications, orderEvents };
}
