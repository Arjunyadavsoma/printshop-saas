import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, StyleSheet, View } from 'react-native';
import { HomeScreen } from '../screens/HomeScreen';
import { DiscoverScreen } from '../screens/DiscoverScreen';
import { ScanScreen } from '../screens/ScanScreen';
import { OrdersScreen } from '../screens/OrdersScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { useTheme } from '../theme';

export type ConsumerTabsParamList = {
  Home: undefined;
  Discover: undefined;
  Scan: undefined;
  Orders: undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<ConsumerTabsParamList>();
const glyphs: Record<string, string> = { Home: '⌂', Discover: '◉', Scan: '▣', Orders: '☷', Profile: '☻' };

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
        route.name === 'Scan' ? (
          // Centre tab: the raised scan button. The QR-shaped glyph sits in
          // a circular chip that breaks the bar's top edge (elevation gives
          // the Android floating-button affordance); the label below still
          // tints with the active/inactive colour like the other tabs.
          <View style={[styles.scanChip, { backgroundColor: theme.primary, borderColor: theme.surface }]}>
            <Text style={styles.scanGlyph}>{glyphs.Scan}</Text>
          </View>
        ) : (
          <Text style={{ fontSize: 22, color, opacity: focused ? 1 : 0.7 }}>{glyphs[route.name] ?? '•'}</Text>
        )
      ),
    })}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="Discover" component={DiscoverScreen} options={{ title: 'Discover' }} />
      <Tab.Screen name="Scan" component={ScanScreen} options={{ title: 'Scan' }} />
      <Tab.Screen name="Orders" component={OrdersScreen} options={{ title: 'Orders' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  scanChip: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    // Raise the chip out of the 60pt bar; the tab label keeps its usual
    // slot below the chip's in-bar half.
    marginTop: -20,
    elevation: 6,
  },
  scanGlyph: { color: '#fff', fontSize: 24, lineHeight: 26 },
});
