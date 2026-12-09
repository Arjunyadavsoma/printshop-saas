import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Linking,
  Alert,
  Pressable,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { AuthStackParamList } from '../../navigation/AuthStack';
import { useAuth, API_BASE_URL } from '@printelyx/core';
import { useTheme } from '../../theme';
import { Button, TextField, Loading } from '../../components';

type Nav = NativeStackNavigationProp<AuthStackParamList, 'Login'>;

export function LoginScreen() {
  const { theme } = useTheme();
  const { login, error, loading } = useAuth();
  const nav = useNavigation<Nav>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const onLogin = async () => {
    if (!email.trim() || !password) {
      Alert.alert('Missing details', 'Enter your email and password.');
      return;
    }
    setSubmitting(true);
    try {
      await login({ email: email.trim().toLowerCase(), password });
    } catch {
      // error surfaced via useAuth().error
    } finally {
      setSubmitting(false);
    }
  };

  const onGoogle = () => {
    // Shopkeeper Google sign-in runs through the backend's Clerk exchange.
    Linking.openURL(`${API_BASE_URL}/shop/login`);
  };

  if (loading) return <Loading label="Restoring session…" />;

  return (
    <ScrollView
      contentContainerStyle={[styles.container, { backgroundColor: theme.bg }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.brand}>
        <View style={[styles.logo, { backgroundColor: theme.primary }]}>
          <Text style={styles.logoText}>P</Text>
        </View>
        <Text style={[styles.title, { color: theme.text }]}>Printelyx Business</Text>
        <Text style={[styles.subtitle, { color: theme.textMuted }]}>
          Sign in to manage your print shop
        </Text>
      </View>

      <View style={styles.form}>
        <TextField
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="owner@shop.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <TextField
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="••••••••"
          secureTextEntry
        />

        {error ? (
          <Text style={[styles.error, { color: theme.danger }]}>{error}</Text>
        ) : null}

        <Button label="Sign in" onPress={onLogin} loading={submitting} style={{ marginTop: 8 }} />

        <View style={styles.divider}>
          <View style={[styles.dividerLine, { backgroundColor: theme.border }]} />
          <Text style={[styles.dividerText, { color: theme.textMuted }]}>or</Text>
          <View style={[styles.dividerLine, { backgroundColor: theme.border }]} />
        </View>

        <Button label="Continue with Google" variant="outline" onPress={onGoogle} />

        <Pressable onPress={() => nav.navigate('Register')} style={styles.linkWrap}>
          <Text style={[styles.link, { color: theme.primary }]}>
            New to Printelyx? Create your shop
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 24, justifyContent: 'center' },
  brand: { alignItems: 'center', marginBottom: 32 },
  logo: { width: 72, height: 72, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  logoText: { color: '#fff', fontSize: 36, fontWeight: '800' },
  title: { fontSize: 26, fontWeight: '700' },
  subtitle: { fontSize: 15, marginTop: 4, textAlign: 'center' },
  form: { width: '100%' },
  error: { fontSize: 13, marginTop: 8, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', marginVertical: 20 },
  dividerLine: { flex: 1, height: 1 },
  dividerText: { marginHorizontal: 12, fontSize: 13 },
  linkWrap: { alignItems: 'center', marginTop: 24 },
  link: { fontSize: 15, fontWeight: '600' },
});
