'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  RefreshCw,
  AlertCircle,
  TicketPercent,
  Megaphone,
  FileSignature,
  Plus,
  Loader2,
  PauseCircle,
  PlayCircle,
  SquareSlash,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import {
  unwrap,
  type AdminCouponsResponse,
  type AdminCoupon,
  type AdminCampaignsResponse,
  type AdminCampaign,
  type AdminContractsResponse,
  type AdminContract,
  type AdminReauthResponse,
  type AdminPlansResponse,
} from '@/components/portal/admin-types';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

/**
 * /admin/promotions — the Phase-F pricing & promotions console
 * (05-ADMIN-UX-SPEC §3.2/§3.3/§3.5): coupon builder, campaign editor with
 * activate/pause, and shop-specific contracts.
 *
 * Server-enforced surface (this UI only PRESENTS the rules): coupons are
 * `coupons.write`, campaigns `campaigns.write` (ACTIVATION additionally
 * requires step-up — the password prompt below mints the proof via
 * POST /api/v1/admin/reauth), contracts `contracts.write` (creation is
 * step-up gated; ending a contract is deliberately frictionless, same as
 * campaign pausing — instant rollback). Paise are integers end-to-end; ₹
 * inputs are converted with Math.round on submit only.
 */

const PERIODS = ['monthly', 'quarterly', 'half_yearly', 'yearly'] as const;
const PERIOD_LABEL: Record<string, string> = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};

function rupees(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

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

function StatusBadge({ status }: { status: string }) {
  const tone: Record<string, string> = {
    active: 'border-success-border bg-success-soft text-success',
    draft: 'border-info-border bg-info-soft text-info',
    paused: 'border-warning-border bg-warning-soft text-warning',
    ended: 'text-muted-foreground',
    expired: 'text-muted-foreground',
  };
  return (
    <Badge variant="outline" className={`font-medium ${tone[status] ?? ''}`}>
      {status}
    </Badge>
  );
}

function discountLabel(type: string | null, value: number | null): string {
  if (!type || value === null) return '—';
  return type === 'percent' ? `${value}% off` : `${rupees(value)} off`;
}

/** Convert a ₹ text input to integer paise (null when blank). */
function paiseFromRupees(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  return Math.round(parseFloat(t) * 100);
}

interface ShopOption {
  id: string;
  name: string;
  slug: string;
}

export default function AdminPromotionsPage() {
  const api = useApiClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [campaigns, setCampaigns] = useState<AdminCampaign[]>([]);
  const [contracts, setContracts] = useState<AdminContract[]>([]);
  const [shops, setShops] = useState<ShopOption[]>([]);
  const [planKeys, setPlanKeys] = useState<string[]>([]);

  // ── Coupon builder state ──
  const [couponOpen, setCouponOpen] = useState(false);
  const [cCode, setCCode] = useState('');
  const [cDescription, setCDescription] = useState('');
  const [cType, setCType] = useState<'percent' | 'flat_paise'>('percent');
  const [cValue, setCValue] = useState('10');
  const [cMaxRedemptions, setCMaxRedemptions] = useState('');
  const [cPerShopLimit, setCPerShopLimit] = useState('1');
  const [cRegion, setCRegion] = useState('');
  const [cValidFrom, setCValidFrom] = useState('');
  const [cValidUntil, setCValidUntil] = useState('');
  const [cMinRupees, setCMinRupees] = useState('');
  const [cPlanKeys, setCPlanKeys] = useState<string[]>([]);
  const [cPeriods, setCPeriods] = useState<string[]>([]);

  // ── Campaign editor state ──
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [pName, setPName] = useState('');
  const [pDescription, setPDescription] = useState('');
  const [pType, setPType] = useState<'percent' | 'flat_paise'>('percent');
  const [pValue, setPValue] = useState('10');
  const [pPriority, setPPriority] = useState('100');
  const [pRegion, setPRegion] = useState('');
  const [pStartsAt, setPStartsAt] = useState('');
  const [pEndsAt, setPEndsAt] = useState('');
  const [pNewOnly, setPNewOnly] = useState(false);
  const [pMaxRedemptions, setPMaxRedemptions] = useState('');

  // ── Contract form state ──
  const [ctShopId, setCtShopId] = useState('');
  const [ctPlanKey, setCtPlanKey] = useState('');
  const [ctPeriod, setCtPeriod] = useState<string>('monthly');
  const [ctRupees, setCtRupees] = useState('');
  const [ctNote, setCtNote] = useState('');

  // ── Step-up dialog (campaign activate / contract create) ──
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpTask, setStepUpTask] = useState<{
    label: string;
    run: (token: string) => Promise<void>;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [couponsRes, campaignsRes, contractsRes, shopsRes, plansRes] = await Promise.all([
        api.request<unknown>('GET', '/api/v1/admin/coupons'),
        api.request<unknown>('GET', '/api/v1/admin/campaigns'),
        api.request<unknown>('GET', '/api/v1/admin/contracts'),
        api.request<unknown>('GET', '/api/v1/admin/shops?limit=200'),
        api.request<unknown>('GET', '/api/v1/admin/plans'),
      ]);
      setCoupons(unwrap<AdminCouponsResponse>(couponsRes).coupons ?? []);
      setCampaigns(unwrap<AdminCampaignsResponse>(campaignsRes).campaigns ?? []);
      setContracts(unwrap<AdminContractsResponse>(contractsRes).contracts ?? []);
      const shopsData = unwrap<{ shops: ShopOption[] }>(shopsRes);
      setShops(shopsData.shops ?? []);
      setPlanKeys(
        unwrap<AdminPlansResponse>(plansRes).plans?.map((p) => p.key) ?? [],
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load promotions');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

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

  /** Ask for the password once, then run the step-up-gated task. */
  function askStepUp(label: string, run: (token: string) => Promise<void>) {
    setStepUpTask({ label, run });
    setStepUpPassword('');
    setStepUpOpen(true);
  }

  async function handleStepUpConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!stepUpTask) return;
    const done = await runAction(stepUpTask.label, async () => {
      const reauthRes = await api.request<unknown>('POST', '/api/v1/admin/reauth', {
        body: { password: stepUpPassword },
      });
      const { stepUpToken } = unwrap<AdminReauthResponse>(reauthRes);
      await stepUpTask.run(stepUpToken);
      setStepUpOpen(false);
      await load();
    });
    if (done) setStepUpOpen(false);
  }

  // ── Coupon actions ──
  async function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    const done = await runAction('create-coupon', async () => {
      await api.request<unknown>('POST', '/api/v1/admin/coupons', {
        body: {
          code: cCode.trim(),
          description: cDescription.trim() || null,
          discountType: cType,
          discountValue:
            cType === 'percent'
              ? Math.floor(Number(cValue) || 0)
              : paiseFromRupees(cValue) ?? 0,
          maxRedemptions: cMaxRedemptions.trim() === '' ? null : Math.floor(Number(cMaxRedemptions)),
          perShopLimit: Math.max(1, Math.floor(Number(cPerShopLimit) || 1)),
          appliesToPlanKeys: cPlanKeys.length > 0 ? cPlanKeys : null,
          appliesToPeriods: cPeriods.length > 0 ? cPeriods : null,
          regionCode: cRegion.trim() === '' ? null : cRegion.trim().toUpperCase(),
          validFrom: cValidFrom === '' ? null : cValidFrom,
          validUntil: cValidUntil === '' ? null : cValidUntil,
          minAmountPaise: paiseFromRupees(cMinRupees),
        },
      });
      setNotice(`Coupon ${cCode.trim().toUpperCase()} created.`);
      setCouponOpen(false);
      setCCode('');
      setCDescription('');
      await load();
    });
    if (done) setCouponOpen(false);
  }

  async function patchCoupon(coupon: AdminCoupon, status: 'active' | 'paused' | 'expired') {
    await runAction(`coupon-${status}-${coupon.id}`, async () => {
      await api.request<unknown>('PATCH', `/api/v1/admin/coupons/${coupon.id}`, {
        body: { status },
      });
      setNotice(`Coupon ${coupon.code} → ${status}.`);
      await load();
    });
  }

  // ── Campaign actions ──
  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    const done = await runAction('create-campaign', async () => {
      // Created as DRAFT — activation is the step-up-gated flip (the same
      // high-risk classification as plan publishing).
      await api.request<unknown>('POST', '/api/v1/admin/campaigns', {
        body: {
          name: pName.trim(),
          description: pDescription.trim() || null,
          type: 'auto_discount',
          status: 'draft',
          priority: Math.max(0, Math.floor(Number(pPriority) || 100)),
          discountType: pType,
          discountValue:
            pType === 'percent'
              ? Math.floor(Number(pValue) || 0)
              : paiseFromRupees(pValue) ?? 0,
          startsAt: pStartsAt === '' ? null : pStartsAt,
          endsAt: pEndsAt === '' ? null : pEndsAt,
          regionCode: pRegion.trim() === '' ? null : pRegion.trim().toUpperCase(),
          appliesToNewSubscribersOnly: pNewOnly,
          maxRedemptions: pMaxRedemptions.trim() === '' ? null : Math.floor(Number(pMaxRedemptions)),
        },
      });
      setNotice(`Campaign '${pName.trim()}' created as draft — activate with your password when ready.`);
      setCampaignOpen(false);
      setPName('');
      setPDescription('');
      await load();
    });
    if (done) setCampaignOpen(false);
  }

  /** Activation demands step-up; pause/end are frictionless rollback. */
  function activateCampaign(campaign: AdminCampaign) {
    askStepUp(`activate-${campaign.id}`, async (token) => {
      await api.request<unknown>('PATCH', `/api/v1/admin/campaigns/${campaign.id}`, {
        body: { status: 'active' },
        headers: { 'x-stepup-token': token },
      });
      setNotice(`Campaign '${campaign.name}' activated — it now applies to matching quotes.`);
    });
  }

  async function patchCampaign(campaign: AdminCampaign, status: 'paused' | 'ended') {
    await runAction(`campaign-${status}-${campaign.id}`, async () => {
      await api.request<unknown>('PATCH', `/api/v1/admin/campaigns/${campaign.id}`, {
        body: { status },
      });
      setNotice(`Campaign '${campaign.name}' → ${status}${status === 'paused' ? ' (instant kill — future redemptions halted)' : ''}.`);
      await load();
    });
  }

  // ── Contract actions ──
  function handleCreateContract(e: React.FormEvent) {
    e.preventDefault();
    if (!ctShopId || !ctPlanKey) {
      setActionError('Pick a shop and a plan for the contract.');
      return;
    }
    const price = paiseFromRupees(ctRupees);
    if (price === null) {
      setActionError('Enter the custom price in ₹ (e.g. 499).');
      return;
    }
    askStepUp('create-contract', async (token) => {
      await api.request<unknown>('POST', '/api/v1/admin/contracts', {
        body: {
          shopId: ctShopId,
          planKey: ctPlanKey,
          billingPeriod: ctPeriod,
          customPricePaise: price,
          note: ctNote.trim(),
        },
        headers: { 'x-stepup-token': token },
      });
      setNotice(
        `Contract created for ${shops.find((s) => s.id === ctShopId)?.name ?? 'shop'} — it replaces any previous active contract (contract prices beat every discount).`,
      );
      setCtShopId('');
      setCtPlanKey('');
      setCtRupees('');
      setCtNote('');
      await load();
    });
  }

  async function endContract(contract: AdminContract) {
    await runAction(`end-contract-${contract.id}`, async () => {
      await api.request<unknown>('PATCH', `/api/v1/admin/contracts/${contract.id}`, {
        body: { status: 'ended' },
      });
      setNotice('Contract ended — the shop falls back to catalogue pricing.');
      await load();
    });
  }

  const activeContractCount = useMemo(
    () => contracts.filter((c) => c.status === 'active').length,
    [contracts],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Promotions"
        description={`Coupons, automatic campaigns and shop-specific contracts. One discount per quote (non-stacking): contract price beats campaigns beats coupons. ${coupons.length} coupon${coupons.length === 1 ? '' : 's'}, ${campaigns.length} campaign${campaigns.length === 1 ? '' : 's'}, ${activeContractCount} active contract${activeContractCount === 1 ? '' : 's'}.`}
        actions={
          <Button variant="outline" size="sm" onClick={load} disabled={loading} className="min-h-[44px] gap-2">
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {error && (
        <Card className="border-danger-border bg-danger-soft">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load promotions</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {notice && (
        <p className="text-sm text-success" role="status">{notice}</p>
      )}
      {actionError && (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="font-mono text-xs">{actionError}</span>
        </p>
      )}

      {/* ── Coupons ── */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <TicketPercent className="size-4 text-muted-foreground" aria-hidden="true" />
            Coupons
          </CardTitle>
          <CardDescription>
            Code-based discounts (stored uppercase; entered by shopkeepers at quote time). Redemption budget is consumed at quote time and released 24h later if the quote is abandoned.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setCouponOpen(true)} className="min-h-[44px] gap-2">
              <Plus className="size-4" aria-hidden="true" />
              New coupon
            </Button>
          </div>
          {loading ? (
            <TableSkeleton rows={4} cols={6} />
          ) : coupons.length === 0 ? (
            <EmptyState
              icon={<TicketPercent className="size-6" aria-hidden="true" />}
              title="No coupons yet"
              description="Create the first coupon — high-entropy codes (6+ characters) only; short codes are enumerable."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Discount</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Redemptions</TableHead>
                    <TableHead className="hidden md:table-cell">Per-shop</TableHead>
                    <TableHead className="hidden lg:table-cell">Window</TableHead>
                    <TableHead className="hidden lg:table-cell">Scope</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {coupons.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <span className="font-mono text-sm font-medium">{c.code}</span>
                        {c.campaignName && (
                          <span className="block text-xs text-muted-foreground">{c.campaignName}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">{discountLabel(c.discountType, c.discountValue)}</TableCell>
                      <TableCell><StatusBadge status={c.status} /></TableCell>
                      <TableCell className="text-sm tabular-nums">
                        {c.redemptionsCount}{c.maxRedemptions !== null ? ` / ${c.maxRedemptions}` : ' / ∞'}
                      </TableCell>
                      <TableCell className="hidden text-sm tabular-nums md:table-cell">{c.perShopLimit}</TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {formatDateTime(c.validFrom)} → {formatDateTime(c.validUntil)}
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                        {c.regionCode ?? 'all regions'}
                        {c.appliesToPlanKeys ? ` · ${c.appliesToPlanKeys.join(', ')}` : ''}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {c.status === 'active' && (
                            <Button
                              variant="outline" size="sm" className="h-8 gap-1"
                              disabled={busy !== null}
                              onClick={() => patchCoupon(c, 'paused')}
                            >
                              <PauseCircle className="size-3.5" aria-hidden="true" /> Pause
                            </Button>
                          )}
                          {c.status === 'paused' && (
                            <Button
                              variant="outline" size="sm" className="h-8 gap-1"
                              disabled={busy !== null}
                              onClick={() => patchCoupon(c, 'active')}
                            >
                              <PlayCircle className="size-3.5" aria-hidden="true" /> Resume
                            </Button>
                          )}
                          {c.status !== 'expired' && (
                            <Button
                              variant="outline" size="sm" className="h-8 gap-1"
                              disabled={busy !== null}
                              onClick={() => patchCoupon(c, 'expired')}
                            >
                              <SquareSlash className="size-3.5" aria-hidden="true" /> Expire
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Campaigns ── */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Megaphone className="size-4 text-muted-foreground" aria-hidden="true" />
            Automatic campaigns
          </CardTitle>
          <CardDescription>
            Auto-discounts applied without a code. Lower priority number wins when several match; exactly one discount per quote. Activating needs your password; pausing is instant (rollback switch).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setCampaignOpen(true)} className="min-h-[44px] gap-2">
              <Plus className="size-4" aria-hidden="true" />
              New campaign
            </Button>
          </div>
          {loading ? (
            <TableSkeleton rows={3} cols={6} />
          ) : campaigns.length === 0 ? (
            <EmptyState
              icon={<Megaphone className="size-6" aria-hidden="true" />}
              title="No campaigns yet"
              description="Create an automatic discount campaign — it applies to every matching quote with no code needed."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Campaign</TableHead>
                    <TableHead>Discount</TableHead>
                    <TableHead>Priority</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden md:table-cell">Redemptions</TableHead>
                    <TableHead className="hidden lg:table-cell">Window</TableHead>
                    <TableHead className="hidden lg:table-cell">Targeting</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {campaigns.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <span className="block text-sm font-medium">{c.name}</span>
                        <span className="text-xs text-muted-foreground">{c.type}</span>
                      </TableCell>
                      <TableCell className="text-sm">{discountLabel(c.discountType, c.discountValue)}</TableCell>
                      <TableCell className="text-sm tabular-nums">{c.priority}</TableCell>
                      <TableCell><StatusBadge status={c.status} /></TableCell>
                      <TableCell className="hidden text-sm tabular-nums md:table-cell">
                        {c.redemptionsCount}{c.maxRedemptions !== null ? ` / ${c.maxRedemptions}` : ' / ∞'}
                      </TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {formatDateTime(c.startsAt)} → {formatDateTime(c.endsAt)}
                      </TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                        {c.regionCode ?? 'all regions'}
                        {c.appliesToNewSubscribersOnly ? ' · new subscribers only' : ''}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {(c.status === 'draft' || c.status === 'paused') && (
                            <Button
                              variant="outline" size="sm" className="h-8 gap-1"
                              disabled={busy !== null}
                              onClick={() => activateCampaign(c)}
                            >
                              <PlayCircle className="size-3.5" aria-hidden="true" /> Activate
                            </Button>
                          )}
                          {c.status === 'active' && (
                            <Button
                              variant="outline" size="sm" className="h-8 gap-1"
                              disabled={busy !== null}
                              onClick={() => patchCampaign(c, 'paused')}
                            >
                              <PauseCircle className="size-3.5" aria-hidden="true" /> Pause
                            </Button>
                          )}
                          {(c.status === 'active' || c.status === 'paused') && (
                            <Button
                              variant="outline" size="sm" className="h-8 gap-1"
                              disabled={busy !== null}
                              onClick={() => patchCampaign(c, 'ended')}
                            >
                              <SquareSlash className="size-3.5" aria-hidden="true" /> End
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Contracts ── */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <FileSignature className="size-4 text-muted-foreground" aria-hidden="true" />
            Shop contracts
          </CardTitle>
          <CardDescription>
            Negotiated per-shop prices — the top precedence tier: a contract price is final and never combines with coupons or campaigns. One active contract per shop; creating a new one ends the previous. Requires your password.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleCreateContract} className="grid gap-3 rounded-lg border border-border p-4 md:grid-cols-6">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="ct-shop">Shop</Label>
              <Select value={ctShopId} onValueChange={setCtShopId}>
                <SelectTrigger id="ct-shop" className="min-h-[44px]">
                  <SelectValue placeholder="Pick a shop" />
                </SelectTrigger>
                <SelectContent>
                  {shops.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name} ({s.slug})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ct-plan">Plan</Label>
              <Select value={ctPlanKey} onValueChange={setCtPlanKey}>
                <SelectTrigger id="ct-plan" className="min-h-[44px]">
                  <SelectValue placeholder="Plan" />
                </SelectTrigger>
                <SelectContent>
                  {planKeys.map((k) => (
                    <SelectItem key={k} value={k}>{k}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ct-period">Period</Label>
              <Select value={ctPeriod} onValueChange={setCtPeriod}>
                <SelectTrigger id="ct-period" className="min-h-[44px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERIODS.map((p) => (
                    <SelectItem key={p} value={p}>{PERIOD_LABEL[p]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ct-price">Custom price (₹)</Label>
              <Input id="ct-price" inputMode="decimal" value={ctRupees} onChange={(e) => setCtRupees(e.target.value)} placeholder="499" required />
            </div>
            <div className="space-y-1.5 md:col-span-6">
              <Label htmlFor="ct-note">Commercial note (mandatory — audited)</Label>
              <Input id="ct-note" value={ctNote} onChange={(e) => setCtNote(e.target.value)} placeholder="Negotiated renewal, annual commitment…" required minLength={3} maxLength={500} />
            </div>
            <div className="md:col-span-6">
              <Button type="submit" size="sm" disabled={busy !== null} className="min-h-[44px] gap-2">
                {busy === 'create-contract' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <FileSignature className="size-4" aria-hidden="true" />}
                Create / replace contract
              </Button>
            </div>
          </form>

          {loading ? (
            <TableSkeleton rows={3} cols={5} />
          ) : contracts.length === 0 ? (
            <EmptyState
              icon={<FileSignature className="size-6" aria-hidden="true" />}
              title="No contracts yet"
              description="Grant a shop a negotiated price — never by mutating the shared plan."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Shop</TableHead>
                    <TableHead>Plan / period</TableHead>
                    <TableHead>Custom price</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden lg:table-cell">Note</TableHead>
                    <TableHead className="hidden lg:table-cell">Window</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contracts.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <span className="block text-sm font-medium">{c.shopName ?? c.shopId}</span>
                        <span className="text-xs text-muted-foreground">{c.shopSlug ?? ''}</span>
                      </TableCell>
                      <TableCell className="text-sm">
                        {c.planKey} · {PERIOD_LABEL[c.billingPeriod] ?? c.billingPeriod}
                      </TableCell>
                      <TableCell className="text-sm tabular-nums">{rupees(c.customPricePaise)}</TableCell>
                      <TableCell><StatusBadge status={c.status} /></TableCell>
                      <TableCell className="hidden max-w-[220px] truncate text-xs text-muted-foreground lg:table-cell">{c.note ?? '—'}</TableCell>
                      <TableCell className="hidden text-xs tabular-nums text-muted-foreground lg:table-cell">
                        {formatDateTime(c.startsAt)} → {formatDateTime(c.endsAt)}
                      </TableCell>
                      <TableCell>
                        {c.status === 'active' && (
                          <Button
                            variant="outline" size="sm" className="h-8 gap-1"
                            disabled={busy !== null}
                            onClick={() => endContract(c)}
                          >
                            <SquareSlash className="size-3.5" aria-hidden="true" /> End
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Coupon builder dialog ── */}
      <Dialog open={couponOpen} onOpenChange={setCouponOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>New coupon</DialogTitle>
            <DialogDescription>
              High-entropy code (6+ chars, A-Z 0-9 - _). Stored uppercase. Eligibility is enforced server-side at quote time.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCoupon} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="c-code">Code</Label>
                <Input id="c-code" className="font-mono uppercase" value={cCode} onChange={(e) => setCCode(e.target.value)} required placeholder="DIWALI-2026" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-desc">Description</Label>
                <Input id="c-desc" value={cDescription} onChange={(e) => setCDescription(e.target.value)} maxLength={500} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-type">Discount type</Label>
                <Select value={cType} onValueChange={(v) => setCType(v as 'percent' | 'flat_paise')}>
                  <SelectTrigger id="c-type" className="min-h-[44px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent">Percent off</SelectItem>
                    <SelectItem value="flat_paise">Flat ₹ off</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-value">{cType === 'percent' ? 'Percent (1-100)' : 'Amount (₹)'}</Label>
                <Input id="c-value" inputMode="decimal" value={cValue} onChange={(e) => setCValue(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-max">Max redemptions (blank = ∞)</Label>
                <Input id="c-max" inputMode="numeric" value={cMaxRedemptions} onChange={(e) => setCMaxRedemptions(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-pershop">Per-shop limit</Label>
                <Input id="c-pershop" inputMode="numeric" value={cPerShopLimit} onChange={(e) => setCPerShopLimit(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-from">Valid from</Label>
                <Input id="c-from" type="datetime-local" value={cValidFrom} onChange={(e) => setCValidFrom(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-until">Valid until</Label>
                <Input id="c-until" type="datetime-local" value={cValidUntil} onChange={(e) => setCValidUntil(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-region">Region (blank = all; shop state, uppercase)</Label>
                <Input id="c-region" value={cRegion} onChange={(e) => setCRegion(e.target.value)} placeholder="KARNATAKA" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="c-min">Minimum amount (₹, blank = none)</Label>
                <Input id="c-min" inputMode="decimal" value={cMinRupees} onChange={(e) => setCMinRupees(e.target.value)} />
              </div>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Plan eligibility (none checked = all plans)</legend>
              <div className="flex flex-wrap gap-3">
                {planKeys.map((k) => (
                  <label key={k} className="flex items-center gap-1.5 text-sm">
                    <Checkbox
                      checked={cPlanKeys.includes(k)}
                      onCheckedChange={(v) =>
                        setCPlanKeys(v === true ? [...cPlanKeys, k] : cPlanKeys.filter((x) => x !== k))
                      }
                    />
                    {k}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Period eligibility (none checked = all periods)</legend>
              <div className="flex flex-wrap gap-3">
                {PERIODS.map((p) => (
                  <label key={p} className="flex items-center gap-1.5 text-sm">
                    <Checkbox
                      checked={cPeriods.includes(p)}
                      onCheckedChange={(v) =>
                        setCPeriods(v === true ? [...cPeriods, p] : cPeriods.filter((x) => x !== p))
                      }
                    />
                    {PERIOD_LABEL[p]}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-xs text-muted-foreground">
              Non-stacking (v1): exactly one discount per quote — contract price &gt; automatic campaign &gt; coupon.
            </p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCouponOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy !== null}>
                {busy === 'create-coupon' && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
                Create coupon
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Campaign editor dialog ── */}
      <Dialog open={campaignOpen} onOpenChange={setCampaignOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>New automatic campaign</DialogTitle>
            <DialogDescription>
              Created as a DRAFT — activating it (which immediately changes prices for matching shops) requires your password.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCampaign} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="p-name">Name</Label>
                <Input id="p-name" value={pName} onChange={(e) => setPName(e.target.value)} required maxLength={120} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-priority">Priority (lower = wins)</Label>
                <Input id="p-priority" inputMode="numeric" value={pPriority} onChange={(e) => setPPriority(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-type">Discount type</Label>
                <Select value={pType} onValueChange={(v) => setPType(v as 'percent' | 'flat_paise')}>
                  <SelectTrigger id="p-type" className="min-h-[44px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent">Percent off</SelectItem>
                    <SelectItem value="flat_paise">Flat ₹ off</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-value">{pType === 'percent' ? 'Percent (1-100)' : 'Amount (₹)'}</Label>
                <Input id="p-value" inputMode="decimal" value={pValue} onChange={(e) => setPValue(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-start">Starts at</Label>
                <Input id="p-start" type="datetime-local" value={pStartsAt} onChange={(e) => setPStartsAt(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-end">Ends at</Label>
                <Input id="p-end" type="datetime-local" value={pEndsAt} onChange={(e) => setPEndsAt(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-region">Region (blank = all)</Label>
                <Input id="p-region" value={pRegion} onChange={(e) => setPRegion(e.target.value)} placeholder="KARNATAKA" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="p-max">Max redemptions (blank = ∞)</Label>
                <Input id="p-max" inputMode="numeric" value={pMaxRedemptions} onChange={(e) => setPMaxRedemptions(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-desc">Description</Label>
              <Textarea id="p-desc" rows={2} value={pDescription} onChange={(e) => setPDescription(e.target.value)} maxLength={500} />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={pNewOnly} onCheckedChange={(v) => setPNewOnly(v === true)} />
              New subscribers only
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCampaignOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy !== null}>
                {busy === 'create-campaign' && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
                Create draft campaign
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Step-up dialog ── */}
      <Dialog open={stepUpOpen} onOpenChange={setStepUpOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm with your password</DialogTitle>
            <DialogDescription>
              This operation changes live prices (campaign activation / a shop&apos;s contract price of record). Re-enter your admin password to continue.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleStepUpConfirm} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="stepup-password">Admin password</Label>
              <Input
                id="stepup-password"
                type="password"
                value={stepUpPassword}
                onChange={(e) => setStepUpPassword(e.target.value)}
                autoFocus
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStepUpOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy !== null || stepUpPassword === ''}>
                {busy !== null && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />}
                Confirm
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
