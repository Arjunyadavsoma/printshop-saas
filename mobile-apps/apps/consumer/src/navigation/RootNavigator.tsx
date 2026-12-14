import React, { useEffect, useRef } from 'react';
import { Linking, useColorScheme, View } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { OfflineBanner, registerForPushNotifications, useAuth } from '@printelyx/core';
import { useTheme } from '../theme';
import { AuthStack } from './AuthStack';
import { ConsumerTabs } from './ConsumerTabs';
import { ShopDetailScreen } from '../screens/ShopDetailScreen';
import { PrintStudioScreen } from '../screens/PrintStudioScreen';
import { TrackOrderScreen } from '../screens/TrackOrderScreen';
import { ProfileEditScreen } from '../screens/ProfileEditScreen';
import { openPrintelyxLink, type LinkNavigator } from './links';

export type RootStackParamList = {
  Auth: undefined;
  Main: undefined;
  ShopDetail: { slug: string };
  PrintStudio: { slug: string };
  TrackOrder: { orderId: string; token?: string };
  ProfileEdit: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const navRef = createNavigationContainerRef<RootStackParamList>();

// Adapter over the module-level container ref: links.ts consumes the
// app-wide loosened navigate surface (the same loosening HomeScreen's Nav
// type uses for cross-stack pushes). The cast re-types the container to
// that loose surface (string screen, optional object params) — being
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
  const scheme = useColorScheme();
  const { session, loading } = useAuth();

  const navTheme = (mode === 'dark' || scheme === 'dark') ? DarkTheme : DefaultTheme;
  navTheme.colors.background = theme.bg;

  // ── Push registration — once per session (Phase 4) ──
  const registeredFor = useRef<string | null>(null);
  useEffect(() => {
    if (!session) return;
    // The session object rotates on every token refresh (~15 min); the ref
    // keeps registration to ONE call per signed-in user.
    if (registeredFor.current === session.user.id) return;
    registeredFor.current = session.user.id;
    void registerForPushNotifications({ app: 'consumer', appVersion: APP_VERSION });
  }, [session]);

  // ── Deep links (Phase 2) ──
  const initialUrlHandled = useRef(false);
  useEffect(() => {
    // Shop/track targets live on the post-login stack — links that arrive
    // signed-out are ignored (the login screen is the honest destination).
    if (!session) return;
    if (!initialUrlHandled.current) {
      initialUrlHandled.current = true;
      void Linking.getInitialURL().then((url) => {
        if (url) void openPrintelyxLink(url, linkNav);
      });
    }
    const sub = Linking.addEventListener('url', (e) => {
      void openPrintelyxLink(e.url, linkNav);
    });
    return () => sub.remove();
  }, [session]);

  // ── Notification taps (Phase 4) ──
  useEffect(() => {
    if (!session) return;
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      // Push payloads carry a deep link in data.deepLink — the same grammar
      // the Scan screen parses (/s/<slug>, /o/<token>, printelyx://shop/…)
      // so an "Order ready" tap lands on TrackOrder.
      const data = response.notification.request.content.data as
        | { deepLink?: unknown }
        | undefined;
      if (typeof data?.deepLink === 'string') {
        void openPrintelyxLink(data.deepLink, linkNav);
      }
    });
    return () => sub.remove();
  }, [session]);

  if (loading) return null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <OfflineBanner />
      <NavigationContainer ref={navRef} theme={navTheme}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          {session ? (
            <>
              <Stack.Screen name="Main" component={ConsumerTabs} />
              <Stack.Screen name="ShopDetail" component={ShopDetailScreen} options={{ headerShown: true, title: 'Shop' }} />
              <Stack.Screen name="PrintStudio" component={PrintStudioScreen} options={{ headerShown: true, title: 'Print Studio' }} />
              <Stack.Screen name="TrackOrder" component={TrackOrderScreen} options={{ headerShown: true, title: 'Track Order' }} />
              <Stack.Screen name="ProfileEdit" component={ProfileEditScreen} options={{ headerShown: true, title: 'Edit Profile' }} />
            </>
          ) : (
            <Stack.Screen name="Auth" component={AuthStack} />
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  );
}
