'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Shop settings.
 *
 * Shop profile, payments & billing and availability, edited as a dirty-
 * tracked local copy seeded from /api/console/settings. Only changed
 * fields are PATCHed back; the success note shows the server's
 * updatedAt once the save is confirmed.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { ErrorState, PageHeader, SectionCard, timeOnly, useApiAction } from '../kit';
import { useConsoleFetch } from '../data';
import type { SettingsResponse } from '../types';

// ─── Editable settings shape ──────────────────────────────────────────

type EditableSettings = {
  name: string;
  description: string;
  fullAddress: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  upiId: string;
  upiPayeeName: string;
  paymentMode: string;
  urgencySurchargePaise: number;
  acceptingOrders: boolean;
  isOpen: boolean;
  businessHours: string;
};

const EMPTY_SETTINGS: EditableSettings = {
  name: '',
  description: '',
  fullAddress: '',
  city: '',
  state: '',
  pincode: '',
  phone: '',
  upiId: '',
  upiPayeeName: '',
  paymentMode: 'UPI_THEN_PRINT',
  urgencySurchargePaise: 0,
  acceptingOrders: true,
  isOpen: true,
  businessHours: '',
};

const PAYMENT_MODES = [
  { value: 'UPI_THEN_PRINT', label: 'UPI before print' },
  { value: 'PRINT_THEN_PAY', label: 'Print, then pay' },
  { value: 'BOTH', label: 'Both' },
];

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const toEditable = (s: Record<string, unknown>): EditableSettings => ({
  name: str(s.name),
  description: str(s.description),
  fullAddress: str(s.fullAddress),
  city: str(s.city),
  state: str(s.state),
  pincode: str(s.pincode),
  phone: str(s.phone),
  upiId: str(s.upiId),
  upiPayeeName: str(s.upiPayeeName),
  paymentMode: str(s.paymentMode) || 'UPI_THEN_PRINT',
  urgencySurchargePaise: typeof s.urgencySurchargePaise === 'number' ? s.urgencySurchargePaise : 0,
  acceptingOrders: s.acceptingOrders === true,
  isOpen: s.isOpen === true,
  businessHours: str(s.businessHours),
});

/** Content signature — drives dirty tracking and reseed decisions. */
const settingsSig = (s: EditableSettings): string =>
  JSON.stringify([
    s.name, s.description, s.fullAddress, s.city, s.state, s.pincode, s.phone,
    s.upiId, s.upiPayeeName, s.paymentMode, s.urgencySurchargePaise,
    s.acceptingOrders, s.isOpen, s.businessHours,
  ]);

// ─── Shared class strings (px tokens only) ────────────────────────────

const inputCls =
  'h-[var(--px-control-h)] w-full rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] px-2.5 text-[13px] text-[var(--px-ink)] placeholder:text-[var(--px-ink-4)] focus:border-[var(--px-primary)] focus:outline-none';
const textareaCls =
  'w-full rounded-[var(--px-radius-sm)] border border-[var(--px-border-strong)] bg-[var(--px-surface)] p-2.5 text-[13px] text-[var(--px-ink)] placeholder:text-[var(--px-ink-4)] focus:border-[var(--px-primary)] focus:outline-none';

// ─── Component ────────────────────────────────────────────────────────

export function SettingsView() {
  const { data, error, loading, refetch } = useConsoleFetch<SettingsResponse>('/api/console/settings');
  const { busy, run } = useApiAction();

  const [edited, setEdited] = useState<EditableSettings>(EMPTY_SETTINGS);
  const [original, setOriginal] = useState<EditableSettings>(EMPTY_SETTINGS);
  const [ready, setReady] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const lastSeededRef = useRef<unknown>(null);

  // Seed the editor when fresh data arrives. A refresh never clobbers
  // unsaved edits: new data is only applied while the editor is clean.
  useEffect(() => {
    if (!data) return;
    if (lastSeededRef.current === data) return;
    const incoming = toEditable(data.settings);
    if (settingsSig(incoming) === settingsSig(original)) {
      lastSeededRef.current = data;
      return;
    }
    if (settingsSig(edited) !== settingsSig(original)) return; // keep unsaved edits
    lastSeededRef.current = data;
    setOriginal(incoming);
    setEdited({ ...incoming });
    setReady(true);
  }, [data, edited, original]);

  const dirty = settingsSig(edited) !== settingsSig(original);
  const nameInvalid = edited.name.trim().length < 2;

  const update = <K extends keyof EditableSettings>(key: K, value: EditableSettings[K]) =>
    setEdited((s) => ({ ...s, [key]: value }));

  const reset = () => setEdited({ ...original });

  /** Only fields that actually changed are sent — PATCH is partial. */
  const diff = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (edited.name !== original.name) out.name = edited.name;
    if (edited.description !== original.description) out.description = edited.description;
    if (edited.fullAddress !== original.fullAddress) out.fullAddress = edited.fullAddress;
    if (edited.city !== original.city) out.city = edited.city;
    if (edited.state !== original.state) out.state = edited.state;
    if (edited.pincode !== original.pincode) out.pincode = edited.pincode;
    if (edited.phone !== original.phone) out.phone = edited.phone;
    if (edited.upiId !== original.upiId) out.upiId = edited.upiId;
    if (edited.upiPayeeName !== original.upiPayeeName) out.upiPayeeName = edited.upiPayeeName;
    if (edited.paymentMode !== original.paymentMode) out.paymentMode = edited.paymentMode;
    if (edited.urgencySurchargePaise !== original.urgencySurchargePaise) {
      out.urgencySurchargePaise = edited.urgencySurchargePaise;
    }
    if (edited.acceptingOrders !== original.acceptingOrders) out.acceptingOrders = edited.acceptingOrders;
    if (edited.isOpen !== original.isOpen) out.isOpen = edited.isOpen;
    if (edited.businessHours !== original.businessHours) out.businessHours = edited.businessHours;
    return out;
  };

  const save = async () => {
    if (!dirty || busy || nameInvalid) return;
    const changed = diff();
    if (Object.keys(changed).length === 0) return;
    await run(
      () =>
        authFetch('/api/console/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(changed),
        }),
      {
        onDone: (d) => {
          setSavedAt((d as { updatedAt?: string } | null)?.updatedAt ?? new Date().toISOString());
          // The editor already mirrors what was sent; the refetch that
          // follows normalizes server-trimmed values.
          setOriginal({ ...edited });
          void refetch();
        },
      },
    );
  };

  // ── States ──

  if (loading && !data) return <SettingsSkeleton />;
  if (error && !ready) return <ErrorState message={error} onRetry={() => void refetch()} />;
  if (!ready) return <SettingsSkeleton />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Settings"
        description="Shop profile, payments and availability"
        actions={
          <>
            {dirty && <UnsavedChip />}
            {dirty && (
              <Button variant="outline" size="sm" className="h-8 text-[13px]" onClick={reset} disabled={busy}>
                Reset
              </Button>
            )}
            <Button
              size="sm"
              className="h-8 bg-[var(--px-primary)] text-[13px] text-[var(--px-primary-ink)] hover:bg-[var(--px-primary-hover)]"
              onClick={() => void save()}
              disabled={!dirty || busy || nameInvalid}
            >
              Save changes
            </Button>
          </>
        }
      />

      {savedAt && !dirty && (
        <p
          role="status"
          className="flex items-center gap-1.5 text-[12px] font-bold"
          style={{ color: 'var(--px-success-ink)' }}
        >
          <CheckCircle2 className="size-3.5" aria-hidden="true" />
          Settings saved · {timeOnly(savedAt)}
        </p>
      )}

      <div className="max-w-3xl space-y-4">
        {/* ── Shop profile ── */}
        <SectionCard title="Shop profile" description="How your shop appears to customers">
          <div className="grid gap-4 p-4 md:grid-cols-2">
            <Field
              label="Shop name"
              htmlFor="settings-name"
              error={nameInvalid ? 'Shop name must be at least 2 characters.' : undefined}
            >
              <input
                id="settings-name"
                type="text"
                value={edited.name}
                onChange={(e) => update('name', e.target.value)}
                className={inputCls}
                placeholder="e.g. MG Road Print Studio"
              />
            </Field>
            <Field label="Phone" htmlFor="settings-phone">
              <input
                id="settings-phone"
                type="tel"
                value={edited.phone}
                onChange={(e) => update('phone', e.target.value)}
                className={inputCls}
                placeholder="+91 98450 12345"
              />
            </Field>
            <Field label="Description" htmlFor="settings-description" className="md:col-span-2">
              <textarea
                id="settings-description"
                rows={3}
                value={edited.description}
                onChange={(e) => update('description', e.target.value)}
                className={textareaCls}
                placeholder="Documents, photos, binding and stationery — same-day pickup."
              />
            </Field>
            <Field label="Full address" htmlFor="settings-full-address" className="md:col-span-2">
              <input
                id="settings-full-address"
                type="text"
                value={edited.fullAddress}
                onChange={(e) => update('fullAddress', e.target.value)}
                className={inputCls}
                placeholder="Street, area, landmark"
              />
            </Field>
            <Field label="City" htmlFor="settings-city">
              <input
                id="settings-city"
                type="text"
                value={edited.city}
                onChange={(e) => update('city', e.target.value)}
                className={inputCls}
                placeholder="Bengaluru"
              />
            </Field>
            <Field label="State" htmlFor="settings-state">
              <input
                id="settings-state"
                type="text"
                value={edited.state}
                onChange={(e) => update('state', e.target.value)}
                className={inputCls}
                placeholder="Karnataka"
              />
            </Field>
            <Field label="PIN code" htmlFor="settings-pincode">
              <input
                id="settings-pincode"
                type="text"
                inputMode="numeric"
                value={edited.pincode}
                onChange={(e) => update('pincode', e.target.value)}
                className={inputCls}
                placeholder="560001"
              />
            </Field>
          </div>
        </SectionCard>

        {/* ── Payments & billing ── */}
        <SectionCard title="Payments & billing" description="Where customers pay and what urgency costs">
          <div className="grid gap-4 p-4 md:grid-cols-2">
            <Field label="UPI ID" htmlFor="settings-upi-id" hint="Payments are collected to this VPA.">
              <input
                id="settings-upi-id"
                type="text"
                value={edited.upiId}
                onChange={(e) => update('upiId', e.target.value)}
                className={inputCls}
                placeholder="shopname@upi"
              />
            </Field>
            <Field label="UPI payee name" htmlFor="settings-upi-payee">
              <input
                id="settings-upi-payee"
                type="text"
                value={edited.upiPayeeName}
                onChange={(e) => update('upiPayeeName', e.target.value)}
                className={inputCls}
                placeholder="Name shown on the payment request"
              />
            </Field>
            <Field label="Payment mode" htmlFor="settings-payment-mode">
              <Select value={edited.paymentMode} onValueChange={(v) => update('paymentMode', v)}>
                <SelectTrigger
                  id="settings-payment-mode"
                  className="w-full rounded-[var(--px-radius-sm)] px-2.5 text-[13px] shadow-none"
                  style={{
                    height: 'var(--px-control-h)',
                    borderColor: 'var(--px-border-strong)',
                    background: 'var(--px-surface)',
                    color: 'var(--px-ink)',
                  }}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-[var(--px-border)]" style={{ background: 'var(--px-surface)', color: 'var(--px-ink)' }}>
                  {PAYMENT_MODES.map((m) => (
                    <SelectItem key={m.value} value={m.value} className="text-[13px] focus:bg-[var(--px-primary-soft)] focus:text-[var(--px-primary)]">
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Urgency surcharge (₹)" htmlFor="settings-urgency" hint="Flat amount added to urgent orders.">
              <input
                id="settings-urgency"
                type="number"
                inputMode="decimal"
                step={0.5}
                min={0.5}
                value={edited.urgencySurchargePaise / 100}
                onChange={(e) => update('urgencySurchargePaise', Math.round(Number(e.target.value) * 100))}
                className={`${inputCls} px-num`}
              />
            </Field>
          </div>
        </SectionCard>

        {/* ── Availability ── */}
        <SectionCard title="Availability" description="Pause ordering or mark the shop closed">
          <div className="space-y-4 p-4">
            {edited.acceptingOrders === false && (
              <p
                role="status"
                className="flex items-start gap-2 rounded-[var(--px-radius-sm)] border px-3 py-2.5 text-[12px] font-bold leading-5"
                style={{
                  background: 'var(--px-warning-soft)',
                  borderColor: 'var(--px-warning-border)',
                  color: 'var(--px-warning-ink)',
                }}
              >
                <AlertTriangle className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
                Your shop is paused — customers cannot place new orders until you switch this back on.
              </p>
            )}
            <div className="divide-y divide-[var(--px-border)]">
              <ToggleRow
                title="Accepting new orders"
                description="When off, customers cannot place orders at your shop."
                checked={edited.acceptingOrders}
                onCheckedChange={(v) => update('acceptingOrders', v)}
                ariaLabel="Accepting new orders"
              />
              <ToggleRow
                title="Shop currently open"
                description="Open status is shown to customers on your listings."
                checked={edited.isOpen}
                onCheckedChange={(v) => update('isOpen', v)}
                ariaLabel="Shop currently open"
              />
            </div>
            <Field
              label="Business hours"
              htmlFor="settings-business-hours"
              hint="Shown on your listing, e.g. Mon–Sat 09:00–20:30."
            >
              <input
                id="settings-business-hours"
                type="text"
                value={edited.businessHours}
                onChange={(e) => update('businessHours', e.target.value)}
                className={inputCls}
                placeholder="Mon–Sat 09:00–20:30"
              />
            </Field>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

// ─── Local subcomponents ──────────────────────────────────────────────

function UnsavedChip() {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold"
      style={{
        background: 'var(--px-warning-soft)',
        borderColor: 'var(--px-warning-border)',
        color: 'var(--px-warning-ink)',
      }}
    >
      <span className="px-dot" style={{ background: 'var(--px-warning-ink)' }} aria-hidden="true" />
      Unsaved changes
    </span>
  );
}

function Field({
  label, htmlFor, hint, error, className, children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1 block text-[12px] font-bold text-[var(--px-ink-2)]">
        {label}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-[12px] leading-4 text-[var(--px-ink-3)]">{hint}</p>}
      {error && (
        <p className="mt-1 text-[12px] font-bold leading-4 text-[var(--px-danger-ink)]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function ToggleRow({
  title, description, checked, onCheckedChange, ariaLabel,
}: {
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-[13px] font-bold">{title}</p>
        <p className="text-[12px] leading-4 text-[var(--px-ink-3)]">{description}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-label={ariaLabel}
        className="data-[state=checked]:bg-[var(--px-primary)]"
      />
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="space-y-2">
        <div className="px-skeleton h-7 w-36" />
        <div className="px-skeleton h-4 w-72" />
      </div>
      <div className="px-card max-w-3xl space-y-3 p-4">
        <div className="px-skeleton h-4 w-20" />
        <div className="px-skeleton h-[34px] w-full" />
        <div className="px-skeleton h-[34px] w-full" />
        <div className="px-skeleton h-20 w-full" />
      </div>
      <div className="px-card max-w-3xl space-y-3 p-4">
        <div className="px-skeleton h-4 w-28" />
        <div className="px-skeleton h-[34px] w-full" />
        <div className="px-skeleton h-[34px] w-full" />
      </div>
    </div>
  );
}
