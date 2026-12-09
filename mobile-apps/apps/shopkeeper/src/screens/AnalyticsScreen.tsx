import React from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { useApi, formatINR, formatINRCompact, type AnalyticsResponse, ORDER_STATUSES } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, StatCard, SectionHeader, Loading, ErrorView, StatusBadge } from '../components';

export function AnalyticsScreen() {
  const { theme } = useTheme();
  const { data, loading, error, refresh } = useApi<AnalyticsResponse>('/shops/me/analytics');

  if (loading && !data) return <Loading label="Loading analytics…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const a = data;
  const maxRev = Math.max(...(a?.dailyRevenue ?? []).map((d) => d.revenuePaise), 1);

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
    >
      <View style={styles.statRow}>
        <StatCard label="Total revenue" value={formatINRCompact(a?.revenue.totalPaise ?? 0)} sub={a?.revenue.formatted} accent={theme.success} />
        <StatCard label="Total orders" value={String(a?.orderCount.total ?? 0)} sub={`${a?.orderCount.paid ?? 0} paid`} accent={theme.primary} />
      </View>

      <SectionHeader title="Revenue trend (7 days)" />
      <Card>
        {(a?.dailyRevenue ?? []).map((d) => {
          const pct = Math.round((d.revenuePaise / maxRev) * 100);
          return (
            <View key={d.date} style={styles.trendItem}>
              <Text style={[styles.trendDate, { color: theme.textMuted }]}>
                {new Date(d.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              </Text>
              <View style={styles.trendBarWrap}>
                <View style={[styles.trendBarFill, { width: `${pct}%`, backgroundColor: theme.accent }]} />
              </View>
              <Text style={[styles.trendVal, { color: theme.text }]}>
                {formatINRCompact(d.revenuePaise)}
              </Text>
              <Text style={[styles.trendOrders, { color: theme.textMuted }]}>{d.orders}</Text>
            </View>
          );
        })}
      </Card>

      <SectionHeader title="Status mix" />
      <Card>
        <View style={styles.statusGrid}>
          {ORDER_STATUSES.map((s) => (
            <View key={s} style={styles.statusItem}>
              <StatusBadge status={s} />
              <Text style={[styles.statusCount, { color: theme.text }]}>{a?.byStatus[s] ?? 0}</Text>
            </View>
          ))}
        </View>
      </Card>

      <SectionHeader title="Peak hours" />
      <Card>
        <View style={styles.hoursRow}>
          {(a?.hours ?? new Array(24).fill(0)).map((count, hr) => {
            const maxH = Math.max(...(a?.hours ?? []), 1);
            const h = Math.round((count / maxH) * 60) + 2;
            return (
              <View key={hr} style={styles.hourCol}>
                <View style={[styles.hourBar, { height: h, backgroundColor: hr === a?.peakHour ? theme.primary : theme.accent + '88' }]} />
                <Text style={[styles.hourLabel, { color: theme.textMuted }]}>{hr % 6 === 0 ? `${hr}` : ''}</Text>
              </View>
            );
          })}
        </View>
        <Text style={[styles.peakNote, { color: theme.textMuted }]}>
          Peak at {a?.peakHour ?? '—'}:00 ({a?.timezone})
        </Text>
      </Card>

      <SectionHeader title="Popular settings" />
      <Card>
        <Text style={[styles.muted, { color: theme.textMuted }]}>Color vs B/W</Text>
        <View style={styles.splitRow}>
          <Text style={[styles.splitVal, { color: theme.text }]}>{a?.popular.color ?? 0} color</Text>
          <Text style={[styles.splitVal, { color: theme.text }]}>{a?.popular.bw ?? 0} B/W</Text>
        </View>
        <View style={styles.divider} />
        <Text style={[styles.muted, { color: theme.textMuted }]}>Duplex vs Simplex</Text>
        <View style={styles.splitRow}>
          <Text style={[styles.splitVal, { color: theme.text }]}>{a?.popular.duplex ?? 0} duplex</Text>
          <Text style={[styles.splitVal, { color: theme.text }]}>{a?.popular.simplex ?? 0} simplex</Text>
        </View>
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  statRow: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  trendItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 8 },
  trendDate: { fontSize: 12, width: 56 },
  trendBarWrap: { flex: 1, height: 12, backgroundColor: 'rgba(0,0,0,0.06)', borderRadius: 6, overflow: 'hidden' },
  trendBarFill: { height: 12, borderRadius: 6 },
  trendVal: { fontSize: 13, fontWeight: '600', width: 64 },
  trendOrders: { fontSize: 12, width: 32 },
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  statusItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusCount: { fontSize: 16, fontWeight: '700' },
  hoursRow: { flexDirection: 'row', alignItems: 'flex-end', height: 80, gap: 2 },
  hourCol: { flex: 1, alignItems: 'center' },
  hourBar: { width: '80%', borderRadius: 3, maxHeight: 62 },
  hourLabel: { fontSize: 8, marginTop: 2 },
  peakNote: { fontSize: 12, marginTop: 8, textAlign: 'center' },
  muted: { fontSize: 13 },
  splitRow: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 6 },
  splitVal: { fontSize: 14, fontWeight: '600' },
  divider: { height: 1, backgroundColor: 'rgba(0,0,0,0.06)', marginVertical: 12 },
});
