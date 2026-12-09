import React from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, Alert } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useApi, api, relativeTime, formatMB, type Device } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, Loading, ErrorView, StatCard, SectionHeader, EmptyState } from '../components';

export function DeviceDetailScreen() {
  const { theme } = useTheme();
  const route = useRoute<{ key: string; name: string; params: { deviceId: string } }>();
  const deviceId = route.params.deviceId;
  const { data, loading, error, refresh } = useApi<{ devices: Device[] }>('/shops/me/devices', {
    intervalMs: 10000,
  });

  if (loading && !data) return <Loading label="Loading device…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const device = data?.devices.find((d) => d.id === deviceId);
  if (!device) return <ErrorView message="Device not found" />;

  const revoke = () => {
    Alert.alert('Revoke device?', 'This disconnects the companion PC immediately.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.delete(`/shops/me/devices/${device.id}`);
            refresh();
          } catch (e) {
            Alert.alert('Failed', e instanceof Error ? e.message : 'Could not revoke');
          }
        },
      },
    ]);
  };

  const usagePct =
    device.storageQuotaMb && device.storageQuotaMb > 0
      ? Math.round(((device.storageUsedMb ?? 0) / device.storageQuotaMb) * 100)
      : null;

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
    >
      <Card style={{ marginBottom: 16 }}>
        <Text style={[styles.name, { color: theme.text }]}>{device.name}</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          {device.printerName ?? 'No printer configured'}
        </Text>
        <View style={styles.row}>
          <View style={[styles.pill, { backgroundColor: device.isOnline ? theme.success + '22' : theme.textMuted + '22' }]}>
            <Text style={{ color: device.isOnline ? theme.success : theme.textMuted, fontSize: 11, fontWeight: '700' }}>
              {device.isOnline ? 'ONLINE' : 'OFFLINE'}
            </Text>
          </View>
          {!device.isEnabled ? (
            <View style={[styles.pill, { backgroundColor: theme.danger + '22' }]}>
              <Text style={{ color: theme.danger, fontSize: 11, fontWeight: '700' }}>DISABLED</Text>
            </View>
          ) : null}
        </View>
      </Card>

      <SectionHeader title="Storage" />
      {device.storageUsedMb !== null ? (
        <View style={styles.statRow}>
          <StatCard label="Used" value={formatMB(device.storageUsedMb)} accent={theme.primary} />
          <StatCard label="Quota" value={formatMB(device.storageQuotaMb)} accent={theme.accent} />
          <StatCard label="Files" value={String(device.storageFileCount ?? 0)} accent={theme.success} />
        </View>
      ) : (
        <EmptyState title="No storage telemetry" subtitle="The companion has not reported local storage stats yet." />
      )}

      {usagePct !== null ? (
        <Card style={{ marginTop: 12 }}>
          <Text style={[styles.muted, { color: theme.textMuted }]}>Disk usage</Text>
          <View style={styles.barBg}>
            <View style={[styles.barFill, { width: `${usagePct}%`, backgroundColor: usagePct > 85 ? theme.danger : theme.success }]} />
          </View>
          <Text style={[styles.muted, { color: theme.text }]}>{usagePct}% used · {formatMB(device.storageFreeDiskMb)} free on disk</Text>
        </Card>
      ) : null}

      <SectionHeader title="Diagnostics" />
      <Card>
        <Row label="Agent ID" value={device.id} theme={theme} />
        <Row label="OS" value={device.os ?? '—'} theme={theme} />
        <Row label="Version" value={device.version ?? '—'} theme={theme} />
        <Row label="Last seen" value={relativeTime(device.lastSeenAt)} theme={theme} />
        <Row label="Paired" value={new Date(device.createdAt).toLocaleDateString('en-IN')} theme={theme} />
        <Row label="Storage reported" value={relativeTime(device.storageReportedAt)} theme={theme} />
      </Card>

      <Button label="Revoke device" variant="danger" onPress={revoke} style={{ marginTop: 24 }} />
    </ScrollView>
  );
}

function Row({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <View style={styles.row2}>
      <Text style={{ fontSize: 13, color: theme.textMuted, flex: 1 }}>{label}</Text>
      <Text style={{ fontSize: 13, color: theme.text, fontWeight: '500', flex: 2 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: 20, fontWeight: '700' },
  muted: { fontSize: 13, marginTop: 2 },
  row: { flexDirection: 'row', gap: 8, marginTop: 12 },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  statRow: { flexDirection: 'row', gap: 8 },
  barBg: { height: 10, borderRadius: 5, backgroundColor: '#E2E8F0', marginTop: 8, marginBottom: 6, overflow: 'hidden' },
  barFill: { height: 10, borderRadius: 5 },
  row2: { flexDirection: 'row', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' },
});
