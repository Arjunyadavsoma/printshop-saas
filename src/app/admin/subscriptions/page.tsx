'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  RefreshCw,
  AlertCircle,
  BadgeCheck,
  Loader2,
  Users,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import { unwrap, type AdminReauthResponse } from '@/components/portal/admin-types';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/loading-skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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

/**
 * /admin/subscriptions — the Phase-G subscriber surface (05-ADMIN-UX-SPEC
 * Commercial group): every ShopSubscription with shop, plan, status,
 * period end, provider, amount and payment counts.
 *
 * Server-enforced surface (this UI only PRESENTS): the list is
 * `subscriptions.read`; the ONLY action — confirming a PREPAID
 * subscription's payment arrived — is `billing.write` (critical) AND a
 * fresh step-up proof (the password prompt below mints the proof via
 * POST /api/v1/admin/reauth, then the confirm call carries
 * x-stepup-token). Razorpay/simulator subscriptions never show the
 * action: their activation comes exclusively from provider events.
 */

interface AdminSubscription {
  id: string;
  shopId: string;
  shop: { id: string; name: string; slug: string } | null;
  planKey: string;
  billingPeriod: string;
  status: string;
  occupying: boolean;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  provider: string;
  amountPaise: number;
  currency: string;
  payments?: { total: number; captured: number } | null;
  startedAt: string;
  endedAt: string | null;
}

function rupees(paise: number): string {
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
    trialing: 'border-info-border bg-info-soft text-info',
    past_due: 'border-warning-border bg-warning-soft text-warning',
    grace: 'border-warning-border bg-warning-soft text-warning',
    paused: 'border-info-border bg-info-soft text-info',
    canceled: 'text-muted-foreground',
    expired: 'text-muted-foreground',
  };
  return (
    <Badge variant="outline" className={`font-medium ${tone[status] ?? ''}`}>
      {status}
    </Badge>
  );
}

export default function AdminSubscriptionsPage() {
  const api = useApiClient();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [subs, setSubs] = useState<AdminSubscription[]>([]);

  // ── Step-up dialog (prepaid payment confirmation) ──
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [stepUpPassword, setStepUpPassword] = useState('');
  const [stepUpTarget, setStepUpTarget] = useState<AdminSubscription | null>(null);
  const [confirmMethod, setConfirmMethod] = useState('upi');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.request<unknown>('GET', '/api/v1/admin/subscriptions');
      const data = unwrap<{ subscriptions: AdminSubscription[] }>(res);
      setSubs(data.subscriptions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load subscriptions');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  /** Confirm a prepaid payment: password → step-up proof → confirm call. */
  async function handleStepUpConfirm(e: React.FormEvent) {
    e.preventDefault();
    if (!stepUpTarget) return;
    setBusy('confirm');
    setActionError(null);
    setNotice(null);
    try {
      const reauthRes = await api.request<unknown>('POST', '/api/v1/admin/reauth', {
        body: { password: stepUpPassword },
      });
      const { stepUpToken } = unwrap<AdminReauthResponse>(reauthRes);
      await api.request<unknown>(
        'POST',
        `/api/v1/admin/subscriptions/${stepUpTarget.id}/confirm-payment`,
        {
          body: { method: confirmMethod },
          headers: { 'x-stepup-token': stepUpToken },
        },
      );
      setNotice(
        `Payment confirmed — ${stepUpTarget.shop?.name ?? stepUpTarget.shopId} is now active until ${formatDateTime(stepUpTarget.currentPeriodEnd)}.`,
      );
      setStepUpOpen(false);
      setStepUpTarget(null);
      setStepUpPassword('');
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Confirm failed');
    } finally {
      setBusy(null);
    }
  }

  const activeCount = subs.filter((s) => s.occupying).length;
  const prepaidPending = subs.filter((s) => s.provider === 'prepaid' && s.status === 'paused');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscribers"
        description={`Every shop subscription with its lifecycle state, period and provider. ${subs.length} subscription${subs.length === 1 ? '' : 's'} (${activeCount} occupying a shop slot, ${prepaidPending.length} prepaid awaiting payment confirmation).`}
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
              <p className="font-semibold">Failed to load subscriptions</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {notice && <p className="text-sm text-success" role="status">{notice}</p>}
      {actionError && (
        <p className="flex items-start gap-2 text-sm text-danger" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="font-mono text-xs">{actionError}</span>
        </p>
      )}

      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Users className="size-4 text-muted-foreground" aria-hidden="true" />
            Subscriptions
          </CardTitle>
          <CardDescription>
            One occupying subscription per shop (trialing/active/past_due/grace). Prepaid rows with
            status <span className="font-mono">paused</span> await payment confirmation — the
            step-up-gated action below. Razorpay rows activate through provider webhooks only.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <TableSkeleton rows={4} cols={8} />
          ) : subs.length === 0 ? (
            <EmptyState
              icon={<Users className="size-6" aria-hidden="true" />}
              title="No subscribers yet"
              description="Subscriptions appear here the moment a shop checks out from its quote (Admin → Plans defines what is sellable)."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Shop</TableHead>
                    <TableHead>Plan</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Period end</TableHead>
                    <TableHead>Provider</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead className="hidden md:table-cell">Payments</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {subs.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="text-sm font-medium">
                        {s.shop?.name ?? s.shopId}
                        {s.cancelAtPeriodEnd && (
                          <span className="block text-xs text-muted-foreground">
                            cancel at period end
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {s.planKey}
                        <span className="block text-xs text-muted-foreground">{s.billingPeriod}</span>
                      </TableCell>
                      <TableCell><StatusBadge status={s.status} /></TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {formatDateTime(s.currentPeriodEnd)}
                      </TableCell>
                      <TableCell className="text-sm">{s.provider}</TableCell>
                      <TableCell className="text-sm tabular-nums">{rupees(s.amountPaise)}</TableCell>
                      <TableCell className="hidden text-sm tabular-nums md:table-cell">
                        {s.payments?.captured ?? 0}/{s.payments?.total ?? 0} captured
                      </TableCell>
                      <TableCell>
                        {s.provider === 'prepaid' && s.status === 'paused' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1"
                            disabled={busy !== null}
                            onClick={() => {
                              setStepUpTarget(s);
                              setStepUpPassword('');
                              setStepUpOpen(true);
                            }}
                          >
                            <BadgeCheck className="size-3.5" aria-hidden="true" />
                            Confirm payment
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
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

      {/* ── Step-up dialog: prepaid payment confirmation ── */}
      <Dialog open={stepUpOpen} onOpenChange={setStepUpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm prepaid payment</DialogTitle>
            <DialogDescription>
              {stepUpTarget
                ? `Confirm that ${rupees(stepUpTarget.amountPaise)} for ${stepUpTarget.shop?.name ?? stepUpTarget.shopId} (${stepUpTarget.planKey}, ${stepUpTarget.billingPeriod}) actually arrived. The subscription activates until ${formatDateTime(stepUpTarget.currentPeriodEnd)} — this is a money-touching operation and requires your password.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleStepUpConfirm} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="confirm-method">Payment method</Label>
              <select
                id="confirm-method"
                value={confirmMethod}
                onChange={(e) => setConfirmMethod(e.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="stepup-password">Admin password</Label>
              <Input
                id="stepup-password"
                type="password"
                autoComplete="current-password"
                value={stepUpPassword}
                onChange={(e) => setStepUpPassword(e.target.value)}
                placeholder="Re-enter your password"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStepUpOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy !== null || stepUpPassword === ''}>
                {busy === 'confirm' && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                Confirm payment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
