import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth, useApi, type ShopProfile } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Loading } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList> & {
  navigate: (screen: string, params?: object) => void;
};

export function MoreScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const { session, logout } = useAuth();
  const { data: shop, loading } = useApi<ShopProfile>('/shops/me');

  const items: Array<{ label: string; icon: string; route?: string; action?: () => void }> = [
    { label: 'Analytics', icon: '📊', route: 'Analytics' },
    { label: 'Daily reports', icon: '📅', route: 'Reports' },
    { label: 'Shop profile', icon: '🏪', route: 'ShopProfile' },
    { label: 'Subscription & billing', icon: '⭐', route: 'Subscription' },
    { label: 'Settings', icon: '⚙️', route: 'Settings' },
  ];

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Text style={[styles.title, { color: theme.text }]}>More</Text>

      {loading ? <Loading /> : null}
      {shop ? (
        <Card style={{ marginBottom: 16 }}>
          <Text style={[styles.shopName, { color: theme.text }]}>{shop.name}</Text>
          <Text style={[styles.shopSlug, { color: theme.textMuted }]}>/{shop.slug}</Text>
          <View style={styles.tierRow}>
            <Text style={[styles.tier, { color: theme.primary }]}>
              {shop.subscription.effectiveTier.toUpperCase()}
            </Text>
            <Text style={[styles.tierSub, { color: theme.textMuted }]}>
              {shop.subscription.isActive ? 'Active' : 'Inactive'}
            </Text>
          </View>
        </Card>
      ) : null}

      <View style={styles.menu}>
        {items.map((it) => (
          <Pressable
            key={it.label}
            onPress={() => (it.route ? nav.navigate(it.route) : it.action?.())}
            style={({ pressed }) => [
              styles.menuItem,
              { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Text style={styles.menuIcon}>{it.icon}</Text>
            <Text style={[styles.menuLabel, { color: theme.text }]}>{it.label}</Text>
            <Text style={[styles.chevron, { color: theme.textMuted }]}>›</Text>
          </Pressable>
        ))}
      </View>

      <Pressable
        onPress={() => logout()}
        style={({ pressed }) => [
          styles.menuItem,
          { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.7 : 1, marginTop: 24 },
        ]}
      >
        <Text style={styles.menuIcon}>⎋</Text>
        <Text style={[styles.menuLabel, { color: theme.danger }]}>Sign out</Text>
      </Pressable>

      <Text style={[styles.version, { color: theme.textMuted }]}>
        Printelyx Business v1.0.0 · {session?.user.email}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 24, fontWeight: '700', marginBottom: 16, marginTop: 8 },
  shopName: { fontSize: 18, fontWeight: '700' },
  shopSlug: { fontSize: 14, marginTop: 2 },
  tierRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  tier: { fontSize: 13, fontWeight: '700' },
  tierSub: { fontSize: 12 },
  menu: { gap: 8 },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 12,
  },
  menuIcon: { fontSize: 20 },
  menuLabel: { fontSize: 16, fontWeight: '500', flex: 1 },
  chevron: { fontSize: 22, fontWeight: '300' },
  version: { fontSize: 12, textAlign: 'center', marginTop: 24 },
});
