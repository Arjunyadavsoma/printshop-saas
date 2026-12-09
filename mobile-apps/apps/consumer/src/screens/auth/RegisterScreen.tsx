import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Linking, Alert } from 'react-native';
import { useAuth, API_BASE_URL } from '@printelyx/core';
import { useTheme } from '../../theme';
import { Button, TextField } from '../../components';

export function RegisterScreen() {
  const { theme } = useTheme();
  const { register, error } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const onRegister = async () => {
    if (!name.trim() || !email.trim() || !password) {
      Alert.alert('Missing details', 'Name, email and password are required.');
      return;
    }
    if (password.length < 8) {
      Alert.alert('Weak password', 'Password must be at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await register({ name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim() || undefined, password });
    } catch {
      // shown via useAuth().error
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={[styles.container, { backgroundColor: theme.bg }]} keyboardShouldPersistTaps="handled">
      <Text style={[styles.heading, { color: theme.text }]}>Create your account</Text>
      <Text style={[styles.sub, { color: theme.textMuted }]}>Print from your phone, pick up at any shop.</Text>

      <TextField label="Full name" value={name} onChangeText={setName} placeholder="Your name" autoCapitalize="words" />
      <TextField label="Email" value={email} onChangeText={setEmail} placeholder="you@email.com" keyboardType="email-address" />
      <TextField label="Phone (optional)" value={phone} onChangeText={setPhone} placeholder="9876543210" keyboardType="phone-pad" />
      <TextField label="Password" value={password} onChangeText={setPassword} placeholder="min 8 characters" secureTextEntry />

      {error ? <Text style={{ color: theme.danger, fontSize: 13, textAlign: 'center' }}>{error}</Text> : null}

      <Button label="Create account" onPress={onRegister} loading={submitting} style={{ marginTop: 8 }} />

      <View style={{ height: 1, backgroundColor: theme.border, marginVertical: 20 }} />
      <Button label="Sign up with Google" variant="outline" onPress={() => Linking.openURL(`${API_BASE_URL}/auth/signup`)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 24 },
  heading: { fontSize: 24, fontWeight: '700', marginBottom: 4 },
  sub: { fontSize: 14, marginBottom: 20 },
});
