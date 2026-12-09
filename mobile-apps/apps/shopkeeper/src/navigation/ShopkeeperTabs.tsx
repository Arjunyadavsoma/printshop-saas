import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Pressable, Text, StyleSheet } from 'react-native';
import { DashboardScreen } from '../screens/DashboardScreen';
import { OrdersScreen } from '../screens/OrdersScreen';
import { QueueScreen } from '../screens/QueueScreen';
import { DevicesScreen } from '../screens/DevicesScreen';
import { MoreScreen } from '../screens/MoreScreen';
import { useTheme } from '../theme';

export type ShopkeeperTabsParamList = {
  Dashboard: undefined;
  Orders: undefined;
  Queue: undefined;
  Devices: undefined;
  More: undefined;
};

const Tab = createBottomTabNavigator<ShopkeeperTabsParamList>();

const glyphs: Record<string, string> = {
  Dashboard: '◆',
  Orders: '☰',
  Queue: '⇅',
  Devices: '🖥',
  More: '⋯',
};

export function ShopkeeperTabs() {
  const { theme } = useTheme();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopColor: theme.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: 60,
          paddingBottom: 6,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarIcon: ({ focused, color }) => (
          <Pressable style={{ alignItems: 'center' }}>
            <Text style={{ fontSize: 20, color, opacity: focused ? 1 : 0.7 }}>
              {glyphs[route.name] ?? '•'}
            </Text>
          </Pressable>
        ),
      })}
    >
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="Orders" component={OrdersScreen} options={{ title: 'Orders' }} />
      <Tab.Screen name="Queue" component={QueueScreen} options={{ title: 'Queue' }} />
      <Tab.Screen name="Devices" component={DevicesScreen} options={{ title: 'Devices' }} />
      <Tab.Screen name="More" component={MoreScreen} options={{ title: 'More' }} />
    </Tab.Navigator>
  );
}
