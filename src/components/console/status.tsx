'use client';

/**
 * PRINTELYX operator console — unified status system.
 *
 * One component renders every status in the product (orders, payments,
 * jobs, devices, printers, commands). Status is NEVER communicated by
 * color alone: every pill is dot + text label.
 */

import { cn } from '@/lib/utils';

type Tone = 'success' | 'warning' | 'danger' | 'info' | 'primary' | 'violet' | 'neutral';

const TONE_VARS: Record<Tone, { bg: string; border: string; ink: string; dot: string }> = {
  success: { bg: 'var(--px-success-soft)', border: 'var(--px-success-border)', ink: 'var(--px-success-ink)', dot: '#12b76a' },
  warning: { bg: 'var(--px-warning-soft)', border: 'var(--px-warning-border)', ink: 'var(--px-warning-ink)', dot: '#f79009' },
  danger: { bg: 'var(--px-danger-soft)', border: 'var(--px-danger-border)', ink: 'var(--px-danger-ink)', dot: '#f04438' },
  info: { bg: 'var(--px-info-soft)', border: 'var(--px-info-border)', ink: 'var(--px-info-ink)', dot: '#2e90fa' },
  primary: { bg: 'var(--px-primary-soft)', border: 'var(--px-primary-soft-border)', ink: 'var(--px-primary)', dot: 'var(--px-primary)' },
  violet: { bg: 'var(--px-violet-soft)', border: 'var(--px-violet-soft-border)', ink: 'var(--px-violet)', dot: '#7f56d9' },
  neutral: { bg: 'var(--px-neutral-soft)', border: 'var(--px-neutral-border)', ink: 'var(--px-neutral-ink)', dot: '#98a2b3' },
};

export function StatusPill({
  tone,
  label,
  live,
  className,
}: {
  tone: Tone;
  label: string;
  live?: boolean;
  className?: string;
}) {
  const t = TONE_VARS[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-bold leading-4 whitespace-nowrap',
        className,
      )}
      style={{ background: t.bg, borderColor: t.border, color: t.ink }}
    >
      <span
        className={cn('px-dot', live && 'px-live-dot')}
        style={{ background: t.dot }}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}

// ─── Order status ─────────────────────────────────────────────────────

export function OrderStatus({ status, urgent }: { status: string; urgent?: boolean }) {
  const map: Record<string, { tone: Tone; label: string }> = {
    awaiting_payment: { tone: 'warning', label: 'Awaiting payment' },
    paid: { tone: 'info', label: 'Paid' },
    printing: { tone: 'primary', label: 'Printing' },
    ready: { tone: 'success', label: 'Ready for pickup' },
    collected: { tone: 'neutral', label: 'Collected' },
    cancelled: { tone: 'neutral', label: 'Cancelled' },
    refunded: { tone: 'danger', label: 'Refunded' },
  };
  const s = map[status] ?? { tone: 'neutral' as Tone, label: status };
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusPill tone={s.tone} label={s.label} live={status === 'printing'} />
      {urgent && (
        <StatusPill tone="danger" label="Urgent" />
      )}
    </span>
  );
}

// ─── Payment status ───────────────────────────────────────────────────

export function PaymentStatus({ status }: { status: 'unpaid' | 'paid' | 'refunded' }) {
  const map = {
    unpaid: { tone: 'warning' as Tone, label: 'Unpaid' },
    paid: { tone: 'success' as Tone, label: 'Paid' },
    refunded: { tone: 'danger' as Tone, label: 'Refunded' },
  };
  const s = map[status];
  return <StatusPill tone={s.tone} label={s.label} />;
}

// ─── Print status (derived per order) ─────────────────────────────────

export function PrintStatus({ status }: { status: string }) {
  const map: Record<string, { tone: Tone; label: string }> = {
    none: { tone: 'neutral', label: 'No jobs' },
    queued: { tone: 'neutral', label: 'Queued' },
    printing: { tone: 'primary', label: 'Printing' },
    printed: { tone: 'success', label: 'Printed' },
    failed: { tone: 'danger', label: 'Failed' },
    unknown: { tone: 'violet', label: 'Outcome unknown' },
    mixed: { tone: 'info', label: 'Partially printed' },
    cancelled: { tone: 'neutral', label: 'Cancelled' },
  };
  const s = map[status] ?? { tone: 'neutral' as Tone, label: status };
  return <StatusPill tone={s.tone} label={s.label} live={status === 'printing'} />;
}

// ─── Job status (queue rows) ──────────────────────────────────────────

export function JobStatus({ status, isHeld }: { status: string; isHeld?: boolean }) {
  const map: Record<string, { tone: Tone; label: string; live?: boolean }> = {
    queued: { tone: 'neutral', label: 'Queued' },
    dispatched: { tone: 'info', label: 'Dispatched' },
    printing: { tone: 'primary', label: 'Printing', live: true },
    printed: { tone: 'success', label: 'Printed' },
    failed: { tone: 'danger', label: 'Failed' },
    outcome_unknown: { tone: 'violet', label: 'Outcome unknown' },
    cancelled: { tone: 'neutral', label: 'Cancelled' },
  };
  const s = map[status] ?? { tone: 'neutral' as Tone, label: status };
  if (isHeld && status === 'queued') {
    return <StatusPill tone="warning" label="Held" />;
  }
  return <StatusPill tone={s.tone} label={s.label} live={s.live} />;
}

// ─── Device status ────────────────────────────────────────────────────

export function DeviceStatus({ isOnline, isEnabled }: { isOnline: boolean; isEnabled?: boolean }) {
  if (isEnabled === false) return <StatusPill tone="neutral" label="Disabled" />;
  return isOnline
    ? <StatusPill tone="success" label="Online" live />
    : <StatusPill tone="neutral" label="Offline" />;
}

// ─── Printer status ───────────────────────────────────────────────────

export function PrinterStatus({ status, enabled, warning }: { status: string; enabled: boolean; warning?: boolean }) {
  if (!enabled) return <StatusPill tone="neutral" label="Disabled" />;
  const map: Record<string, { tone: Tone; label: string }> = {
    ONLINE: { tone: 'success', label: warning ? 'Ready (warning)' : 'Ready' },
    OFFLINE: { tone: 'neutral', label: 'Offline' },
    PAUSED: { tone: 'warning', label: 'Paused' },
    ERROR: { tone: 'danger', label: 'Error' },
  };
  const s = map[status] ?? { tone: 'neutral' as Tone, label: status };
  return <StatusPill tone={s.tone} label={s.label} live={status === 'ONLINE'} />;
}

// ─── Command status (remote operations) ───────────────────────────────

export function CommandStatus({ status }: { status: string }) {
  const map: Record<string, { tone: Tone; label: string }> = {
    requested: { tone: 'info', label: 'Pending' },
    delivered: { tone: 'info', label: 'Delivered' },
    accepted: { tone: 'info', label: 'Accepted' },
    executing: { tone: 'primary', label: 'Executing' },
    succeeded: { tone: 'success', label: 'Succeeded' },
    failed: { tone: 'danger', label: 'Failed' },
    outcome_unknown: { tone: 'violet', label: 'Unknown' },
    expired: { tone: 'neutral', label: 'Expired' },
    cancelled: { tone: 'neutral', label: 'Cancelled' },
  };
  const s = map[status] ?? { tone: 'neutral' as Tone, label: status };
  return <StatusPill tone={s.tone} label={s.label} live={status === 'requested' || status === 'executing'} />;
}
