import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Alert } from 'react-native';
import { useAuth } from '@printelyx/core';
import { useTheme } from '../../theme';
import { Button, TextField } from '../../components';

export function RegisterScreen() {
  const { theme } = useTheme();
  const { register, error } = useAuth();
  const [shopName, setShopName] = useState('');
  const [slug, setSlug] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [upiId, setUpiId] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const onRegister = async () => {
    if (!shopName.trim() || !email.trim() || !password || !upiId.trim()) {
      Alert.alert('Missing details', 'Shop name, email, UPI ID and password are required.');
      return;
    }
    if (password.length < 8) {
      Alert.alert('Weak password', 'Password must be at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await register({
        name: shopName.trim(),
        shopName: shopName.trim(),
        slug: slug.trim().toLowerCase() || undefined,
        email: email.trim().toLowerCase(),
        phone: phone.trim() || undefined,
        upiId: upiId.trim(),
        password,
      });
    } catch {
      // error surfaced via useAuth().error
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { backgroundColor: theme.bg }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.heading, { color: theme.text }]}>Create your print shop</Text>
      <Text style={[styles.sub, { color: theme.textMuted }]}>
        Set up your shop profile, UPI ID and pricing in one step.
      </Text>

      <TextField label="Shop name" value={shopName} onChangeText={setShopName} placeholder="e.g. QuickPrint Hub" />
      <TextField
        label="Shop URL slug (optional)"
        value={slug}
        onChangeText={(v) => setSlug(v.replace(/[^a-z0-9-]/gi, '').toLowerCase())}
        placeholder="quickprint"
      />
      <TextField label="Owner email" value={email} onChangeText={setEmail} placeholder="owner@shop.com" keyboardType="email-address" />
      <TextField label="Phone" value={phone} onChangeText={setPhone} placeholder="9876543210" keyboardType="phone-pad" />
      <TextField label="UPI ID" value={upiId} onChangeText={setUpiId} placeholder="shop@upi" />
      <TextField label="Password" value={password} onChangeText={setPassword} placeholder="min 8 characters" secureTextEntry />

      {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

      <Button label="Create shop & sign in" onPress={onRegister} loading={submitting} style={{ marginTop: 8 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 24 },
  heading: { fontSize: 24, fontWeight: '700', marginBottom: 4 },
  sub: { fontSize: 14, marginBottom: 20 },
  error: { fontSize: 13, marginTop: 8, textAlign: 'center' },
});
