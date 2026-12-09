import React from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, Switch, Linking, Alert } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuth, useApi, API_BASE_URL, type AuthUser } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, SectionHeader, Loading } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function ProfileScreen() {
  const { theme, mode, toggle } = useTheme();
  const nav = useNavigation<Nav>();
  const { session, logout } = useAuth();
  const { data: profile, loading } = useApi<{ id: string; email: string; name: string | null; phone: string | null; googleLinked: boolean; createdAt: string }>('/customer/me');

  const u: AuthUser | undefined = session?.user;

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <View style={styles.profileHeader}>
        <View style={[styles.avatar, { backgroundColor: theme.primary }]}>
          <Text style={styles.avatarText}>{(u?.name ?? u?.email ?? '?')[0]?.toUpperCase()}</Text>
        </View>
        <Text style={{ fontSize: 20, fontWeight: '700', color: theme.text }}>{u?.name ?? 'Customer'}</Text>
        <Text style={{ fontSize: 14, color: theme.textMuted }}>{u?.email}</Text>
        {profile?.googleLinked ? (
          <View style={[styles.googlePill, { backgroundColor: theme.success + '22' }]}>
            <Text style={{ color: theme.success, fontSize: 11, fontWeight: '700' }}>GOOGLE LINKED</Text>
          </View>
        ) : null}
      </View>

      {loading ? <Loading /> : null}

      <SectionHeader title="Account" />
      <Card style={{ marginBottom: 16 }}>
        <Row label="Name" value={profile?.name ?? '—'} theme={theme} />
        <Row label="Phone" value={profile?.phone ?? 'Not set'} theme={theme} />
        <Row label="Member since" value={profile?.createdAt ? new Date(profile.createdAt).toLocaleDateString('en-IN') : '—'} theme={theme} />
      </Card>

      <Pressable onPress={() => nav.navigate('ProfileEdit')} style={({ pressed }) => [styles.menuItem, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}>
        <Text style={{ fontSize: 20 }}>✎</Text>
        <Text style={{ fontSize: 16, fontWeight: '500', color: theme.text, flex: 1 }}>Edit profile</Text>
        <Text style={{ color: theme.textMuted, fontSize: 22 }}>›</Text>
      </Pressable>

      <SectionHeader title="Preferences" />
      <Card style={{ marginBottom: 16 }}>
        <View style={styles.row}>
          <View>
            <Text style={{ fontSize: 16, fontWeight: '600', color: theme.text }}>Dark mode</Text>
            <Text style={{ fontSize: 12, color: theme.textMuted }}>Toggle appearance</Text>
          </View>
          <Switch value={mode === 'dark'} onValueChange={toggle} trackColor={{ false: theme.border, true: theme.primary }} thumbColor="#fff" />
        </View>
      </Card>

      <SectionHeader title="Support" />
      <Card style={{ marginBottom: 16 }}>
        <Button label="Help center" variant="outline" onPress={() => Linking.openURL(`${API_BASE_URL}/help`)} style={{ marginBottom: 8 }} />
        <Button label="Contact support" variant="outline" onPress={() => Linking.openURL(`${API_BASE_URL}/contact`)} />
      </Card>

      <Button label="Sign out" variant="danger" onPress={logout} />
      <Text style={{ color: theme.textMuted, fontSize: 12, textAlign: 'center', marginTop: 16 }}>Printelyx v1.0.0</Text>
    </ScrollView>
  );
}

function Row({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <View style={styles.row}>
      <Text style={{ color: theme.textMuted, fontSize: 14, flex: 1 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600', flex: 2 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  profileHeader: { alignItems: 'center', marginBottom: 24, gap: 4 },
  avatar: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  avatarText: { color: '#fff', fontSize: 30, fontWeight: '800' },
  googlePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, marginTop: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' },
  menuItem: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 16, gap: 12, marginBottom: 16 },
});
