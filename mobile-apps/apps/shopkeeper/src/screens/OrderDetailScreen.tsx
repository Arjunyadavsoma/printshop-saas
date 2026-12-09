import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  RefreshControl,
  Alert,
  Linking,
  Share,
} from 'react-native';
import { useRoute } from '@react-navigation/native';
import {
  useApi,
  useMutation,
  api,
  formatINR,
  formatDate,
  formatTime,
  relativeTime,
  formatMB,
  API_BASE_URL,
  type Order,
  type OrderFile,
} from '@printelyx/core';
import { useTheme } from '../theme';
import {
  Card,
  Button,
  StatusBadge,
  Loading,
  ErrorView,
  SectionHeader,
} from '../components';

export function OrderDetailScreen() {
  const { theme } = useTheme();
  const route = useRoute<{ key: string; name: string; params: { orderId: string } }>();
  const orderId = route.params.orderId;
  const { data: order, loading, error, refresh } = useApi<Order>(`/shops/me/orders/${orderId}`, {
    intervalMs: 10000,
  });
  const { mutate, pending } = useMutation();
  const [acting, setActing] = useState(false);

  if (loading && !order) return <Loading label="Loading order…" />;
  if (error && !order) return <ErrorView message={error} onRetry={refresh} />;
  if (!order) return <ErrorView message="Order not found" />;

  const files = order.files ?? [];

  const doAction = async (
    label: string,
    path: string,
    method: 'POST' | 'PATCH' = 'POST',
    body?: unknown,
  ) => {
    setActing(true);
    try {
      await mutate(method, `/shops/me/orders/${orderId}${path}`, body);
      Alert.alert('Done', label);
      refresh();
    } catch (e) {
      Alert.alert('Failed', e instanceof Error ? e.message : 'Action failed');
    } finally {
      setActing(false);
    }
  };

  const downloadFile = async (file: OrderFile) => {
    try {
      // The backend streams the bytes through a shopkeeper-authed route.
      const url = `${API_BASE_URL}/api/v1/shops/me/orders/${orderId}/files/${file.id}/download`;
      await Linking.openURL(url);
    } catch (e) {
      Alert.alert('Download failed', e instanceof Error ? e.message : 'Could not open file');
    }
  };

  const canStart = order.status === 'paid' || order.status === 'queued';
  const canComplete = order.status === 'printing' || order.status === 'printed' || order.status === 'ready';
  const canCancel = order.status !== 'collected' && order.status !== 'cancelled';

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
    >
      {/* Order header */}
      <Card style={{ marginBottom: 16 }}>
        <View style={styles.rowBetween}>
          <View>
            <Text style={[styles.token, { color: theme.text }]}>{order.tokenNumber ?? '—'}</Text>
            <Text style={[styles.muted, { color: theme.textMuted }]}>{order.customerName ?? 'Walk-in'}</Text>
          </View>
          <StatusBadge status={order.status} />
        </View>
        <View style={[styles.divider, { backgroundColor: theme.border }]} />
        <View style={styles.metaGrid}>
          <Meta label="Total" value={formatINR(order.totalAmountPaise)} theme={theme} />
          <Meta label="Placed" value={relativeTime(order.createdAt)} theme={theme} />
          <Meta label="Payment" value={order.paidAt ? 'Verified' : 'Pending'} theme={theme} />
          <Meta label="UTR" value={order.paymentUtr ?? '—'} theme={theme} />
        </View>
      </Card>

      {/* Actions */}
      <View style={styles.actionsRow}>
        {canStart ? (
          <Button label="Start printing" onPress={() => doAction('Order moved to printing', '/start')} loading={acting} style={{ flex: 1 }} />
        ) : null}
        {canComplete ? (
          <Button
            label="Mark collected"
            variant="secondary"
            onPress={() =>
              Alert.alert('Mark collected?', 'This deletes the customer files from storage.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Collect', onPress: () => doAction('Order collected', '/complete') },
              ])
            }
            loading={acting}
            style={{ flex: 1 }}
          />
        ) : null}
        {canCancel ? (
          <Button
            label="Cancel"
            variant="danger"
            onPress={() =>
              Alert.alert('Cancel order?', 'The customer will be notified.', [
                { text: 'No', style: 'cancel' },
                { text: 'Cancel order', style: 'destructive', onPress: () => doAction('Order cancelled', '/cancel') },
              ])
            }
            loading={acting}
            style={{ flex: 1 }}
          />
        ) : null}
      </View>

      {/* Files */}
      <SectionHeader title={`Files (${files.length})`} />
      {files.length === 0 ? (
        <Text style={[styles.muted, { color: theme.textMuted }]}>No files in this order.</Text>
      ) : (
        files.map((f) => <FileCard key={f.id} file={f} theme={theme} onDownload={() => downloadFile(f)} />)
      )}

      {/* Notes */}
      <SectionHeader title="Notes" />
      <Card>
        <Text style={[styles.muted, { color: order.notes ? theme.text : theme.textMuted }]}>
          {order.notes || 'No internal notes yet.'}
        </Text>
      </Card>

      <Button
        label="Share order link"
        variant="ghost"
        onPress={() =>
          Share.share({ message: `Printelyx order ${order.tokenNumber ?? orderId} — status: ${order.status}` })
        }
        style={{ marginTop: 16 }}
      />
    </ScrollView>
  );
}

function Meta({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: 11, color: theme.textMuted, textTransform: 'uppercase', fontWeight: '500' }}>{label}</Text>
      <Text style={{ fontSize: 14, color: theme.text, fontWeight: '600', marginTop: 2 }}>{value}</Text>
    </View>
  );
}

function FileCard({
  file,
  theme,
  onDownload,
}: {
  file: OrderFile;
  theme: ReturnType<typeof useTheme>['theme'];
  onDownload: () => void;
}) {
  return (
    <Card style={{ marginBottom: 12 }}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: theme.text }} numberOfLines={1}>
            {file.originalFilename}
          </Text>
          <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 4 }}>
            {file.pageCount ?? '—'} pages · {file.copies} copies · {file.colorMode.toUpperCase()} ·{' '}
            {file.duplex ? 'Duplex' : 'Simplex'} · {file.paperSize.toUpperCase()}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <StatusBadge status={file.status} />
            <Text style={{ fontSize: 12, color: theme.textMuted }}>
              {formatINR(file.pricePaise)}
            </Text>
          </View>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        <Button label="Download" variant="outline" onPress={onDownload} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  token: { fontSize: 20, fontWeight: '700' },
  muted: { fontSize: 13 },
  divider: { height: 1, marginVertical: 12 },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  actionsRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
});
