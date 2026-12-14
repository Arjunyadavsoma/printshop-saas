import React from 'react';
import { View, ScrollView, StyleSheet, RefreshControl, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useApi, useShopSync, formatINR, formatINRCompact, relativeTime, type AnalyticsResponse, type ShopProfile, ORDER_STATUSES } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, StatCard, SectionHeader, Loading, ErrorView, StatusBadge } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList> & {
  navigate: (screen: string, params?: object) => void;
};

export function DashboardScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const analytics = useApi<AnalyticsResponse>('/shops/me/analytics', { intervalMs: 30000 });
  const shop = useApi<ShopProfile>('/shops/me');

  // Snapshot sync (Phase 5): core's useShopSync polls the shop's change feed
  // every 15s (cursor outbox → counts-probe fallback — see
  // packages/core/src/sync.ts) and fires when something moved, so the
  // dashboard refetches immediately instead of waiting out its own 30s
  // poll. The refresh callback is stable (useApi's useCallback), so the
  // sync loop mounts once.
  useShopSync(() => {
    void analytics.refresh();
  });

  if (analytics.loading && !analytics.data) return <Loading label="Loading dashboard…" />;
  if (analytics.error && !analytics.data) return <ErrorView message={analytics.error} onRetry={analytics.refresh} />;

  const a = analytics.data;
  const s = shop.data;

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={analytics.loading} onRefresh={analytics.refresh} tintColor={theme.primary} />}
    >
      <View style={styles.header}>
        <View>
          <TextGreeting name={s?.name} theme={theme} />
        </View>
        <View style={[styles.onlinePill, { backgroundColor: s?.acceptingOrders ? theme.success + '22' : theme.textMuted + '22' }]}>
          <Text style={{ color: s?.acceptingOrders ? theme.success : theme.textMuted, fontSize: 11, fontWeight: '600' }}>
            {s?.acceptingOrders ? 'ACCEPTING' : 'PAUSED'}
          </Text>
        </View>
      </View>

      <View style={styles.statRow}>
        <StatCard
          label="Revenue"
          value={formatINRCompact(a?.revenue.totalPaise ?? 0)}
          sub={a?.revenue.formatted}
          accent={theme.success}
        />
        <StatCard
          label="Orders"
          value={String(a?.orderCount.total ?? 0)}
          sub={`${a?.orderCount.paid ?? 0} paid`}
          accent={theme.primary}
        />
      </View>

      <SectionHeader title="Status breakdown" />
      <Card style={styles.statusCard}>
        <View style={styles.statusGrid}>
          {ORDER_STATUSES.map((status) => (
            <View key={status} style={styles.statusItem}>
              <StatusBadge status={status} />
              <Text style={[styles.statusCount, { color: theme.text }]}>
                {String(a?.byStatus[status] ?? 0)}
              </Text>
            </View>
          ))}
        </View>
      </Card>

      <SectionHeader title="Last 7 days" />
      <Card>
        <View style={styles.trendRow}>
          {(a?.dailyRevenue ?? []).map((d) => {
            const maxRev = Math.max(...(a?.dailyRevenue ?? []).map((x) => x.revenuePaise), 1);
            const h = Math.round((d.revenuePaise / maxRev) * 80) + 4;
            return (
              <View key={d.date} style={styles.trendCol}>
                <View style={[styles.trendBar, { height: h, backgroundColor: theme.accent }]} />
                <Text style={[styles.trendLabel, { color: theme.textMuted }]}>
                  {new Date(d.date).toLocaleDateString('en-IN', { weekday: 'short' }).charAt(0)}
                </Text>
              </View>
            );
          })}
        </View>
      </Card>

      <SectionHeader
        title="Quick actions"
        action={undefined}
      />
      <View style={styles.actions}>
        <Card onPress={() => nav.navigate('Orders')} style={styles.actionCard}>
          <Text style={[styles.actionIcon]}>☰</Text>
          <Text style={[styles.actionLabel, { color: theme.text }]}>View orders</Text>
        </Card>
        <Card onPress={() => nav.navigate('Analytics')} style={styles.actionCard}>
          <Text style={[styles.actionIcon]}>📊</Text>
          <Text style={[styles.actionLabel, { color: theme.text }]}>Analytics</Text>
        </Card>
        <Card onPress={() => nav.navigate('ShopProfile')} style={styles.actionCard}>
          <Text style={[styles.actionIcon]}>🏪</Text>
          <Text style={[styles.actionLabel, { color: theme.text }]}>Shop profile</Text>
        </Card>
        <Card onPress={() => nav.navigate('Subscription')} style={styles.actionCard}>
          <Text style={[styles.actionIcon]}>⭐</Text>
          <Text style={[styles.actionLabel, { color: theme.text }]}>Subscription</Text>
        </Card>
      </View>

      <SectionHeader title="Recent activity" />
      <Text style={[styles.muted, { color: theme.textMuted }]}>
        Peak hour: {a?.peakHour !== null && a?.peakHour !== undefined ? `${a.peakHour}:00 (${a.timezone})` : '—'}
      </Text>
    </ScrollView>
  );
}

function TextGreeting({ name, theme }: { name?: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  const hr = new Date().getHours();
  const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
  return (
    <View>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{greet}</Text>
      <Text style={{ fontSize: 14, color: theme.textMuted }}>{name ?? 'Your shop'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, marginTop: 8 },
  onlinePill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  statRow: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  statusCard: {},
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  statusItem: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 100 },
  statusCount: { fontSize: 18, fontWeight: '700' },
  trendRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 100 },
  trendCol: { alignItems: 'center', gap: 4, flex: 1 },
  trendBar: { width: 18, borderRadius: 4 },
  trendLabel: { fontSize: 11 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  actionCard: { flex: 1, minWidth: 140, alignItems: 'center', paddingVertical: 20 },
  actionIcon: { fontSize: 28, marginBottom: 8 },
  actionLabel: { fontSize: 14, fontWeight: '600' },
  muted: { fontSize: 13, marginBottom: 16 },
});
