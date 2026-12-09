import React, { useState } from 'react';
import { View, Text, FlatList, StyleSheet, RefreshControl, Pressable, ScrollView, TextInput } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useApi, type NearbyResponse, type NearbyShop } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Loading, ErrorView, EmptyState, Button } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const RADII = [1, 3, 5, 10, 25];

export function DiscoverScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const [search, setSearch] = useState('');
  const [radius, setRadius] = useState(10);
  const [openNow, setOpenNow] = useState(false);

  const query = new URLSearchParams();
  if (search) query.set('search', search);
  query.set('radius', String(radius));
  if (openNow) query.set('openNow', 'true');
  query.set('limit', '20');

  const { data, loading, error, refresh } = useApi<NearbyResponse>(`/shops/nearby?${query.toString()}`, {
    intervalMs: 30000,
  });

  if (loading && !data) return <Loading label="Finding shops…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const shops = data?.shops ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.text }]}>Discover</Text>
      </View>

      <View style={[styles.searchWrap, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <TextInput value={search} onChangeText={setSearch} placeholder="Search shops by name or area"
          placeholderTextColor={theme.textMuted} style={{ flex: 1, color: theme.text, paddingVertical: 10 }} />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        <Text style={[styles.filterLabel, { color: theme.textMuted }]}>Radius:</Text>
        {RADII.map((r) => (
          <Pressable key={r} onPress={() => setRadius(r)}
            style={[styles.chip, { backgroundColor: r === radius ? theme.primary : theme.surfaceAlt, borderColor: r === radius ? theme.primary : theme.border }]}>
            <Text style={{ color: r === radius ? theme.textInverse : theme.textMuted, fontSize: 12, fontWeight: '600' }}>{r}km</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => setOpenNow((v) => !v)}
          style={[styles.chip, { backgroundColor: openNow ? theme.success : theme.surfaceAlt, borderColor: openNow ? theme.success : theme.border }]}>
          <Text style={{ color: openNow ? '#fff' : theme.textMuted, fontSize: 12, fontWeight: '600' }}>Open now</Text>
        </Pressable>
      </ScrollView>

      <FlatList
        data={shops}
        keyExtractor={(s) => s.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
        ListEmptyComponent={<EmptyState title="No shops found" subtitle="Try a wider radius or different search." />}
        renderItem={({ item }: { item: NearbyShop }) => (
          <Card onPress={() => nav.navigate('ShopDetail', { slug: item.slug })}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: theme.text }}>{item.name}</Text>
            <Text style={{ fontSize: 13, color: theme.textMuted, marginTop: 2 }} numberOfLines={2}>{item.address}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
              <Tag label={item.openStatus} color={item.openStatus === 'Open' ? theme.success : theme.textMuted} bg={theme.surfaceAlt} />
              {item.distanceLabel ? <Tag label={item.distanceLabel} color={theme.primary} bg={theme.primaryLight} /> : null}
              {item.waitMinutes ? <Tag label={`~${item.waitMinutes}m`} color={theme.textMuted} bg={theme.surfaceAlt} /> : null}
              <Tag label={`₹${item.pricingSummary.bwA4PerPage / 100}/pg B/W`} color={theme.textMuted} bg={theme.surfaceAlt} />
            </View>
            {item.availableServices.length > 0 ? (
              <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 8 }}>
                {item.availableServices.join(' · ')}
              </Text>
            ) : null}
          </Card>
        )}
      />
    </View>
  );
}

function Tag({ label, color, bg }: { label: string; color: string; bg: string }) {
  return <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: bg }}><Text style={{ color, fontSize: 11, fontWeight: '600' }}>{label}</Text></View>;
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '700' },
  searchWrap: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: 12, marginHorizontal: 16, paddingHorizontal: 14, marginBottom: 8 },
  filterRow: { paddingHorizontal: 16, paddingBottom: 12, gap: 8, alignItems: 'center' },
  filterLabel: { fontSize: 12, fontWeight: '600' },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1.5 },
});
