import React from 'react';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useColorScheme } from 'react-native';
import { useAuth } from '@printelyx/core';
import { useTheme } from '../theme';
import { AuthStack } from './AuthStack';
import { ConsumerTabs } from './ConsumerTabs';
import { ShopDetailScreen } from '../screens/ShopDetailScreen';
import { PrintStudioScreen } from '../screens/PrintStudioScreen';
import { TrackOrderScreen } from '../screens/TrackOrderScreen';
import { ProfileEditScreen } from '../screens/ProfileEditScreen';

export type RootStackParamList = {
  Auth: undefined;
  Main: undefined;
  ShopDetail: { slug: string };
  PrintStudio: { slug: string };
  TrackOrder: { orderId: string; token?: string };
  ProfileEdit: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export function RootNavigator() {
  const { theme, mode } = useTheme();
  const scheme = useColorScheme();
  const { session, loading } = useAuth();

  const navTheme = (mode === 'dark' || scheme === 'dark') ? DarkTheme : DefaultTheme;
  navTheme.colors.background = theme.bg;

  if (loading) return null;

  return (
    <NavigationContainer theme={navTheme}>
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
  );
}
