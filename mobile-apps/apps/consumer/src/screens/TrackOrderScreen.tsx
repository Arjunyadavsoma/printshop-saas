import React from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, Linking } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { useApi, formatINR, formatTime, type OrderStatusResponse, ORDER_STATUSES } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, Loading, ErrorView, SectionHeader, StatusBadge } from '../components';

export function TrackOrderScreen() {
  const { theme } = useTheme();
  const route = useRoute<{ key: string; name: string; params: { orderId: string; token?: string } }>();
  const orderId = route.params.orderId;
  const token = route.params.token;

  const headers = token ? { 'X-Order-Token': token } : undefined;
  const { data, loading, error, refresh } = useApi<OrderStatusResponse>(`/orders/${orderId}/status`, {
    intervalMs: 5000,
  });

  if (loading && !data) return <Loading label="Loading order…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const currentIdx = ORDER_STATUSES.indexOf(data?.status ?? 'awaiting_payment');

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}>
      <Card style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <Text style={{ fontSize: 12, color: theme.textMuted }}>Token</Text>
            <Text style={{ fontSize: 22, fontWeight: '800', color: theme.text }}>{data?.tokenNumber ?? '—'}</Text>
          </View>
          <StatusBadge status={data?.status ?? 'awaiting_payment'} />
        </View>
        <View style={{ height: 1, backgroundColor: theme.border, marginVertical: 12 }} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ fontSize: 11, color: theme.textMuted }}>Total</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: theme.text }}>{data?.totalFormatted ?? formatINR(data?.totalAmountPaise ?? 0)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ fontSize: 11, color: theme.textMuted }}>Payment</Text>
            <Text style={{ fontSize: 14, fontWeight: '600', color: data?.paidAt ? theme.success : theme.warning }}>
              {data?.paidAt ? 'Verified' : 'Pending'}
            </Text>
          </View>
        </View>
      </Card>

      <SectionHeader title="Progress" />
      <Card style={{ marginBottom: 16 }}>
        {ORDER_STATUSES.map((s, i) => {
          const done = i <= currentIdx;
          const current = i === currentIdx;
          return (
            <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: done ? theme.primary : theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: done ? '#fff' : theme.textMuted, fontSize: 12, fontWeight: '700' }}>{done ? (current ? '•' : '✓') : ''}</Text>
              </View>
              <Text style={{ color: current ? theme.primary : done ? theme.text : theme.textMuted, fontSize: 14, fontWeight: current ? '700' : '500' }}>
                {s.replace(/_/g, ' ')}
              </Text>
            </View>
          );
        })}
      </Card>

      <SectionHeader title="Files" />
      {(data?.files ?? []).map((f) => (
        <Card key={f.id} style={{ marginBottom: 10 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: theme.text }} numberOfLines={1}>{f.filename}</Text>
          <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 4 }}>
            {f.pageCount ?? '—'} pages · {f.copies} copies · {f.colorMode.toUpperCase()}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <StatusBadge status={f.status} />
            <Text style={{ color: theme.textMuted, fontSize: 12 }}>{formatINR(f.pricePaise)}</Text>
          </View>
        </Card>
      ))}

      {(data?.delivery ?? []).length > 0 ? (
        <>
          <SectionHeader title="Delivery" />
          <Card>
            {(data?.delivery ?? []).map((d) => (
              <View key={d.jobId} style={{ paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' }}>
                <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{d.agentName ?? 'Device'}</Text>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>{d.status} · {formatTime(d.receivedAt)}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      {!data?.paidAt ? (
        <Button label="Pay now" onPress={() => Linking.openURL(`https://printelyx.cc.cd/o/${token ?? orderId}`)} style={{ marginTop: 16 }} />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({});
