import React from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { useRoute, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useApi, formatINR, type ShopProfile } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, Loading, ErrorView, SectionHeader } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function ShopDetailScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const route = useRoute<{ key: string; name: string; params: { slug: string } }>();
  const slug = route.params.slug;
  const { data, loading, error, refresh } = useApi<ShopProfile>(`/shops/${slug}`);

  if (loading && !data) return <Loading label="Loading shop…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const pricing = typeof data?.pricingConfig === 'string' ? JSON.parse(data.pricingConfig) : data?.pricingConfig;

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}>
      <Card style={{ marginBottom: 16 }}>
        <Text style={{ fontSize: 24, fontWeight: '700', color: theme.text }}>{data?.name}</Text>
        <Text style={{ fontSize: 14, color: theme.textMuted, marginTop: 4 }}>{data?.address}</Text>
        {data?.description ? <Text style={{ fontSize: 14, color: theme.text, marginTop: 12 }}>{data.description}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, color: theme.textMuted, textTransform: 'uppercase' }}>Status</Text>
            <Text style={{ color: data?.acceptingOrders ? theme.success : theme.danger, fontWeight: '600' }}>
              {data?.acceptingOrders ? 'Accepting orders' : 'Closed'}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, color: theme.textMuted, textTransform: 'uppercase' }}>UPI</Text>
            <Text style={{ color: theme.text, fontWeight: '600' }}>{data?.upiId}</Text>
          </View>
        </View>
      </Card>

      <SectionHeader title="Pricing" />
      <Card style={{ marginBottom: 16 }}>
        <Row label="B/W A4 per page" value={formatINR(pricing?.bw_a4_per_page ?? 200)} theme={theme} />
        <Row label="Color A4 per page" value={formatINR(pricing?.color_a4_per_page ?? 500)} theme={theme} />
        <Row label="Minimum order" value={formatINR(pricing?.min_order_value ?? 1000)} theme={theme} />
      </Card>

      <SectionHeader title="Payment options" />
      <Card style={{ marginBottom: 16 }}>
        <Text style={{ color: theme.textMuted, fontSize: 14 }}>
          {data?.paymentMethods === 'upi' ? 'UPI only' : data?.paymentMethods === 'cash' ? 'Cash on pickup' : 'UPI + Cash'}
          {data?.cashOnPickup ? ' · Cash on pickup available' : ''}
        </Text>
      </Card>

      <Button label="Start a print order" onPress={() => nav.navigate('PrintStudio', { slug })} />
    </ScrollView>
  );
}

function Row({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' }}>
      <Text style={{ color: theme.textMuted, fontSize: 14 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({});
