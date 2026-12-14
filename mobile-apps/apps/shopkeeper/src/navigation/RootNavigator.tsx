import React, { useEffect, useRef } from 'react';
import { Linking, View } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { OfflineBanner, registerForPushNotifications, useAuth } from '@printelyx/core';
import { useColorSchemeFallback } from '../hooks';
import { useTheme } from '../theme';
import { AuthStack } from './AuthStack';
import { ShopkeeperTabs } from './ShopkeeperTabs';
import { OrderDetailScreen } from '../screens/OrderDetailScreen';
import { AnalyticsScreen } from '../screens/AnalyticsScreen';
import { ReportsScreen } from '../screens/ReportsScreen';
import { ShopProfileScreen } from '../screens/ShopProfileScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { SubscriptionScreen } from '../screens/SubscriptionScreen';
import { DeviceDetailScreen } from '../screens/DeviceDetailScreen';
import { openPrintelyxBizLink, type LinkNavigator } from './links';

export type RootStackParamList = {
  Auth: undefined;
  Main: undefined;
  OrderDetail: { orderId: string };
  Analytics: undefined;
  Reports: undefined;
  ShopProfile: undefined;
  Settings: undefined;
  Subscription: undefined;
  DeviceDetail: { deviceId: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const navRef = createNavigationContainerRef<RootStackParamList>();

// Adapter over the module-level container ref: links.ts consumes the
// app-wide loosened navigate surface (the same loosening DashboardScreen's
// Nav type uses for cross-stack pushes). The cast re-types the container to
// the loose surface (string screen, optional object params) — being
// module-level it never goes stale.
const linkNav: LinkNavigator = {
  navigate: (screen: string, params?: object) => {
    const nav = navRef.current as
      | { navigate: (screen: string, params?: object) => void }
      | null;
    if (nav) nav.navigate(screen, params);
  },
};

// Keep in lockstep with app.config.ts version — the push registration sends
// it to the backend for diagnostics (which app versions have tokens).
const APP_VERSION = '1.1.0';

export function RootNavigator() {
  const { theme, mode } = useTheme();
  const { session, loading } = useAuth();
  const scheme = useColorSchemeFallback();

  const navTheme =
    (mode === 'dark' || scheme === 'dark') ? DarkTheme : DefaultTheme;
  navTheme.colors.background = theme.bg;

  // ── Push registration — once per session (Phase 4) ──
  const registeredFor = useRef<string | null>(null);
  useEffect(() => {
    if (!session) return;
    // The session object rotates on every token refresh (~15 min); the ref
    // keeps registration to ONE call per signed-in owner.
    if (registeredFor.current === session.user.id) return;
    registeredFor.current = session.user.id;
    void registerForPushNotifications({ app: 'shopkeeper', appVersion: APP_VERSION });
  }, [session]);

  // ── Deep links (printelyxbiz://order/<id>) ──
  const initialUrlHandled = useRef(false);
  useEffect(() => {
    // OrderDetail lives on the post-login stack — links that arrive
    // signed-out are ignored (the login screen is the honest destination).
    if (!session) return;
    if (!initialUrlHandled.current) {
      initialUrlHandled.current = true;
      void Linking.getInitialURL().then((url) => {
        if (url) openPrintelyxBizLink(url, linkNav);
      });
    }
    const sub = Linking.addEventListener('url', (e) => {
      openPrintelyxBizLink(e.url, linkNav);
    });
    return () => sub.remove();
  }, [session]);

  // ── Notification taps (Phase 4) ──
  useEffect(() => {
    if (!session) return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      // Push payloads carry a deep link in data.deepLink — the same grammar
      // as printelyxbiz:// deep links — so a "New order" tap lands on
      // OrderDetail.
      const data = response.notification.request.content.data as
        | { deepLink?: unknown }
        | undefined;
      if (typeof data?.deepLink === 'string') {
        openPrintelyxBizLink(data.deepLink, linkNav);
      }
    });
    return () => sub.remove();
  }, [session]);

  if (loading) {
    return null; // boot splash — AuthProvider hydrates from secure-store
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <OfflineBanner />
      <NavigationContainer theme={navTheme} ref={navRef}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          {session ? (
            <>
              <Stack.Screen name="Main" component={ShopkeeperTabs} />
              <Stack.Screen name="OrderDetail" component={OrderDetailScreen} options={{ headerShown: true, title: 'Order' }} />
              <Stack.Screen name="Analytics" component={AnalyticsScreen} options={{ headerShown: true, title: 'Analytics' }} />
              <Stack.Screen name="Reports" component={ReportsScreen} options={{ headerShown: true, title: 'Daily Report' }} />
              <Stack.Screen name="ShopProfile" component={ShopProfileScreen} options={{ headerShown: true, title: 'Shop Profile' }} />
              <Stack.Screen name="Settings" component={SettingsScreen} options={{ headerShown: true, title: 'Settings' }} />
              <Stack.Screen name="Subscription" component={SubscriptionScreen} options={{ headerShown: true, title: 'Subscription' }} />
              <Stack.Screen name="DeviceDetail" component={DeviceDetailScreen} options={{ headerShown: true, title: 'Device' }} />
            </>
          ) : (
            <Stack.Screen name="Auth" component={AuthStack} />
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  );
}
