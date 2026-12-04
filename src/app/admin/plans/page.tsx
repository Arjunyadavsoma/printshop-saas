'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  RefreshCw,
  AlertCircle,
  Layers,
  Plus,
  Copy,
  Rocket,
  Archive,
  GitCompare,
  Users,
  Loader2,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  unwrap,
  type AdminPlansResponse,
  type AdminPlanItem,
  type AdminPlanPrice,
  type AdminPlanMutationResponse,
  type AdminReauthResponse,
} from '@/components/portal/admin-types';
// Pure code registry (no server deps) — the single source for the feature
// checkbox list + quota labels, same module the server validates against.
import { FEATURE_REGISTRY, QUOTA_FEATURE_KEYS } from '@/lib/subscriptions/features';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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

/** Integer paise → ₹ display (floats ONLY for rendering, never for submits). */
function rupees(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

/** Status badge — text carries the state (never color-alone). */
function PlanStatusBadge({ status }: { status: string }) {
  if (status === 'published') {
    return <Badge variant="outline" className="border-success-border bg-success-soft font-medium text-success">published</Badge>;
  }
  if (status === 'archived') {
    return <Badge variant="outline" className="text-muted-foreground">archived</Badge>;
  }
  return <Badge variant="outline" className="border-info-border bg-info-soft font-medium text-info">draft</Badge>;
}

const PERIOD_LABEL: Record<string, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};

const QUOTA_LABEL: Record<string, string> = {
  maxDevices: 'Device limit',
  maxPrinters: 'Printer limit',
  maxStaffUsers: 'Staff accounts limit',
};

/** One editable working-price row (₹ inputs; converted to integer paise on
 * submit with Math.round — display floats never round-trip to the server). */
interface PriceRowDraft {
  billingPeriod: string;
  amountRupees: string;
  saleRupees: string;
  regionCode: string;
  active: boolean;
}

function toDraftRows(prices: AdminPlanPrice[]): PriceRowDraft[] {
  return prices.map((p) => ({
    billingPeriod: p.billingPeriod,
    amountRupees: p.amountPaise === 0 ? '0' : String(p.amountPaise / 100),
    saleRupees: p.saleAmountPaise === null ? '' : String(p.saleAmountPaise / 100),
    regionCode: p.regionCode ?? '',
    active: p.active,
  }));
}

/**
 * /admin/plans — the plan catalogue editor (Phase E.4).
 *
 * Server-enforced surface (this UI only PRESENTS the rules; it never is the
 * rule): list/create/duplicate + prices are `plans.write`; publish + archive
 * additionally require step-up re-auth (the password prompt below calls
 * POST /api/v1/admin/reauth and passes x-stepup-token — the route verifies
 * it server-side). Published versions render read-only: immutability is a
 * server contract (the repository has no update path), so the editor only
 * ever edits the DRAFT working copy + the WORKING price set that the next
 * publish will snapshot.
 */
export default function AdminPlansPage() {
  const api = useApiClient();
  const [plans, setPlans] = useState<AdminPlanItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = useMemo(
    () => plans.find((p) => p.id === selectedId) ?? null,
    [plans, selectedId],
  );

  // Draft-editor form state (draft plans only).
  const [formKey, setFormKey] = useState('');
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formFeatures, setFormFeatures] = useState<string[]>([]);
  const [formQuotas, setFormQuotas] = useState<Record<string, string>>({});

  // Working price editor state.
  const [priceRows, setPriceRows] = useState<PriceRowDraft[]>([]);

  // Create-plan dialog.
  const [createOpen, setCreateOpen] = useState(false);
  const [createKey, setCreateKey] = useState('');
  const [createName, setCreateName] = useState('');
  const [createDescription, setCreateDescription] = useState('');

  // Step-up dialog (publish/archive): password → reauth → action with token.
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpAction, setStepUpAction] = useState<'publish' | 'archive' | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.request<unknown>('GET', '/api/v1/admin/plans');
      const data = unwrap<AdminPlansResponse>(res);
      setPlans(data.plans ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load plans');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  // Sync the editor form whenever the selection (or its server state) changes.
  useEffect(() => {
    if (!selected) return;
    setFormKey(selected.key);
    setFormName(selected.name);
    setFormDescription(selected.description ?? '');
    setFormFeatures(selected.entitlements.features);
    setFormQuotas({
      maxDevices: selected.entitlements.quotas.maxDevices === null ? '' : String(selected.entitlements.quotas.maxDevices),
      maxPrinters: selected.entitlements.quotas.maxPrinters === null ? '' : String(selected.entitlements.quotas.maxPrinters),
      maxStaffUsers: selected.entitlements.quotas.maxStaffUsers === null ? '' : String(selected.entitlements.quotas.maxStaffUsers),
    });
    setPriceRows(toDraftRows(selected.workingPrices));
    setActionError(null);
    setNotice(null);
  }, [selected]);

  function selectPlan(id: string) {
    setSelectedId(id);
  }

  async function runAction(label: string, fn: () => Promise<void>): Promise<boolean> {
    setBusy(label);
    setActionError(null);
    setNotice(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Request failed');
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const ok = await runAction('create', async () => {
      const res = await api.request<unknown>('POST', '/api/v1/admin/plans', {
        body: {
          key: createKey.trim(),
          name: createName.trim(),
          description: createDescription.trim() || null,
          entitlements: { features: [], quotas: { maxDevices: null, maxPrinters: null, maxStaffUsers: null } },
        },
      });
      const data = unwrap<AdminPlanMutationResponse>(res);
      setNotice(`Draft plan '${data.plan.key}' created.`);
      setCreateOpen(false);
      setCreateKey('');
      setCreateName('');
      setCreateDescription('');
      await load();
      setSelectedId(data.plan.id);
    });
    if (ok) setCreateOpen(false);
  }

  /** Save the DRAFT working copy (server refuses non-draft with 409). */
  async function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    await runAction('save-draft', async () => {
      const quotas: Record<string, number | null> = {};
      for (const q of QUOTA_FEATURE_KEYS) {
        const raw = formQuotas[q]?.trim();
        quotas[q] = raw === '' ? null : Math.max(1, Math.floor(Number(raw)));
      }
      const res = await api.request<unknown>('PATCH', `/api/v1/admin/plans/${selected.id}`, {
        body: {
          key: formKey.trim(),
          name: formName.trim(),
          description: formDescription.trim() || null,
          entitlements: { features: formFeatures, quotas },
        },
      });
      unwrap<AdminPlanMutationResponse>(res);
      setNotice('Draft saved.');
      await load();
    });
  }

  /** Save the WORKING price set (replace mode; the next publish snapshots it). */
  async function handleSavePrices(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    await runAction('save-prices', async () => {
      const prices = priceRows.map((r) => ({
        billingPeriod: r.billingPeriod,
        amountPaise: Math.round(parseFloat(r.amountRupees || '0') * 100),
        saleAmountPaise: r.saleRupees.trim() === '' ? null : Math.round(parseFloat(r.saleRupees) * 100),
        regionCode: r.regionCode.trim() === '' ? null : r.regionCode.trim(),
        active: r.active,
      }));
      await api.request<unknown>('POST', `/api/v1/admin/plans/${selected.id}/prices`, {
        body: { mode: 'replace', prices },
      });
      setNotice('Working prices saved (the next publish snapshots them).');
      await load();
    });
  }

  function askStepUp(action: 'publish' | 'archive') {
    setStepUpAction(action);
    setStepUpPassword('');
    setStepUpOpen(true);
  }

  /** Confirm the step-up password → mint the proof → run the gated action. */
  async function handleStepUpConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !stepUpAction) return;
    const ok = await runAction(stepUpAction, async () => {
      // 1. Re-prove the password (Phase D.2 endpoint).
      const reauthRes = await api.request<unknown>('POST', '/api/v1/admin/reauth', {
        body: { password: stepUpPassword },
      });
      const { stepUpToken } = unwrap<AdminReauthResponse>(reauthRes);
      // 2. Run the high-risk operation with the proof header.
      await api.request<unknown>(
        'POST',
        `/api/v1/admin/plans/${selected.id}/${stepUpAction}`,
        { headers: { 'x-stepup-token': stepUpToken } },
      );
      setNotice(
        stepUpAction === 'publish'
          ? 'New version published — existing subscribers keep their pinned version (grandfathering).'
          : 'Plan archived — published versions remain and keep resolving.',
      );
      setStepUpOpen(false);
      await load();
    });
    if (ok) setStepUpOpen(false);
  }

  async function handleDuplicate() {
    if (!selected) return;
    await runAction('duplicate', async () => {
      const res = await api.request<unknown>('POST', `/api/v1/admin/plans/${selected.id}/duplicate`);
      const data = unwrap<AdminPlanMutationResponse>(res);
      setNotice(`Duplicated as draft '${data.plan.key}'.`);
      await load();
      setSelectedId(data.plan.id);
    });
  }

  // ── Diff view (last two published versions) ────────────────────────────
  const publishedVersions = selected?.versions.filter((v) => v.publishedAt !== null) ?? [];
  const diff = useMemo(() => {
    if (publishedVersions.length < 2) return null;
    const newer = publishedVersions[0];
    const older = publishedVersions[1];
    const changes: Array<{ field: string; before: string; after: string }> = [];
    if (newer.name !== older.name) changes.push({ field: 'Name', before: older.name, after: newer.name });
    if ((newer.description ?? '') !== (older.description ?? '')) {
      changes.push({ field: 'Description', before: older.description ?? '—', after: newer.description ?? '—' });
    }
    const added = newer.entitlements.features.filter((f) => !older.entitlements.features.includes(f));
    const removed = older.entitlements.features.filter((f) => !newer.entitlements.features.includes(f));
    if (added.length) changes.push({ field: 'Features added', before: '—', after: added.join(', ') });
    if (removed.length) changes.push({ field: 'Features removed', before: removed.join(', '), after: '—' });
    for (const q of QUOTA_FEATURE_KEYS) {
      const b = older.entitlements.quotas[q];
      const a = newer.entitlements.quotas[q];
      if (b !== a) {
        changes.push({ field: QUOTA_LABEL[q], before: b === null ? 'unlimited' : String(b), after: a === null ? 'unlimited' : String(a) });
      }
    }
    const priceKey = (p: AdminPlanPrice) => `${p.billingPeriod}|${p.regionCode ?? ''}`;
    const olderPrices = new Map(older.prices.map((p) => [priceKey(p), p]));
    const newerPrices = new Map(newer.prices.map((p) => [priceKey(p), p]));
    for (const [key, p] of newerPrices) {
      const o = olderPrices.get(key);
      const label = `${PERIOD_LABEL[p.billingPeriod] ?? p.billingPeriod}${p.regionCode ? ` (${p.regionCode})` : ''}`;
      if (!o) {
        changes.push({ field: `Price: ${label}`, before: '—', after: rupees(p.saleAmountPaise ?? p.amountPaise) });
      } else if (o.amountPaise !== p.amountPaise || o.saleAmountPaise !== p.saleAmountPaise) {
        changes.push({
          field: `Price: ${label}`,
          before: rupees(o.saleAmountPaise ?? o.amountPaise),
          after: rupees(p.saleAmountPaise ?? p.amountPaise),
        });
      }
    }
    for (const [key, o] of olderPrices) {
      if (!newerPrices.has(key)) {
        changes.push({ field: `Price: ${PERIOD_LABEL[o.billingPeriod] ?? o.billingPeriod}${o.regionCode ? ` (${o.regionCode})` : ''}`, before: rupees(o.amountPaise), after: '—' });
      }
    }
    return { newer, older, changes };
  }, [selected, publishedVersions]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription Plans"
        description={`The plan catalogue: draft → publish (immutable versions) → archive. ${plans.length} plan${plans.length === 1 ? '' : 's'}. Publishing requires your password (step-up) — existing subscribers keep their purchased version.`}
        actions={
          <div className="flex gap-2">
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
            <Button size="sm" onClick={() => setCreateOpen(true)} className="min-h-[44px] gap-2">
              <Plus className="size-4" aria-hidden="true" />
              New draft plan
            </Button>
          </div>
        }
      />

      {error && (
        <Card className="border-danger-border bg-danger-soft">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load plans</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Plan list */}
      <Card className="bg-surface">
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={6} cols={6} />
            </div>
          ) : plans.length === 0 ? (
            <EmptyState
              icon={<Layers className="size-6" aria-hidden="true" />}
              title="No plans yet"
              description="Create a draft plan, set its entitlements + prices, then publish version 1. Seed the catalogue (prisma/subscription-seed.ts) to map the installed base."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Latest version</TableHead>
                    <TableHead className="hidden md:table-cell">Cohort (shops)</TableHead>
                    <TableHead className="hidden lg:table-cell">Monthly / Yearly</TableHead>
                    <TableHead className="hidden lg:table-cell">Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {plans.map((p) => {
                    const monthly = p.latestVersion?.prices.find((x) => x.billingPeriod === 'monthly' && !x.regionCode && x.active);
                    const yearly = p.latestVersion?.prices.find((x) => x.billingPeriod === 'yearly' && !x.regionCode && x.active);
                    return (
                      <TableRow
                        key={p.id}
                        onClick={() => selectPlan(p.id)}
                        className={`cursor-pointer ${selectedId === p.id ? 'bg-muted/60' : ''}`}
                      >
                        <TableCell>
                          <span className="block text-sm font-medium text-foreground">{p.name}</span>
                          <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
                        </TableCell>
                        <TableCell><PlanStatusBadge status={p.status} /></TableCell>
                        <TableCell className="text-sm tabular-nums">
                          {p.latestVersion ? `v${p.latestVersion.version}` : '—'}
                        </TableCell>
                        <TableCell className="hidden text-sm tabular-nums md:table-cell">{p.cohortShopCount}</TableCell>
                        <TableCell className="hidden text-sm tabular-nums lg:table-cell">
                          {monthly ? rupees(monthly.saleAmountPaise ?? monthly.amountPaise) : '—'}
                          {' / '}
                          {yearly ? rupees(yearly.saleAmountPaise ?? yearly.amountPaise) : '—'}
                        </TableCell>
                        <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                          {formatDateTime(p.updatedAt)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {notice && (
        <p className="flex items-start gap-2 text-sm text-success" role="status">
          <Rocket className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}
      {actionError && (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="font-mono text-xs">{actionError}</span>
        </p>
      )}

      {/* ── Editor (selected plan) ── */}
      {selected && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Identity + entitlements */}
          <Card className="bg-surface">
            <CardHeader className="pb-3">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base font-semibold">
                <Layers className="size-4 text-muted-foreground" aria-hidden="true" />
                {selected.name}
                <PlanStatusBadge status={selected.status} />
                <Badge variant="outline" className="font-mono text-xs text-muted-foreground">{selected.key}</Badge>
              </CardTitle>
              <CardDescription className="flex items-center gap-4 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Users className="size-3.5" aria-hidden="true" />
                  {selected.cohortShopCount} shop{selected.cohortShopCount === 1 ? '' : 's'} map to this key
                </span>
                {selected.latestVersion && <span>resolving v{selected.latestVersion.version}</span>}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {selected.status === 'draft' ? (
                <form onSubmit={handleSaveDraft} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="plan-name">Name</Label>
                      <Input id="plan-name" value={formName} onChange={(e) => setFormName(e.target.value)} required maxLength={80} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="plan-key">Key (slug)</Label>
                      <Input id="plan-key" value={formKey} onChange={(e) => setFormKey(e.target.value)} required className="font-mono text-sm" />
                      <p className="text-xs text-muted-foreground">Shops on this tier resolve this plan. Editable only while draft.</p>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="plan-description">Description</Label>
                    <Textarea id="plan-description" value={formDescription} onChange={(e) => setFormDescription(e.target.value)} rows={2} maxLength={500} />
                  </div>

                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Features</legend>
                    {FEATURE_REGISTRY.filter((f) => f.kind === 'boolean').map((f) => (
                      <label key={f.key} className="flex items-start gap-2 text-sm" title={f.description}>
                        <Checkbox
                          checked={formFeatures.includes(f.key)}
                          onCheckedChange={(checked) => {
                            setFormFeatures((prev) =>
                              checked === true ? [...prev, f.key] : prev.filter((k) => k !== f.key),
                            );
                          }}
                          aria-label={f.label}
                          className="mt-0.5"
                        />
                        <span>
                          {f.label}
                          <span className="ml-1 font-mono text-xs text-muted-foreground">{f.key}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>

                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Quotas <span className="font-normal text-muted-foreground">(blank = unlimited)</span></legend>
                    <div className="grid gap-4 sm:grid-cols-3">
                      {QUOTA_FEATURE_KEYS.map((q) => (
                        <div key={q} className="space-y-1.5">
                          <Label htmlFor={`quota-${q}`}>{QUOTA_LABEL[q]}</Label>
                          <Input
                            id={`quota-${q}`}
                            type="number" min={1} step={1}
                            value={formQuotas[q] ?? ''}
                            onChange={(e) => setFormQuotas((prev) => ({ ...prev, [q]: e.target.value }))}
                          />
                        </div>
                      ))}
                    </div>
                  </fieldset>

                  <Button type="submit" disabled={busy !== null} className="min-h-[44px] gap-2">
                    {busy === 'save-draft' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                    Save draft
                  </Button>
                </form>
              ) : (
                <div className="space-y-3 text-sm">
                  <p className="text-muted-foreground">
                    Published/archived plans are locked (immutability): entitlement changes go through
                    Duplicate → edit → publish. Prices for the next version are editable below.
                  </p>
                  <div>
                    <p className="font-medium">Features (v{selected.latestVersion?.version ?? '—'})</p>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {selected.entitlements.features.length > 0 ? selected.entitlements.features.join(', ') : 'none'}
                    </p>
                  </div>
                  <div>
                    <p className="font-medium">Quotas</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {QUOTA_FEATURE_KEYS.map((q) => {
                        const v = selected.entitlements.quotas[q];
                        return `${QUOTA_LABEL[q]}: ${v === null || v === undefined ? 'unlimited' : v}`;
                      }).join(' · ')}
                    </p>
                  </div>
                </div>
              )}

              <div className="mt-6 flex flex-wrap gap-2 border-t pt-4">
                {selected.status !== 'archived' && (
                  <Button
                    size="sm"
                    onClick={() => askStepUp('publish')}
                    disabled={busy !== null}
                    className="min-h-[44px] gap-2"
                  >
                    <Rocket className="size-4" aria-hidden="true" />
                    Publish {selected.latestVersion ? `v${(selected.latestVersion.version ?? 0) + 1}` : 'v1'}
                  </Button>
                )}
                {selected.status !== 'archived' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => askStepUp('archive')}
                    disabled={busy !== null}
                    className="min-h-[44px] gap-2"
                  >
                    <Archive className="size-4" aria-hidden="true" />
                    Archive
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleDuplicate}
                  disabled={busy !== null}
                  className="min-h-[44px] gap-2"
                >
                  <Copy className="size-4" aria-hidden="true" />
                  Duplicate as draft
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Working prices + version history + diff */}
          <div className="space-y-6">
            <Card className="bg-surface">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-semibold">Working prices</CardTitle>
                <CardDescription className="text-sm text-muted-foreground">
                  The price book the NEXT publish snapshots. Integer paise under the hood —
                  enter rupees. Monthly (default region) is required.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {selected.status === 'archived' ? (
                  <p className="text-sm text-muted-foreground">Archived plans cannot change prices.</p>
                ) : (
                  <form onSubmit={handleSavePrices} className="space-y-3">
                    {priceRows.map((row, i) => (
                      <div key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-5">
                        <div className="space-y-1.5">
                          <Label className="text-xs" htmlFor={`period-${i}`}>Period</Label>
                          <select
                            id={`period-${i}`}
                            value={row.billingPeriod}
                            onChange={(e) => setPriceRows((rows) => rows.map((r, j) => j === i ? { ...r, billingPeriod: e.target.value } : r))}
                            className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
                          >
                            {Object.entries(PERIOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs" htmlFor={`amount-${i}`}>List (₹)</Label>
                          <Input id={`amount-${i}`} type="number" min={0} step="0.01" value={row.amountRupees}
                            onChange={(e) => setPriceRows((rows) => rows.map((r, j) => j === i ? { ...r, amountRupees: e.target.value } : r))} required />
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs" htmlFor={`sale-${i}`}>Sale (₹)</Label>
                          <Input id={`sale-${i}`} type="number" min={0} step="0.01" value={row.saleRupees}
                            onChange={(e) => setPriceRows((rows) => rows.map((r, j) => j === i ? { ...r, saleRupees: e.target.value } : r))} />
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs" htmlFor={`region-${i}`}>Region</Label>
                          <Input id={`region-${i}`} placeholder="all" value={row.regionCode}
                            onChange={(e) => setPriceRows((rows) => rows.map((r, j) => j === i ? { ...r, regionCode: e.target.value } : r))} />
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1.5 text-xs">
                            <Checkbox checked={row.active} onCheckedChange={(c) => setPriceRows((rows) => rows.map((r, j) => j === i ? { ...r, active: c === true } : r))} aria-label="Active" />
                            Active
                          </label>
                          <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs"
                            onClick={() => setPriceRows((rows) => rows.filter((_, j) => j !== i))}>
                            Remove
                          </Button>
                        </div>
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="outline" size="sm" className="min-h-[44px]"
                        onClick={() => setPriceRows((rows) => [...rows, { billingPeriod: 'monthly', amountRupees: '0', saleRupees: '', regionCode: '', active: true }])}>
                        <Plus className="size-4" aria-hidden="true" /> Add price
                      </Button>
                      <Button type="submit" size="sm" disabled={busy !== null} className="min-h-[44px] gap-2">
                        {busy === 'save-prices' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                        Save prices
                      </Button>
                    </div>
                  </form>
                )}
              </CardContent>
            </Card>

            {/* Version history */}
            <Card className="bg-surface">
              <CardHeader className="pb-3">
                <CardTitle className="text-base font-semibold">Version history</CardTitle>
                <CardDescription className="text-sm text-muted-foreground">
                  Published versions are immutable — subscribers keep the version they bought.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {selected.versions.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground">No versions yet — publish v1 to create the first.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Version</TableHead>
                          <TableHead>Published</TableHead>
                          <TableHead className="hidden sm:table-cell">Prices</TableHead>
                          <TableHead className="hidden md:table-cell">Features</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {selected.versions.map((v) => (
                          <TableRow key={v.id}>
                            <TableCell className="font-mono text-xs">
                              v{v.version}
                              {v.publishedAt === null && <Badge variant="outline" className="ml-1 text-[10px] text-muted-foreground">draft</Badge>}
                            </TableCell>
                            <TableCell className="text-xs tabular-nums">{formatDateTime(v.publishedAt)}</TableCell>
                            <TableCell className="hidden text-xs sm:table-cell">
                              {v.prices.filter((p) => p.active).map((p) => `${PERIOD_LABEL[p.billingPeriod] ?? p.billingPeriod} ${rupees(p.saleAmountPaise ?? p.amountPaise)}`).join(' · ') || '—'}
                            </TableCell>
                            <TableCell className="hidden max-w-48 truncate text-xs text-muted-foreground md:table-cell" title={v.entitlements.features.join(', ')}>
                              {v.entitlements.features.length} feature{v.entitlements.features.length === 1 ? '' : 's'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Diff between the last two published versions */}
            {diff && (
              <Card className="bg-surface">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base font-semibold">
                    <GitCompare className="size-4 text-muted-foreground" aria-hidden="true" />
                    Diff v{diff.older.version} → v{diff.newer.version}
                  </CardTitle>
                  <CardDescription className="text-sm text-muted-foreground">
                    Changed entitlements + prices between the two most recent published versions.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {diff.changes.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No differences — identical terms republished.</p>
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {diff.changes.map((c, i) => (
                        <li key={i} className="flex flex-wrap items-baseline gap-2">
                          <span className="font-medium">{c.field}:</span>
                          <span className="font-mono text-xs text-muted-foreground line-through">{c.before}</span>
                          <span aria-hidden="true">→</span>
                          <span className="font-mono text-xs">{c.after}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New draft plan</DialogTitle>
            <DialogDescription>
              Creates a draft — nothing changes for any shop until you publish a version.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="create-name">Name</Label>
              <Input id="create-name" value={createName} onChange={(e) => setCreateName(e.target.value)} required maxLength={80} placeholder="Pro Plus" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="create-key">Key (slug)</Label>
              <Input id="create-key" value={createKey} onChange={(e) => setCreateKey(e.target.value.toLowerCase())} required className="font-mono text-sm" placeholder="pro-plus" />
              <p className="text-xs text-muted-foreground">Lowercase letters, digits, - and _ (e.g. pro-plus).</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="create-description">Description</Label>
              <Textarea id="create-description" value={createDescription} onChange={(e) => setCreateDescription(e.target.value)} rows={2} maxLength={500} />
            </div>
            {actionError && (
              <p className="text-sm text-danger" role="alert">
                <span className="font-mono text-xs">{actionError}</span>
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy !== null} className="gap-2">
                {busy === 'create' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                Create draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Step-up dialog (publish / archive) */}
      <Dialog open={stepUpOpen} onOpenChange={setStepUpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {stepUpAction === 'publish' ? 'Publish a new version' : 'Archive this plan'}
            </DialogTitle>
            <DialogDescription>
              {stepUpAction === 'publish'
                ? `This is a high-risk operation: shops on '${selected?.key ?? ''}' will resolve the new version. Existing subscribers keep their purchased version (grandfathering). Re-enter your password to confirm.`
                : `Archiving retires '${selected?.key ?? ''}' from sale. Published versions remain and keep resolving for shops already on the key. Re-enter your password to confirm.`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleStepUpConfirm} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="stepup-password">Admin password</Label>
              <Input id="stepup-password" type="password" value={stepUpPassword} onChange={(e) => setStepUpPassword(e.target.value)} required autoComplete="current-password" />
              <p className="text-xs text-muted-foreground">
                Verified server-side (POST /api/v1/admin/reauth → x-stepup-token, 15-min TTL).
              </p>
            </div>
            {actionError && (
              <p className="text-sm text-danger" role="alert">
                <span className="font-mono text-xs">{actionError}</span>
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStepUpOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy !== null} className="gap-2">
                {busy !== null ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
                {stepUpAction === 'publish' ? 'Publish version' : 'Archive plan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
