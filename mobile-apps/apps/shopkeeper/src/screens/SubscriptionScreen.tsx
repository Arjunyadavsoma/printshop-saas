import React from 'react';
import { View, Text, ScrollView, StyleSheet, RefreshControl, Alert, Linking } from 'react-native';
import { useApi, api, type SubscriptionView } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, StatCard, SectionHeader, Loading, ErrorView } from '../components';

export function SubscriptionScreen() {
  const { theme } = useTheme();
  const { data, loading, error, refresh } = useApi<SubscriptionView>('/shops/me/subscription');

  if (loading && !data) return <Loading label="Loading subscription…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const s = data?.summary;
  const sub = data?.subscription;

  const cancel = () => {
    Alert.alert('Cancel subscription?', 'You will keep access until the period ends.', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Cancel',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.post('/shops/me/subscription/cancel');
            Alert.alert('Cancelled', 'Your subscription will end at period close.');
            refresh();
          } catch (e) {
            Alert.alert('Failed', e instanceof Error ? e.message : 'Could not cancel');
          }
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
    >
      <Card style={{ marginBottom: 16 }}>
        <View style={styles.row}>
          <Text style={[styles.tierLabel, { color: theme.textMuted }]}>Current plan</Text>
          <Text style={[styles.tier, { color: theme.primary }]}>
            {(s?.effectiveTier ?? 'free').toUpperCase()}
          </Text>
        </View>
        <Text style={[styles.state, { color: s?.isActive ? theme.success : theme.danger }]}>
          {s?.state ?? '—'}
        </Text>
        {s?.daysUntilExpiry !== null && s?.daysUntilExpiry !== undefined ? (
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            {s.daysUntilExpiry > 0
              ? `${s.daysUntilExpiry} days remaining`
              : `Expired ${Math.abs(s.daysUntilExpiry)} days ago`}
          </Text>
        ) : null}
        {s?.inGracePeriod ? (
          <Text style={[styles.warning, { color: theme.warning }]}>In grace period</Text>
        ) : null}
      </Card>

      <SectionHeader title="Features" />
      <Card style={{ marginBottom: 16 }}>
        {(s?.features ?? []).length === 0 ? (
          <Text style={[styles.muted, { color: theme.textMuted }]}>No features listed.</Text>
        ) : (
          (s?.features ?? []).map((f) => (
            <View key={f} style={styles.featureRow}>
              <Text style={{ color: theme.success, fontSize: 16 }}>✓</Text>
              <Text style={[styles.feature, { color: theme.text }]}>{f}</Text>
            </View>
          ))
        )}
      </Card>

      {sub ? (
        <>
          <SectionHeader title="Billing" />
          <Card style={{ marginBottom: 16 }}>
            <Row label="Status" value={sub.status} theme={theme} />
            <Row label="Provider" value={sub.provider ?? '—'} theme={theme} />
            <Row label="Plan" value={sub.planName} theme={theme} />
            <Row label="Current period" value={`${sub.currentPeriodStart?.slice(0, 10) ?? '—'} → ${sub.currentPeriodEnd?.slice(0, 10) ?? '—'}`} theme={theme} />
            <Row label="Cancel at period end" value={sub.cancelAtPeriodEnd ? 'Yes' : 'No'} theme={theme} />
          </Card>
        </>
      ) : null}

      <Button
        label="Manage billing"
        variant="primary"
        onPress={() => Linking.openURL('https://printelyx.cc.cd/shop/billing')}
        style={{ marginBottom: 8 }}
      />
      {sub && !sub.cancelAtPeriodEnd ? (
        <Button label="Cancel subscription" variant="danger" onPress={cancel} />
      ) : null}
    </ScrollView>
  );
}

function Row({ label, value, theme }: { label: string; value: string; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <View style={styles.row}>
      <Text style={{ fontSize: 13, color: theme.textMuted, flex: 1 }}>{label}</Text>
      <Text style={{ fontSize: 14, color: theme.text, fontWeight: '600', flex: 2 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(0,0,0,0.06)' },
  tierLabel: { fontSize: 12, textTransform: 'uppercase', fontWeight: '500' },
  tier: { fontSize: 24, fontWeight: '800' },
  state: { fontSize: 14, fontWeight: '600', marginTop: 4, textTransform: 'capitalize' },
  muted: { fontSize: 13, marginTop: 4 },
  warning: { fontSize: 12, marginTop: 4, fontWeight: '600' },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  feature: { fontSize: 14 },
});
