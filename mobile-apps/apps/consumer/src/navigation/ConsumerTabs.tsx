import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, StyleSheet } from 'react-native';
import { HomeScreen } from '../screens/HomeScreen';
import { DiscoverScreen } from '../screens/DiscoverScreen';
import { OrdersScreen } from '../screens/OrdersScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { useTheme } from '../theme';

export type ConsumerTabsParamList = {
  Home: undefined;
  Discover: undefined;
  Orders: undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<ConsumerTabsParamList>();
const glyphs: Record<string, string> = { Home: '⌂', Discover: '◉', Orders: '☷', Profile: '☻' };

export function ConsumerTabs() {
  const { theme } = useTheme();
  return (
    <Tab.Navigator screenOptions={({ route }) => ({
      headerShown: false,
      tabBarActiveTintColor: theme.primary,
      tabBarInactiveTintColor: theme.textMuted,
      tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth, height: 60, paddingBottom: 6 },
      tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      tabBarIcon: ({ focused, color }) => (
        <Text style={{ fontSize: 22, color, opacity: focused ? 1 : 0.7 }}>{glyphs[route.name] ?? '•'}</Text>
      ),
    })}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="Discover" component={DiscoverScreen} options={{ title: 'Discover' }} />
      <Tab.Screen name="Orders" component={OrdersScreen} options={{ title: 'Orders' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
    </Tab.Navigator>
  );
}
