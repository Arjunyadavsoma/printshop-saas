'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Lock } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import type { useApiClient } from '@/components/phase2/use-api-client';

interface Analytics {
  revenue: { totalPaise: number; formatted: string };
  orderCount: { total: number; paid: number };
  byStatus: Record<string, number>;
  popular: { color: number; bw: number; duplex: number; simplex: number; a4: number; a3: number; other: number };
  hours: number[];
  peakHourUtc: number | null;
}

const PIE_COLOURS = ['#f59e0b', '#10b981', '#0ea5e9', '#8b5cf6', '#a3a3a3', '#ef4444', '#f97316'];

export function DashboardAnalytics({ api }: { api: ReturnType<typeof useApiClient> }) {
  const [a, setA] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  // Phase H (fixes the analytics-403 UX): a 403 used to leave this
  // component stuck on the loading spinner forever. The server now
  // answers entitlement denials with error.code ENTITLEMENT_REQUIRED + a
  // structured payload (upgradeHint, renewalRoute in error.details) —
  // render an actionable upsell card instead of a dead-end, and a retry
  // card for genuine server errors.
  const [denied, setDenied] = useState<{ upgradeHint?: string; renewalRoute?: string } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void (async () => {
      const r = await api.request<{
        data?: Analytics;
        error?: { code?: string; details?: { upgradeHint?: string; renewalRoute?: string } };
      }>('GET', '/api/v1/shops/me/analytics');
      if (r.data?.data) setA(r.data.data);
      else if (r.status === 403 && r.data?.error?.code === 'ENTITLEMENT_REQUIRED') {
        setDenied(r.data.error.details ?? {});
      } else if (r.status !== 200) {
        setFailed(true);
      }
      setLoading(false);
    })();
  }, [api]);

  if (loading) return <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> loading analytics…</div>;

  if (denied) {
    return (
      <Card className="border-brand/30 bg-brand-soft">
        <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Lock className="size-5 shrink-0 text-brand" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-foreground">
                Analytics is a Starter feature — upgrade to unlock
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {denied.upgradeHint ??
                  'Your current plan does not include the analytics dashboard. Renew or upgrade to see revenue, order mix and peak hours.'}
              </p>
            </div>
          </div>
          <Link
            href={denied.renewalRoute ?? '/shop/billing'}
            className="shrink-0 rounded-lg bg-brand px-3.5 py-2 text-center text-xs font-semibold text-brand-foreground hover:bg-brand/90"
          >
            View plans &amp; upgrade
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (failed || !a) {
    return (
      <Card className="border-border">
        <CardHeader className="pb-1 pt-3"><CardTitle className="text-sm">Analytics unavailable</CardTitle></CardHeader>
        <CardContent className="pb-3 text-xs text-muted-foreground">
          Analytics could not be loaded just now. Your orders and queue are unaffected — try again in a moment.
        </CardContent>
      </Card>
    );
  }

  const statusData = Object.entries(a.byStatus).filter(([, v]) => v > 0).map(([name, value]) => ({ name, value }));
  const popularData = [
    { name: 'Colour', value: a.popular.color }, { name: 'B&W', value: a.popular.bw },
    { name: 'Duplex', value: a.popular.duplex }, { name: 'Simplex', value: a.popular.simplex },
  ].filter((d) => d.value > 0);
  const hourData = a.hours.map((count, h) => ({ hour: `${h}h`, count }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Revenue" value={a.revenue.formatted} />
        <Stat label="Orders" value={String(a.orderCount.total)} />
        <Stat label="Paid" value={String(a.orderCount.paid)} />
        <Stat label="Peak hr (UTC)" value={a.peakHourUtc !== null ? `${a.peakHourUtc}:00` : '—'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Orders by status">
          {statusData.length === 0 ? <Empty /> : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={statusData} dataKey="value" nameKey="name" outerRadius={70} label>
                  {statusData.map((_, i) => <Cell key={i} fill={PIE_COLOURS[i % PIE_COLOURS.length]} />)}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
        <ChartCard title="Popular settings">
          {popularData.length === 0 ? <Empty /> : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={popularData}>
                <XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} allowDecimals={false} /><Tooltip />
                <Bar dataKey="value" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </div>
      <ChartCard title="Orders by hour (UTC)">
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={hourData}>
            <XAxis dataKey="hour" tick={{ fontSize: 9 }} interval={2} /><YAxis tick={{ fontSize: 11 }} allowDecimals={false} /><Tooltip />
            <Bar dataKey="count" fill="#10b981" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="border-border"><CardContent className="p-3">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-xl font-bold text-foreground">{value}</p>
    </CardContent></Card>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="border-border"><CardHeader className="pb-1 pt-3"><CardTitle className="text-sm">{title}</CardTitle></CardHeader>
      <CardContent className="pb-3">{children}</CardContent></Card>
  );
}

function Empty() { return <p className="py-12 text-center text-xs text-muted-foreground">No data yet — complete an order to populate.</p>; }
