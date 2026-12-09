import React, { useEffect, useState } from 'react';
import { View, ScrollView, StyleSheet, Alert, KeyboardAvoidingView, Platform } from 'react-native';
import { api, useApi } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, TextField, Loading, ErrorView } from '../components';

export function ProfileEditScreen() {
  const { theme } = useTheme();
  const { data, loading, error, refresh } = useApi<{ id: string; name: string | null; phone: string | null }>('/customer/me');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) {
      setName(data.name ?? '');
      setPhone(data.phone ?? '');
    }
  }, [data]);

  if (loading && !data) return <Loading label="Loading profile…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const save = async () => {
    setSaving(true);
    try {
      await api.patch('/customer/me', { name: name.trim() || null, phone: phone.trim() || null });
      Alert.alert('Saved', 'Profile updated.');
      refresh();
    } catch (e) {
      Alert.alert('Save failed', e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        <Card>
          <TextField label="Display name" value={name} onChangeText={setName} placeholder="Your name" autoCapitalize="words" />
          <TextField label="Phone" value={phone} onChangeText={setPhone} placeholder="9876543210" keyboardType="phone-pad" />
        </Card>
        <Button label="Save changes" onPress={save} loading={saving} style={{ marginTop: 16 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({});
