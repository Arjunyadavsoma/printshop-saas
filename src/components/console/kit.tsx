'use client';

/**
 * PRINTELYX operator console — core UI kit.
 *
 * The primitives every view composes: page headers, metric cards,
 * data tables, empty/error/loading states, drawers, timelines and
 * formatters. Views never hardcode colors — everything consumes the
 * px-* design tokens (see console.css).
 */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { Search, X } from 'lucide-react';
import { toast } from 'sonner';

// ─── Formatters ───────────────────────────────────────────────────────

export function money(paise: number): string {
  const rupees = paise / 100;
  const str = rupees.toLocaleString('en-IN', {
    minimumFractionDigits: rupees % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `₹${str}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function relativeTime(iso: string | null): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const diff = Date.now() - then;
  if (diff < 45_000) return 'just now';
  const m = Math.round(diff / 60_000);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 7) return `${d} d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function dateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

export function timeOnly(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

// ─── Page header ──────────────────────────────────────────────────────

export function PageHeader({
  title, description, actions,
}: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-lg font-bold leading-6 tracking-[-0.01em]">{title}</h1>
        {description && <p className="mt-0.5 text-[13px] text-[var(--px-ink-3)]">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ─── Metric card ──────────────────────────────────────────────────────

export function MetricCard({
  label, value, hint, tone = 'default', icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger' | 'primary';
  icon?: ReactNode;
}) {
  // Status color lives ONLY on the small icon dot — values stay neutral ink
  // so status semantics never rely on colored numbers alone.
  const toneColor: Record<string, string> = {
    default: 'var(--px-ink-4)',
    success: 'var(--px-success-ink)',
    warning: 'var(--px-warning-ink)',
    danger: 'var(--px-danger-ink)',
    primary: 'var(--px-primary)',
  };
  return (
    <div className="px-card flex flex-col gap-1 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="px-eyebrow">{label}</span>
        <span className="flex items-center gap-1.5" aria-hidden="true">
          {icon && <span style={{ color: toneColor[tone] }}>{icon}</span>}
          {tone !== 'default' && <span className="px-dot" style={{ background: toneColor[tone] }} />}
        </span>
      </div>
      <span className="px-num text-[22px] font-bold leading-7 text-[var(--px-ink)]">
        {value}
      </span>
      {hint && <span className="text-[12px] leading-4 text-[var(--px-ink-3)]">{hint}</span>}
    </div>
  );
}

// ─── Section card ─────────────────────────────────────────────────────

export function SectionCard({
  title, description, actions, children, className, contentClassName,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <section className={cn('px-card overflow-hidden', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--px-border)] px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-bold leading-5">{title}</h2>}
            {description && <p className="text-[12px] leading-4 text-[var(--px-ink-3)]">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={contentClassName}>{children}</div>
    </section>
  );
}

// ─── States ───────────────────────────────────────────────────────────

export function EmptyState({
  icon, title, description, action,
}: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && (
        <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-[var(--px-neutral-soft)] text-[var(--px-ink-3)]" aria-hidden="true">
          {icon}
        </div>
      )}
      <p className="text-[13px] font-bold">{title}</p>
      {description && <p className="max-w-sm text-[12px] leading-5 text-[var(--px-ink-3)]">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="mb-1 flex size-10 items-center justify-center rounded-full bg-[var(--px-danger-soft)] text-[var(--px-danger-ink)]" aria-hidden="true">
        !
      </div>
      <p className="text-[13px] font-bold text-[var(--px-danger-ink)]">Something went wrong</p>
      <p className="max-w-md text-[12px] leading-5 text-[var(--px-ink-3)]">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-2">
          Try again
        </Button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="p-2" aria-busy="true" aria-label="Loading">
      <div className="space-y-0">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 border-b border-[var(--px-border)] px-3 py-3 last:border-0">
            {Array.from({ length: cols }).map((_, c) => (
              <div
                key={c}
                className={cn('px-skeleton h-3.5', c === 0 ? 'w-24' : 'w-16')}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="px-card space-y-2 p-4">
          <div className="px-skeleton h-3 w-20" />
          <div className="px-skeleton h-6 w-16" />
        </div>
      ))}
    </div>
  );
}

// ─── Search input ─────────────────────────────────────────────────────

export function SearchInput({
  value, onChange, placeholder, className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--px-ink-4)]" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? 'Search…'}
        aria-label={placeholder ?? 'Search'}
        className="h-[var(--px-control-h)] w-full rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] pl-8 pr-8 text-[13px] text-[var(--px-ink)] placeholder:text-[var(--px-ink-4)] focus:border-[var(--px-primary)] focus:outline-none focus:ring-[3px] focus:ring-[rgb(48_86_211_/_0.18)]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-[var(--px-ink-4)] hover:text-[var(--px-ink-2)]"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

// ─── Relative time (auto-refreshing) ──────────────────────────────────

export function RelativeTime({ iso, className }: { iso: string | null; className?: string }) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  return <span className={cn('whitespace-nowrap', className)}>{relativeTime(iso)}</span>;
}

// ─── Tabs with counts (queue + filter bars) ───────────────────────────

export function CountTabs<T extends string>({
  tabs, value, onChange, 'aria-label': ariaLabel,
}: {
  tabs: { id: T; label: string; count?: number; tone?: 'danger' | 'warning' | 'violet' }[];
  value: T;
  onChange: (v: T) => void;
  'aria-label'?: string;
}) {
  /* Motion pattern 02 — the active pill glides between tabs as a shared
     element (framer layoutId), which stays correct even when the tab row
     wraps to a second line (something a CSS translate indicator cannot
     do). Under prefers-reduced-motion the pill renders statically in the
     active tab — identical visuals, no movement. */
  const group = useId();
  const reduce = useReducedMotion();
  return (
    <div role="tablist" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1">
      {tabs.map((t) => {
        const active = t.id === value;
        const countTone =
          t.tone === 'danger' ? 'var(--px-danger-soft)' :
          t.tone === 'warning' ? 'var(--px-warning-soft)' :
          t.tone === 'violet' ? 'var(--px-violet-soft)' :
          'var(--px-neutral-soft)';
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={cn(
              'relative inline-flex h-[30px] items-center gap-1.5 rounded-full border px-3 text-[12px] font-bold transition-colors',
              active
                ? 'border-transparent bg-transparent text-[var(--px-primary)]'
                : 'border-transparent text-[var(--px-ink-3)] hover:bg-[var(--px-neutral-soft)] hover:text-[var(--px-ink-2)]',
            )}
          >
            {active && (
              reduce ? (
                <span aria-hidden="true" className="absolute inset-0 rounded-full border border-[var(--px-primary)] bg-[var(--px-primary-soft)]" />
              ) : (
                <motion.span
                  aria-hidden="true"
                  layoutId={`count-tabs-${group}`}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute inset-0 rounded-full border border-[var(--px-primary)] bg-[var(--px-primary-soft)]"
                />
              )
            )}
            {t.label}
            {typeof t.count === 'number' && (
              <span
                className={cn('px-num relative rounded-full px-1.5 text-[11px] leading-[17px] font-bold', active ? 'text-[var(--px-primary)]' : 'text-[var(--px-ink-3)]')}
                style={{ background: active ? 'var(--px-surface)' : countTone }}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ─── Detail drawer ────────────────────────────────────────────────────

export function DetailDrawer({
  open, onOpenChange, title, eyebrow, children, footer, wide,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  eyebrow?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className={cn(
          'flex w-full flex-col gap-0 border-l border-[var(--px-border)] bg-[var(--px-bg)] p-0 sm:max-w-none',
          wide ? 'sm:w-[560px]' : 'sm:w-[440px]',
        )}
        style={{ boxShadow: 'var(--px-shadow-pop)' }}
      >
        <SheetHeader className="space-y-0.5 border-b border-[var(--px-border)] bg-[var(--px-surface)] px-5 py-4">
          {eyebrow && <p className="px-eyebrow">{eyebrow}</p>}
          <SheetTitle className="text-left text-[15px] font-bold leading-5">{title}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>
        {footer && (
          <footer className="border-t border-[var(--px-border)] bg-[var(--px-surface)] px-5 py-3">
            {footer}
          </footer>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ─── Confirm dialog ───────────────────────────────────────────────────

export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel, onConfirm, destructive, busy,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  destructive?: boolean;
  busy?: boolean;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="border-[var(--px-border)] sm:max-w-[400px]">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-[15px]">{title}</AlertDialogTitle>
          <AlertDialogDescription className="text-[13px] leading-5 text-[var(--px-ink-3)]">
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-8 text-[13px]">Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
            disabled={busy}
            className={cn('h-8 text-[13px]', destructive && 'bg-[var(--px-danger-ink)] hover:bg-[#93261d]')}
          >
            {busy ? 'Working…' : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ─── API action button ────────────────────────────────────────────────

export function useApiAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (
      fn: () => Promise<Response>,
      opts?: { successMessage?: (data: { ok: boolean; data?: unknown; error?: string }) => string | null | undefined; onDone?: (data: unknown) => void },
    ) => {
      setBusy(true);
      try {
        const res = await fn();
        const body = (await res.json().catch(() => ({ ok: false, error: 'Invalid server response' }))) as {
          ok: boolean; data?: unknown; error?: string; message?: string;
        };
        if (!res.ok || !body.ok) {
          toast.error(body.error ?? `Request failed (${res.status})`);
          return null;
        }
        const data = body.data as { message?: string } | undefined;
        const custom = opts?.successMessage?.(body as never);
        const msg = custom ?? data?.message ?? 'Done';
        if (msg) toast.success(msg);
        opts?.onDone?.(body.data);
        return body.data;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Network error — check your connection');
        return null;
      } finally {
        setBusy(false);
      }
    },
    [],
  );
  return { busy, run };
}

// ─── Activity timeline ────────────────────────────────────────────────

export function ActivityTimeline({
  items,
}: {
  items: { id: string; title: string; detail?: string; actor?: string; at: string; tone?: 'default' | 'success' | 'danger' }[];
}) {
  return (
    <ol className="relative space-y-0">
      {items.map((item, i) => {
        const last = i === items.length - 1;
        const dotColor =
          item.tone === 'success' ? 'var(--px-success-ink)' :
          item.tone === 'danger' ? 'var(--px-danger-ink)' :
          'var(--px-primary)';
        return (
          <li key={item.id} className="relative flex gap-3 pb-4 last:pb-0">
            {!last && <span className="absolute left-[5px] top-4 h-full w-px bg-[var(--px-border)]" aria-hidden="true" />}
            <span className="relative mt-1.5 flex size-[11px] flex-none rounded-full border-2" style={{ borderColor: dotColor, background: 'var(--px-surface)' }} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[13px] font-bold leading-5">{item.title}</p>
                <time className="px-num flex-none text-[11px] text-[var(--px-ink-4)]">{dateTime(item.at)}</time>
              </div>
              {item.detail && <p className="text-[12px] leading-4 text-[var(--px-ink-3)]">{item.detail}</p>}
              {item.actor && <p className="mt-0.5 text-[11px] text-[var(--px-ink-4)]">by {item.actor}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ─── Key/value row ────────────────────────────────────────────────────

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-[var(--px-border)] py-2 last:border-0">
      <dt className="flex-none text-[12px] font-normal text-[var(--px-ink-3)]">{label}</dt>
      <dd className="min-w-0 text-right text-[13px] font-bold text-[var(--px-ink)]">{children}</dd>
    </div>
  );
}

// ─── Small label chip ─────────────────────────────────────────────────

export function Chip({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center rounded-[var(--px-radius-sm)] border border-[var(--px-border)] bg-[var(--px-surface-2)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--px-ink-2)]"
    >
      {children}
    </span>
  );
}

/** Color mode chip: colored dot + label, never color alone. */
export function ColorModeChip({ mode }: { mode: string | null }) {
  if (!mode) return <span className="text-[var(--px-ink-4)]">—</span>;
  const color = mode.toUpperCase() === 'COLOR' || mode === 'color' ? '#d92d20' : '#475467';
  const label = mode.toUpperCase() === 'COLOR' || mode === 'color' ? 'Color' : 'B&W';
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[var(--px-ink-2)]">
      <span className="px-dot" style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

// ─── Scrollable list container ────────────────────────────────────────

export function ScrollArea({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} className={cn('overflow-y-auto', className)}>
      {children}
    </div>
  );
}

// Re-export for convenience in views.
export { Input as PxInput };
