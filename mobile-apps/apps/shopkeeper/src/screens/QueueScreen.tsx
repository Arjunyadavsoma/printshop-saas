import React from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { useApi, relativeTime, type QueueTask, type Device } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, StatusBadge, Loading, ErrorView, EmptyState } from '../components';

export function QueueScreen() {
  const { theme } = useTheme();
  const { data, loading, error, refresh } = useApi<{ tasks: QueueTask[]; count: number }>(
    '/shop/queue',
    { intervalMs: 8000 },
  );
  // Computer/printer state — best-effort side-poll of the SAME devices feed
  // the Devices tab uses (no new backend surface): the queue only advances
  // when a paired PC is printing, so the operator needs the linkage visible.
  const devices = useApi<{ devices: Device[] }>('/shops/me/devices', {
    intervalMs: 30000,
  });

  if (loading && !data) return <Loading label="Loading queue…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const tasks = data?.tasks ?? [];
  const computers = devices.data?.devices ?? [];
  const online = computers.filter((d) => d.isEnabled !== false && d.isOnline);
  // Tri-state: null while the first devices fetch is in flight OR failed
  // (offline) — the strip stays hidden rather than claiming "no computer".
  const computerState: 'none' | 'online' | 'offline' | null =
    (devices.loading || devices.error !== null) && !devices.data
      ? null
      : computers.length === 0
        ? 'none'
        : online.length > 0
          ? 'online'
          : 'offline';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Print Queue</Text>
        <Text style={[styles.count, { color: theme.textMuted }]}>{data?.count ?? 0} tasks</Text>
      </View>

      {computerState !== null ? (
        <View style={[styles.computerStrip, { backgroundColor: theme.surfaceAlt }]}>
          <View
            style={[
              styles.computerDot,
              { backgroundColor: computerState === 'online' ? theme.success : computerState === 'none' ? theme.textMuted : theme.warning },
            ]}
          />
          <Text style={[styles.computerText, { color: theme.text }]} numberOfLines={1}>
            {computerState === 'online'
              ? `Computer online · ${online[0].name}${online.length > 1 ? ` +${online.length - 1}` : ''} · ${online[0].printerName ?? 'printer set on PC'}`
              : computerState === 'offline'
                ? 'Computer offline — paused tasks will not print'
                : 'No computer paired — pair one from Devices'}
          </Text>
        </View>
      ) : null}

      <FlatList
        data={tasks}
        keyExtractor={(t) => t.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
        ListEmptyComponent={
          <EmptyState title="Queue is empty" subtitle="Print tasks will appear here as orders are paid." />
        }
        renderItem={({ item }) => (
          <Card>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.filename, { color: theme.text }]} numberOfLines={1}>
                  {item.fileOriginalName ?? item.orderId}
                </Text>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  {item.copies ?? 1} copies · {item.colorMode ?? '—'} · {item.sheetCount ?? '—'} sheets
                </Text>
                <View style={styles.meta}>
                  <StatusBadge status={item.status} />
                  {item.held ? <StatusBadge status="cancelled" /> : null}
                  <Text style={[styles.time, { color: theme.textMuted }]}>{relativeTime(item.createdAt)}</Text>
                </View>
                {item.agentName ? (
                  <Text style={[styles.agent, { color: theme.textMuted }]}>→ {item.agentName}</Text>
                ) : null}
              </View>
              <Text style={[styles.priority, { color: theme.primary }]}>P{item.priority}</Text>
            </View>
          </Card>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  computerStrip: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 10, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  computerDot: { width: 8, height: 8, borderRadius: 4 },
  computerText: { fontSize: 12, fontWeight: '600' },
  title: { fontSize: 24, fontWeight: '700' },
  count: { fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  filename: { fontSize: 15, fontWeight: '600' },
  muted: { fontSize: 13, marginTop: 4 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  time: { fontSize: 12 },
  agent: { fontSize: 12, marginTop: 6 },
  priority: { fontSize: 16, fontWeight: '700' },
});
