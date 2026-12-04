'use client';

import { authFetch } from '../auth';

/**
 * PRINTELYX operator console — Account.
 *
 * The operator's own profile (editable name/phone with dirty-state
 * saving), an honest note about platform-managed security controls, and
 * the staff access list for the shop.
 */

import { useEffect, useState } from 'react';
import { RotateCcw, Save, ShieldCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Chip, EmptyState, ErrorState, KeyValue, PageHeader, PxInput, RelativeTime,
  SectionCard, TableSkeleton, dateTime, useApiAction,
} from '../kit';
import { useConsoleFetch } from '../data';
import type { AccountResponse } from '../types';

function initialsOf(name: string | null, email: string): string {
  const source = (name ?? '').trim() || email;
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function roleLabel(role: string): string {
  if (role === 'owner') return 'Owner';
  if (role === 'operator') return 'Operator';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

const FIELD_CLASS =
  'h-[var(--px-control-h)] rounded-[var(--px-radius-sm)] border-[var(--px-border-strong)] bg-[var(--px-surface)] text-[13px] text-[var(--px-ink)] focus-visible:border-[var(--px-primary)] focus-visible:ring-[3px] focus-visible:ring-[rgb(48_86_211_/_0.18)]';

export function AccountView() {
  const { data, error, loading, refetch } = useConsoleFetch<AccountResponse>('/api/console/account');
  const { busy, run } = useApiAction();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [seededFor, setSeededFor] = useState<string | null>(null);

  const user = data?.user ?? null;

  // Seed editable fields once per signed-in user; never clobber in-flight edits.
  useEffect(() => {
    if (user && seededFor !== user.id) {
      setName(user.name ?? '');
      setPhone(user.phone ?? '');
      setSeededFor(user.id);
    }
  }, [user, seededFor]);

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="px-skeleton h-7 w-44" />
        <div className="px-card max-w-lg space-y-4 p-4">
          <div className="flex items-center gap-3">
            <div className="px-skeleton size-10 flex-none rounded-full" />
            <div className="space-y-1.5">
              <div className="px-skeleton h-3.5 w-32" />
              <div className="px-skeleton h-3 w-44" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="px-skeleton h-[var(--px-control-h)]" />
            <div className="px-skeleton h-[var(--px-control-h)]" />
          </div>
          <div className="px-skeleton h-9" />
        </div>
        <div className="px-card overflow-hidden">
          <div className="border-b border-[var(--px-border)] px-4 py-3">
            <div className="px-skeleton h-4 w-20" />
          </div>
          <TableSkeleton rows={3} cols={4} />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return <ErrorState message={error} onRetry={() => void refetch()} />;
  }

  if (!user) return null;

  const savedName = user.name ?? '';
  const savedPhone = user.phone ?? '';
  const nameDirty = name !== savedName;
  const phoneDirty = phone !== savedPhone;
  const dirty = nameDirty || phoneDirty;
  const trimmedName = name.trim();
  const nameValid = trimmedName.length >= 2;
  const canSave = !busy && dirty && (!nameDirty || nameValid);

  const save = () => {
    if (!canSave) return;
    const payload: { name?: string; phone?: string } = {};
    if (nameDirty) payload.name = trimmedName;
    if (phoneDirty) payload.phone = phone.trim();
    if (Object.keys(payload).length === 0) return;
    void run(
      () =>
        authFetch('/api/console/account', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
      { onDone: () => void refetch() },
    );
  };

  const reset = () => {
    setName(savedName);
    setPhone(savedPhone);
  };

  const staff = (data?.staff ?? []).filter((s) => s.id !== user.id);

  return (
    <div className="space-y-5">
      <PageHeader title="Account" description="Your operator profile and staff access." />

      {/* ── Profile ── */}
      <SectionCard
        title="Profile"
        description="Shown on audit entries and shop records"
        className="max-w-lg"
      >
        <form className="space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="flex items-center gap-3">
            <span
              className="flex size-10 flex-none items-center justify-center rounded-full text-[14px] font-bold"
              style={{ background: 'var(--px-primary-soft)', color: 'var(--px-primary)' }}
              aria-hidden="true"
            >
              {initialsOf(user.name, user.email)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-bold leading-5">{user.name ?? user.email}</p>
              <p className="truncate text-[12px] text-[var(--px-ink-3)]">{user.email}</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="account-name" className="block text-[12px] font-bold text-[var(--px-ink-2)]">
                Name
              </label>
              <PxInput
                id="account-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                aria-invalid={nameDirty && !nameValid}
                className={FIELD_CLASS}
              />
              {nameDirty && !nameValid && (
                <p role="alert" className="text-[11px] font-bold text-[var(--px-danger-ink)]">
                  Name must be at least 2 characters.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="account-phone" className="block text-[12px] font-bold text-[var(--px-ink-2)]">
                Phone
              </label>
              <PxInput
                id="account-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                className={FIELD_CLASS}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span id="account-email-label" className="block text-[12px] font-bold text-[var(--px-ink-2)]">
              Email
            </span>
            <p
              className="px-card-inset px-3 py-2 text-[13px] leading-5 text-[var(--px-ink)]"
              aria-labelledby="account-email-label"
            >
              {user.email}
            </p>
            <p className="text-[11px] text-[var(--px-ink-4)]">Managed by platform</p>
          </div>

          <dl>
            <KeyValue label="Role">
              <Chip>{roleLabel(user.role)}</Chip>
            </KeyValue>
            <KeyValue label="Last sign-in">{dateTime(user.lastLoginAt)}</KeyValue>
          </dl>

          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={!canSave}>
              <Save className="size-4" aria-hidden="true" />
              {busy ? 'Saving…' : 'Save changes'}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={reset} disabled={!dirty || busy}>
              <RotateCcw className="size-4" aria-hidden="true" />
              Reset
            </Button>
          </div>
        </form>
      </SectionCard>

      {/* ── Sign-in security ── */}
      <SectionCard title="Sign-in security" className="max-w-lg">
        <div className="p-4">
          <p className="px-card-inset flex items-start gap-3 p-4 text-[12px] leading-5 text-[var(--px-ink-3)]">
            <ShieldCheck className="mt-0.5 size-4 flex-none text-[var(--px-ink-4)]" aria-hidden="true" />
            <span>
              Password changes and device sign-out are managed by the platform security settings.
              This preview console does not expose them.
            </span>
          </p>
        </div>
      </SectionCard>

      {/* ── Staff ── */}
      <SectionCard title="Staff" description="Other people with access to this shop's console">
        {staff.length === 0 ? (
          <EmptyState
            icon={<Users className="size-5" />}
            title="Just you — no additional staff yet"
            description="Operators you add to the shop will be listed here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="px-table">
              <caption className="sr-only">Staff members</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Last active</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((s) => (
                  <tr key={s.id}>
                    <td className="font-bold text-[var(--px-ink)]">{s.name ?? s.email}</td>
                    <td className="max-w-[240px] truncate">{s.email}</td>
                    <td>
                      <Chip>{roleLabel(s.role)}</Chip>
                    </td>
                    <td>
                      {s.lastLoginAt ? (
                        <RelativeTime iso={s.lastLoginAt} />
                      ) : (
                        <span className="text-[var(--px-ink-4)]">Never</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
