import React from 'react';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '@printelyx/core';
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

export function RootNavigator() {
  const { theme, mode } = useTheme();
  const { session, loading } = useAuth();
  const scheme = useColorSchemeFallback();

  const navTheme =
    (mode === 'dark' || scheme === 'dark') ? DarkTheme : DefaultTheme;
  navTheme.colors.background = theme.bg;

  if (loading) {
    return null; // boot splash — AuthProvider hydrates from secure-store
  }

  return (
    <NavigationContainer theme={navTheme}>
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
  );
}
