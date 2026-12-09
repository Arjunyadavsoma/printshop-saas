import React from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { usePaginated, formatINR, relativeTime, type Order } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, StatusBadge, Loading, ErrorView, EmptyState } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function OrdersScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const { items, loading, loadingMore, error, hasMore, loadMore, refresh } =
    usePaginated<Order>('/customer/orders', 30, { intervalMs: 20000 });

  if (loading && items.length === 0) return <Loading label="Loading orders…" />;
  if (error && items.length === 0) return <ErrorView message={error} onRetry={refresh} />;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Your orders</Text>
        <Text style={[styles.count, { color: theme.textMuted }]}>{items.length}</Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(o) => o.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
        ListEmptyComponent={<EmptyState title="No orders yet" subtitle="Your print orders will appear here." />}
        renderItem={({ item }) => (
          <Card onPress={() => nav.navigate('TrackOrder', { orderId: item.id, token: item.customerToken })}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text }}>{item.shopName ?? 'Shop'}</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>Token {item.tokenNumber ?? item.customerToken?.slice(0, 6) ?? '—'}</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>{relativeTime(item.createdAt)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Text style={{ fontSize: 15, fontWeight: '700', color: theme.text }}>{formatINR(item.totalAmountPaise)}</Text>
                <StatusBadge status={item.status} />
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
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
