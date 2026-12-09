import React, { useState } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
  Pressable,
  ScrollView,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { usePaginated, formatINR, relativeTime, ORDER_STATUSES, type Order, type OrderStatus } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, StatusBadge, Loading, ErrorView, EmptyState } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const FILTERS: Array<{ label: string; value: OrderStatus | 'all' }> = [
  { label: 'All', value: 'all' },
  { label: 'Pending', value: 'awaiting_payment' },
  { label: 'Queued', value: 'queued' },
  { label: 'Printing', value: 'printing' },
  { label: 'Ready', value: 'ready' },
  { label: 'Collected', value: 'collected' },
];

export function OrdersScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const [filter, setFilter] = useState<OrderStatus | 'all'>('all');

  const path = filter === 'all' ? '/shops/me/orders' : `/shops/me/orders?status=${filter}`;
  const { items, loading, loadingMore, error, hasMore, loadMore, refresh } =
    usePaginated<Order>(path, 30, { intervalMs: 15000 });

  if (loading && items.length === 0) return <Loading label="Loading orders…" />;
  if (error && items.length === 0) return <ErrorView message={error} onRetry={refresh} />;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Orders</Text>
        <Text style={[styles.count, { color: theme.textMuted }]}>{items.length}</Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        {FILTERS.map((f) => {
          const active = filter === f.value;
          return (
            <Pressable
              key={f.value}
              onPress={() => setFilter(f.value)}
              style={[
                styles.chip,
                { backgroundColor: active ? theme.primary : theme.surfaceAlt, borderColor: active ? theme.primary : theme.border },
              ]}
            >
              <Text style={{ color: active ? theme.textInverse : theme.textMuted, fontSize: 13, fontWeight: '600' }}>
                {f.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <FlatList
        data={items}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
        ListEmptyComponent={
          <EmptyState title="No orders yet" subtitle="New customer orders will appear here in real time." />
        }
        renderItem={({ item }) => (
          <Card onPress={() => nav.navigate('OrderDetail', { orderId: item.id })}>
            <View style={styles.orderRow}>
              <View style={{ flex: 1 }}>
                <View style={styles.orderTop}>
                  <Text style={[styles.token, { color: theme.text }]}>
                    {item.tokenNumber ?? item.customerToken?.slice(0, 8) ?? '—'}
                  </Text>
                  <StatusBadge status={item.status} />
                </View>
                <Text style={[styles.customer, { color: theme.textMuted }]} numberOfLines={1}>
                  {item.customerName ?? item.customerPhone ?? 'Walk-in customer'}
                </Text>
                <View style={styles.orderMeta}>
                  <Text style={[styles.amount, { color: theme.text }]}>{formatINR(item.totalAmountPaise)}</Text>
                  <Text style={[styles.time, { color: theme.textMuted }]}>{relativeTime(item.createdAt)}</Text>
                </View>
              </View>
            </View>
          </Card>
        )}
        onEndReached={() => hasMore && loadMore()}
        onEndReachedThreshold={0.3}
        ListFooterComponent={loadingMore ? <Loading /> : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '700' },
  count: { fontSize: 14 },
  filterRow: { paddingHorizontal: 16, paddingBottom: 12, gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1.5 },
  orderRow: { flexDirection: 'row' },
  orderTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  token: { fontSize: 16, fontWeight: '700' },
  customer: { fontSize: 13, marginBottom: 8 },
  orderMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amount: { fontSize: 15, fontWeight: '600' },
  time: { fontSize: 12 },
});
