import React from 'react';
import { View, Text, ScrollView, StyleSheet, Switch, Alert, Linking } from 'react-native';
import { useAuth, API_BASE_URL } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, SectionHeader } from '../components';

export function SettingsScreen() {
  const { theme, mode, toggle } = useTheme();
  const { session, logout } = useAuth();

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <SectionHeader title="Appearance" />
      <Card style={{ marginBottom: 16 }}>
        <View style={styles.row}>
          <View>
            <Text style={[styles.label, { color: theme.text }]}>Dark mode</Text>
            <Text style={[styles.sub, { color: theme.textMuted }]}>Follow system or toggle manually</Text>
          </View>
          <Switch
            value={mode === 'dark'}
            onValueChange={toggle}
            trackColor={{ false: theme.border, true: theme.primary }}
            thumbColor="#fff"
          />
        </View>
      </Card>

      <SectionHeader title="Account" />
      <Card style={{ marginBottom: 16 }}>
        <Row label="Email" value={session?.user.email ?? '—'} theme={theme} />
        <Row label="Role" value={session?.user.role ?? '—'} theme={theme} />
        <Row label="Shop ID" value={session?.user.shopId ?? '—'} theme={theme} />
      </Card>

      <SectionHeader title="Support" />
      <Card style={{ marginBottom: 16 }}>
        <Button
          label="Open help center"
          variant="outline"
          onPress={() => Linking.openURL(`${API_BASE_URL}/help`)}
          style={{ marginBottom: 8 }}
        />
        <Button
          label="Contact support"
          variant="outline"
          onPress={() => Linking.openURL(`${API_BASE_URL}/contact`)}
        />
      </Card>

      <SectionHeader title="Danger zone" />
      <Card>
        <Button label="Sign out" variant="danger" onPress={logout} />
      </Card>

      <Text style={[styles.version, { color: theme.textMuted }]}>
        Printelyx Business v1.0.0 · React Native / Expo
      </Text>
    </ScrollView>
  );
}

function Row({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <View style={styles.row}>
      <Text style={{ fontSize: 14, color: theme.textMuted, flex: 1 }}>{label}</Text>
      <Text style={{ fontSize: 14, color: theme.text, fontWeight: '500', flex: 2 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' },
  label: { fontSize: 16, fontWeight: '600' },
  sub: { fontSize: 12, marginTop: 2 },
  version: { fontSize: 12, textAlign: 'center', marginTop: 24 },
});
