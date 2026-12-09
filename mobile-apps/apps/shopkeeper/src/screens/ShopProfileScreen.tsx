import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { useApi, api, type ShopProfile } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, TextField, Loading, ErrorView, SectionHeader } from '../components';

export function ShopProfileScreen() {
  const { theme } = useTheme();
  const { data, loading, error, refresh } = useApi<ShopProfile>('/shops/me');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Partial<ShopProfile>>({});

  useEffect(() => {
    if (data) {
      setForm({
        name: data.name,
        description: data.description ?? '',
        phone: data.phone,
        address: data.address,
        fullAddress: data.fullAddress ?? '',
        city: data.city ?? '',
        state: data.state ?? '',
        pincode: data.pincode ?? '',
        upiId: data.upiId,
        paymentPhone: data.paymentPhone ?? '',
        paymentInstructions: data.paymentInstructions ?? '',
        acceptingOrders: data.acceptingOrders,
        cashOnPickup: data.cashOnPickup,
        minutesPerPageBw: data.minutesPerPageBw,
        minutesPerPageColor: data.minutesPerPageColor,
      });
    }
  }, [data]);

  if (loading && !data) return <Loading label="Loading profile…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const save = async () => {
    setSaving(true);
    try {
      await api.patch('/shops/me', form);
      Alert.alert('Saved', 'Shop profile updated.');
      refresh();
    } catch (e) {
      Alert.alert('Save failed', e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof ShopProfile, v: string | number | boolean) =>
    setForm((f) => ({ ...f, [k]: v }));

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <SectionHeader title="Shop identity" />
        <Card style={{ marginBottom: 16 }}>
          <TextField label="Shop name" value={String(form.name ?? '')} onChangeText={(v) => set('name', v)} />
          <TextField label="Description" value={String(form.description ?? '')} onChangeText={(v) => set('description', v)} placeholder="Short tagline" />
        </Card>

        <SectionHeader title="Contact & location" />
        <Card style={{ marginBottom: 16 }}>
          <TextField label="Phone" value={String(form.phone ?? '')} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" />
          <TextField label="Address" value={String(form.address ?? '')} onChangeText={(v) => set('address', v)} />
          <TextField label="Full address" value={String(form.fullAddress ?? '')} onChangeText={(v) => set('fullAddress', v)} placeholder="Shop no, street, landmark" />
          <TextField label="City" value={String(form.city ?? '')} onChangeText={(v) => set('city', v)} />
          <TextField label="State" value={String(form.state ?? '')} onChangeText={(v) => set('state', v)} />
          <TextField label="PIN code" value={String(form.pincode ?? '')} onChangeText={(v) => set('pincode', v)} keyboardType="numeric" />
        </Card>

        <SectionHeader title="Payment" />
        <Card style={{ marginBottom: 16 }}>
          <TextField label="UPI ID" value={String(form.upiId ?? '')} onChangeText={(v) => set('upiId', v)} placeholder="shop@upi" />
          <TextField label="Payment phone" value={String(form.paymentPhone ?? '')} onChangeText={(v) => set('paymentPhone', v)} keyboardType="phone-pad" />
          <TextField label="Payment instructions" value={String(form.paymentInstructions ?? '')} onChangeText={(v) => set('paymentInstructions', v)} placeholder="Notes for customers" />
        </Card>

        <SectionHeader title="Operations" />
        <Card style={{ marginBottom: 16 }}>
          <TextField
            label="Min/page B/W (minutes)"
            value={String(form.minutesPerPageBw ?? 1)}
            onChangeText={(v) => set('minutesPerPageBw', Number(v) || 0)}
            keyboardType="numeric"
          />
          <TextField
            label="Min/page color (minutes)"
            value={String(form.minutesPerPageColor ?? 2)}
            onChangeText={(v) => set('minutesPerPageColor', Number(v) || 0)}
            keyboardType="numeric"
          />
        </Card>

        <Button label="Save changes" onPress={save} loading={saving} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({});
