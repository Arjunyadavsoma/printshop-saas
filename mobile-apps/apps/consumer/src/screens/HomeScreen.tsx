import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, RefreshControl } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useApi, useAuth, formatINR, relativeTime, type NearbyResponse, type Order } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, Loading, ErrorView, SectionHeader, StatusBadge, EmptyState } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList> & {
  navigate: (screen: string, params?: object) => void;
};

export function HomeScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const { session } = useAuth();
  const nearby = useApi<NearbyResponse>('/shops/nearby?limit=6', { intervalMs: 60000 });
  const orders = useApi<{ orders: Order[] } | Order[]>('/customer/orders?limit=3', { intervalMs: 30000 });

  if (nearby.loading && !nearby.data) return <Loading label="Loading…" />;

  const recentOrders = Array.isArray(orders.data) ? orders.data : orders.data?.orders ?? [];

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={nearby.loading} onRefresh={nearby.refresh} tintColor={theme.primary} />}>
      <View style={styles.hero}>
        <Text style={styles.heroGreet}>Hi {session?.user.name?.split(' ')[0] ?? 'there'} 👋</Text>
        <Text style={[styles.heroTitle, { color: theme.text }]}>What do you need printed today?</Text>
        <Button label="Find a shop" onPress={() => nav.navigate('Discover')} style={{ marginTop: 16 }} />
      </View>

      <SectionHeader title="Recent orders" action={recentOrders.length > 0 ? <Pressable onPress={() => nav.navigate('Orders')}><Text style={{ color: theme.primary, fontSize: 13, fontWeight: '600' }}>All</Text></Pressable> : undefined} />
      {recentOrders.length === 0 ? (
        <Card>
          <Text style={{ color: theme.textMuted, fontSize: 14 }}>No orders yet. Find a shop to print your first document.</Text>
        </Card>
      ) : (
        recentOrders.map((o) => (
          <Card key={o.id} onPress={() => nav.navigate('TrackOrder', { orderId: o.id, token: o.customerToken })} style={{ marginBottom: 10 }}>
            <View style={styles.orderRow}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontWeight: '700', color: theme.text }}>{o.shopName ?? 'Shop'}</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>{relativeTime(o.createdAt)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: theme.text }}>{formatINR(o.totalAmountPaise)}</Text>
                <StatusBadge status={o.status} />
              </View>
            </View>
          </Card>
        ))
      )}

      <SectionHeader title="Shops near you" action={<Pressable onPress={() => nav.navigate('Discover')}><Text style={{ color: theme.primary, fontSize: 13, fontWeight: '600' }}>See all</Text></Pressable>} />
      {nearby.error ? <ErrorView message={nearby.error} onRetry={nearby.refresh} /> : null}
      {(nearby.data?.shops ?? []).length === 0 && !nearby.loading ? (
        <EmptyState title="No shops found" subtitle="Try allowing location access on the Discover tab." />
      ) : (
        (nearby.data?.shops ?? []).slice(0, 4).map((s) => (
          <Card key={s.id} onPress={() => nav.navigate('ShopDetail', { slug: s.slug })} style={{ marginBottom: 10 }}>
            <View style={styles.shopRow}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text }}>{s.name}</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={1}>{s.address}</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                  <Text style={{ color: s.openStatus === 'Open' ? theme.success : theme.textMuted, fontSize: 12, fontWeight: '600' }}>{s.openStatus}</Text>
                  {s.distanceLabel ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>· {s.distanceLabel}</Text> : null}
                  {s.waitMinutes ? <Text style={{ color: theme.textMuted, fontSize: 12 }}>· ~{s.waitMinutes}m wait</Text> : null}
                </View>
              </View>
            </View>
          </Card>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hero: { padding: 20, borderRadius: 20, backgroundColor: '#2563EB', marginBottom: 16 },
  heroGreet: { color: '#fff', fontSize: 14, opacity: 0.9 },
  heroTitle: { color: '#fff', fontSize: 22, fontWeight: '700', marginTop: 4 },
  orderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  shopRow: { flexDirection: 'row', alignItems: 'center' },
});
