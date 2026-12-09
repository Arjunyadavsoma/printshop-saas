import React from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
  Alert,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useApi, api, relativeTime, formatMB, type Device } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Loading, ErrorView, EmptyState, Button } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function DevicesScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const { data, loading, error, refresh } = useApi<{ devices: Device[] }>(
    '/shops/me/devices',
    { intervalMs: 15000 },
  );

  if (loading && !data) return <Loading label="Loading devices…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const devices = data?.devices ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Devices</Text>
        <Text style={[styles.count, { color: theme.textMuted }]}>{devices.length}</Text>
      </View>

      <FlatList
        data={devices}
        keyExtractor={(d) => d.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
        ListEmptyComponent={
          <EmptyState
            title="No devices connected"
            subtitle="Pair a Windows PC from the shop dashboard to enable automatic printing."
          />
        }
        renderItem={({ item }) => (
          <Card onPress={() => nav.navigate('DeviceDetail', { deviceId: item.id })}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <View style={styles.top}>
                  <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>{item.name}</Text>
                  <View style={[styles.pill, { backgroundColor: item.isOnline ? theme.success + '22' : theme.textMuted + '22' }]}>
                    <Text style={{ color: item.isOnline ? theme.success : theme.textMuted, fontSize: 10, fontWeight: '700' }}>
                      {item.isOnline ? 'ONLINE' : 'OFFLINE'}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  {item.printerName ?? 'No printer'} · {item.os ?? '—'} · v{item.version ?? '?'}
                </Text>
                <Text style={[styles.time, { color: theme.textMuted }]}>
                  Last seen {relativeTime(item.lastSeenAt)}
                </Text>
                {item.storageUsedMb !== null ? (
                  <View style={styles.storageRow}>
                    <Text style={[styles.storageLabel, { color: theme.textMuted }]}>Storage</Text>
                    <Text style={[styles.storageVal, { color: theme.text }]}>
                      {formatMB(item.storageUsedMb)} / {formatMB(item.storageQuotaMb)}
                    </Text>
                    <Text style={[styles.storageLabel, { color: theme.textMuted }]}>
                      {item.storageFileCount ?? 0} files
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
            {!item.isEnabled ? (
              <Text style={[styles.disabled, { color: theme.danger }]}>Disabled</Text>
            ) : null}
          </Card>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '700' },
  count: { fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  name: { fontSize: 16, fontWeight: '600', flex: 1 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  muted: { fontSize: 13, marginTop: 2 },
  time: { fontSize: 12, marginTop: 4 },
  storageRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  storageLabel: { fontSize: 11 },
  storageVal: { fontSize: 13, fontWeight: '600' },
  disabled: { fontSize: 12, marginTop: 8, fontWeight: '600' },
});
