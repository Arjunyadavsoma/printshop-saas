'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  RefreshCw,
  AlertCircle,
  IndianRupee,
  TrendingUp,
  Users,
  TicketPercent,
  CreditCard,
  Info,
  Percent,
  UserCheck,
} from 'lucide-react';
import { useApiClient } from '@/components/portal/use-api-client';
import { unwrap, type AdminSubscriptionAnalyticsResponse } from '@/components/portal/admin-types';
import { formatINRFromPaise } from '@platform/utils';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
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
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { CardSkeleton, TableSkeleton } from '@/components/shared/loading-skeleton';

/**
 * /admin/analytics/subscriptions (Phase J.2) — the subscription analytics
 * surface (Commercial group). REAL METRICS ONLY: every number comes from
 * GET /api/v1/admin/analytics/subscriptions, which derives each metric from
 * persisted rows with a documented methodology — rendered here as a muted
 * line under every section (05-ADMIN-UX-SPEC §2: "Every metric states its
 * methodology"; §3: "no fabricated statistics").
 *
 * Honest empty states: a section whose `dataAvailable` is false renders
 * "No subscriptions yet — metrics appear when the first shop subscribes"
 * (or the section-specific variant), never zeros-as-fake-data. When the
 * whole subscription platform is disabled (SUBSCRIPTIONS_ENABLED=false)
 * the page says THAT instead of the misleading "no subscribers yet".
 */

type WindowKey = '7' | '30' | '90';

const WINDOW_OPTIONS: { value: WindowKey; label: string }[] = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
];

function inr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—';
  try {
    return formatINRFromPaise(paise);
  } catch {
    return '—';
  }
}

function pct(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined) return '—';
  return `${(fraction * 100).toFixed(1)}%`;
}

/** The muted methodology line under each section. */
function Methodology({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
      <span className="font-medium">Methodology:</span> {text}
    </p>
  );
}

/** Section-level honest empty state. */
function SectionEmpty({ title, description }: { title: string; description: string }) {
  return (
    <EmptyState
      icon={<Info className="size-6" />}
      title={title}
      description={description}
    />
  );
}

const STATUS_TONE: Record<string, string> = {
  active: 'border-success-border bg-success-soft text-success',
  trialing: 'border-info-border bg-info-soft text-info',
  past_due: 'border-warning-border bg-warning-soft text-warning',
  grace: 'border-warning-border bg-warning-soft text-warning',
  paused: 'border-info-border bg-info-soft text-info',
  canceled: 'text-muted-foreground',
  expired: 'text-muted-foreground',
};

export default function AdminSubscriptionAnalyticsPage() {
  const api = useApiClient();
  const [windowKey, setWindowKey] = useState<WindowKey>('30');
  const [report, setReport] = useState<AdminSubscriptionAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.request<unknown>(
        'GET',
        `/api/v1/admin/analytics/subscriptions?window=${windowKey}`,
      );
      setReport(unwrap<AdminSubscriptionAnalyticsResponse>(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load subscription analytics');
    } finally {
      setLoading(false);
    }
  }, [api, windowKey]);

  useEffect(() => {
    if (!api.ready || !api.token || api.role !== 'admin') return;
    void load();
  }, [api.ready, api.token, api.role, load]);

  const disabled = !loading && report?.subscriptionsEnabled === false;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription Analytics"
        description="MRR, churn, trial conversion, payment success and coupon performance — every metric methodology-annotated, real rows only."
        actions={
          <div className="flex items-center gap-2">
            <Select value={windowKey} onValueChange={(v) => setWindowKey(v as WindowKey)}>
              <SelectTrigger className="w-40" aria-label="Window (days)">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WINDOW_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={load}
              disabled={loading}
              className="gap-1.5"
              aria-label="Refresh subscription analytics"
            >
              <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          </div>
        }
      />

      {error && (
        <Card className="bg-danger-soft border-danger-border">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-sm text-danger">
              <p className="font-semibold">Failed to load subscription analytics</p>
              <p className="mt-1 font-mono text-xs">{error}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {disabled && (
        <Card className="bg-warning-soft border-warning-border">
          <CardContent className="flex items-start gap-3 p-4">
            <AlertCircle className="mt-0.5 size-5 shrink-0 text-warning-foreground" aria-hidden="true" />
            <div className="text-sm text-warning-foreground">
              <p className="font-semibold">Subscription platform disabled</p>
              <p className="mt-1">
                SUBSCRIPTIONS_ENABLED is off — the metrics below are honest zeros, not a lack of
                subscribers. Re-enable it in Admin → Settings.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Revenue cards: MRR / ARR / ARPU ── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <KpiCard
              label="MRR"
              value={report?.revenue.dataAvailable ? inr(report.revenue.mrrPaise) : '—'}
              hint="Monthly recurring revenue (paise-exact)"
              icon={IndianRupee}
              accent="bg-brand-soft text-brand"
              unavailable={!report?.revenue.dataAvailable}
            />
            <KpiCard
              label="ARR"
              value={report?.revenue.dataAvailable ? inr(report.revenue.arrPaise) : '—'}
              hint="MRR × 12"
              icon={TrendingUp}
              accent="bg-info-soft text-info"
              unavailable={!report?.revenue.dataAvailable}
            />
            <KpiCard
              label="ARPU"
              value={report?.revenue.dataAvailable ? inr(report.revenue.arpuPaise) : '—'}
              hint="MRR ÷ occupying subscribers"
              icon={Percent}
              accent="bg-muted text-muted-foreground"
              unavailable={!report?.revenue.dataAvailable}
            />
          </>
        )}
      </div>
      {report && !report.revenue.dataAvailable && !loading && (
        <SectionEmpty
          title="No revenue yet"
          description="No subscriptions yet — metrics appear when the first shop subscribes."
        />
      )}
      {report && <MethodologyBlock lines={[
        ['MRR', report.methodology.mrr],
        ['ARR', report.methodology.arr],
        ['ARPU', report.methodology.arpu],
      ]} />}

      {/* ── Subscribers: cards + plan/status distributions ── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <KpiCard
              label="Occupying subscribers"
              value={String(report?.subscribers.occupyingCount ?? 0)}
              hint="trialing + active + past_due + grace"
              icon={Users}
              accent="bg-brand-soft text-brand"
              unavailable={!report?.subscribers.dataAvailable}
            />
            <KpiCard
              label="Active"
              value={String(report?.subscribers.activeCount ?? 0)}
              hint="status = active"
              icon={UserCheck}
              accent="bg-success-soft text-success"
              unavailable={!report?.subscribers.dataAvailable}
            />
            <KpiCard
              label="Trialing"
              value={String(report?.subscribers.trialingCount ?? 0)}
              hint="status = trialing"
              icon={CreditCard}
              accent="bg-info-soft text-info"
              unavailable={!report?.subscribers.dataAvailable}
            />
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Plan distribution */}
        <Card className="bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Subscribers by plan</CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              Occupying subscriptions grouped by plan key
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-4">
                <TableSkeleton rows={4} cols={2} />
              </div>
            ) : !report?.subscribers.dataAvailable || report.subscribers.byPlan.length === 0 ? (
              <div className="p-4">
                <SectionEmpty
                  title="No subscribers yet"
                  description="No subscriptions yet — metrics appear when the first shop subscribes."
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Plan</TableHead>
                    <TableHead className="text-right">Occupying subscribers</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.subscribers.byPlan.map((p) => (
                    <TableRow key={p.planKey}>
                      <TableCell className="font-mono text-sm">{p.planKey}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {/* Status distribution */}
        <Card className="bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Subscriptions by status</CardTitle>
            <CardDescription className="text-sm text-muted-foreground">
              All subscription rows, including paused (pre-activation) and terminal
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-4">
                <TableSkeleton rows={4} cols={2} />
              </div>
            ) : !report?.subscribers.dataAvailable || report.subscribers.byStatus.length === 0 ? (
              <div className="p-4">
                <SectionEmpty
                  title="No subscriptions yet"
                  description="No subscriptions yet — metrics appear when the first shop subscribes."
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Subscriptions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.subscribers.byStatus.map((s) => (
                    <TableRow key={s.status}>
                      <TableCell>
                        <Badge variant="outline" className={`font-medium ${STATUS_TONE[s.status] ?? ''}`}>
                          {s.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{s.count}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
      {report && <MethodologyBlock lines={[['Active subscribers', report.methodology.activeSubscribers]]} />}

      {/* ── Churn / trial conversion / payment success ── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">
              Churn ({report?.windowDays ?? 30}d)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <CardSkeleton />
            ) : !report?.churn.dataAvailable ? (
              <SectionEmpty
                title="No churn data"
                description="No subscriptions ended in the window — churn appears once subscriptions cancel or expire."
              />
            ) : (
              <>
                <p className="text-3xl font-semibold tabular-nums text-foreground">
                  {pct(report.churn.rate)}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {report.churn.churned} churned ÷ {report.churn.denominator} at-risk
                </p>
              </>
            )}
            <Methodology text={report?.methodology.churn} />
          </CardContent>
        </Card>

        <Card className="bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">Trial conversion</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <CardSkeleton />
            ) : !report?.trialConversion.dataAvailable ? (
              <SectionEmpty
                title="No trial data"
                description="No subscriptions have entered a trial — conversion appears once trials are wired to checkout."
              />
            ) : (
              <>
                <p className="text-3xl font-semibold tabular-nums text-foreground">
                  {pct(report.trialConversion.conversionRate)}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {report.trialConversion.converted} converted ÷ {report.trialConversion.everTrialed}{' '}
                  ever trialed ({report.trialConversion.trialingNow} trialing now)
                </p>
              </>
            )}
            <Methodology text={report?.methodology.trialConversion} />
          </CardContent>
        </Card>

        <Card className="bg-surface">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-semibold">
              Payment success ({report?.windowDays ?? 30}d)
            </CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <CardSkeleton />
            ) : !report?.payments.dataAvailable ? (
              <SectionEmpty
                title="No payment attempts"
                description="No captured or failed subscription payments in the window."
              />
            ) : (
              <>
                <p className="text-3xl font-semibold tabular-nums text-foreground">
                  {pct(report.payments.successRate)}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {report.payments.captured} captured / {report.payments.failed} failed
                </p>
              </>
            )}
            <Methodology text={report?.methodology.paymentSuccessRate} />
          </CardContent>
        </Card>
      </div>

      {/* ── Coupon performance ── */}
      <Card className="bg-surface">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">Coupon performance</CardTitle>
          <CardDescription className="text-sm text-muted-foreground">
            Redemptions per coupon and attributed subscription revenue
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={4} cols={4} />
            </div>
          ) : !report || report.coupons.rows.length === 0 ? (
            <div className="p-4">
              <SectionEmpty
                title="No coupons yet"
                description="Coupon performance appears once coupons are created and redeemed."
              />
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Redemptions</TableHead>
                  <TableHead className="text-right">Attributed revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.coupons.rows.map((c) => (
                  <TableRow key={c.couponId}>
                    <TableCell className="font-mono text-sm">{c.code}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-medium">
                        {c.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{c.redemptions}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.attributedAmountPaise > 0 ? inr(c.attributedAmountPaise) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {!loading && report && report.coupons.rows.length > 0 && (
            <div className="p-4">
              {!report.coupons.dataAvailable && (
                <p className="mb-2 text-xs text-muted-foreground">
                  No redemptions recorded yet — counts are honest zeros.
                </p>
              )}
              <Methodology text={report.methodology.couponPerformance} />
            </div>
          )}
        </CardContent>
      </Card>

      {report && (
        <p className="text-xs text-muted-foreground">
          <TicketPercent className="mr-1 inline size-3.5" aria-hidden="true" />
          {report.methodology.dataAvailability}
        </p>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  icon: Icon,
  accent,
  hint,
  unavailable,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  hint?: string;
  unavailable?: boolean;
}) {
  return (
    <Card className="bg-surface">
      <CardContent className="flex items-start gap-3 p-5">
        <div className={`flex size-8 shrink-0 items-center justify-center rounded-md ${accent}`}>
          <Icon className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm text-muted-foreground">{label}</div>
          <div className="mt-1 truncate text-2xl font-semibold tabular-nums text-foreground">
            {value}
          </div>
          {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
          {unavailable && (
            <div className="mt-1 text-xs italic text-muted-foreground">
              No data yet — honest zero, not a fabricated number.
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** A compact methodology list (used by card groups). */
function MethodologyBlock({ lines }: { lines: Array<[string, string | undefined]> }) {
  const defined = lines.filter(([, v]) => typeof v === 'string');
  if (defined.length === 0) return null;
  return (
    <Card className="bg-info-soft border-info-border">
      <CardContent className="p-4">
        <div className="flex items-start gap-2 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
          <ul className="space-y-1.5 text-xs leading-relaxed text-info">
            {defined.map(([label, text]) => (
              <li key={label}>
                <strong className="font-semibold">{label}:</strong> {text}
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
