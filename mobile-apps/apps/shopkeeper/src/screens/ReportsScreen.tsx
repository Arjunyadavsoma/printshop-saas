import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { useApi, formatINR, type DailyReport } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, StatCard, SectionHeader, Loading, ErrorView, StatusBadge } from '../components';

export function ReportsScreen() {
  const { theme } = useTheme();
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const { data, loading, error, refresh } = useApi<DailyReport>(
    `/shops/me/reports/daily?date=${date}`,
  );

  if (loading && !data) return <Loading label="Loading report…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const r = data;

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
    >
      <Text style={[styles.dateLabel, { color: theme.textMuted }]}>
        {date} ({r?.timezone ?? 'Asia/Kolkata'})
      </Text>

      <View style={styles.statRow}>
        <StatCard label="Orders today" value={String(r?.summary.totalOrders ?? 0)} accent={theme.primary} />
        <StatCard label="Verified" value={String(r?.summary.verifiedPayments ?? 0)} accent={theme.success} />
        <StatCard label="Pending" value={String(r?.summary.pendingPayments ?? 0)} accent={theme.warning} />
      </View>

      <SectionHeader title="Collections" />
      <Card>
        <Row label="Total order value" value={r?.totals.totalOrderValue ?? '—'} theme={theme} />
        <Row label="Verified collections" value={r?.totals.verifiedCollections ?? '—'} theme={theme} highlight={theme.success} />
        <Row label="Outstanding" value={r?.totals.outstanding ?? '—'} theme={theme} highlight={theme.warning} />
        <Row label="Cancelled value" value={r?.totals.cancelledValue ?? '—'} theme={theme} highlight={theme.danger} />
      </Card>

      <SectionHeader title="Orders today" />
      {(r?.orders ?? []).length === 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>No orders placed today.</Text>
      ) : (
        (r?.orders ?? []).map((o) => (
          <Card key={o.id} style={{ marginBottom: 10 }}>
            <View style={styles.orderRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.token, { color: theme.text }]}>{o.tokenNumber}</Text>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  {new Date(o.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.amount, { color: theme.text }]}>{o.totalAmount}</Text>
                <StatusBadge status={o.status} />
              </View>
            </View>
            <Text style={[styles.utr, { color: o.paymentVerified ? theme.success : theme.textMuted }]}>
              {o.paymentVerified ? `Verified · ${o.paymentUtr ?? ''}` : 'Pending verification'}
            </Text>
          </Card>
        ))
      )}
    </ScrollView>
  );
}

function Row({ label, value, theme, highlight }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme']; highlight?: string }) {
  return (
    <View style={styles.row}>
      <Text style={{ fontSize: 14, color: theme.textMuted, flex: 1 }}>{label}</Text>
      <Text style={{ fontSize: 15, fontWeight: '700', color: highlight ?? theme.text }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  dateLabel: { fontSize: 14, fontWeight: '600', marginBottom: 16, marginTop: 8 },
  statRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' },
  orderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  token: { fontSize: 15, fontWeight: '700' },
  muted: { fontSize: 12, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '600', marginBottom: 4 },
  utr: { fontSize: 11, marginTop: 8 },
});
