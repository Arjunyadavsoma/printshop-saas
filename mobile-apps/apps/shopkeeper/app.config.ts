import type { ExpoConfig, ConfigContext } from 'expo/config';

/**
 * Printelyx Business (Shopkeeper) — Expo app config.
 *
 * Production backend: https://printelyx.cc.cd
 * Bundle ID: in.printelyx.shop (was cc.printelyx.shopkeeper pre-v1.1.0)
 * Android scheme: printelyxbiz (deep links)
 */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Printelyx Business',
  slug: 'printelyx-shopkeeper',
  version: '1.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'printelyxbiz',
  userInterfaceStyle: 'automatic',
  newArchEnabled: true,
  android: {
    package: 'in.printelyx.shop',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundImage: './assets/adaptive-icon-bg.png',
    },
    versionCode: 2,
    // Firebase config for FCM push. Dummy file today — drop the real
    // google-services.json in the app root to enable remote push (build
    // works with the dummy; runtime push degrades gracefully without Firebase).
    googleServicesFile: './google-services.json',
    permissions: [
      'INTERNET',
      'ACCESS_NETWORK_STATE',
      'VIBRATE',
      'POST_NOTIFICATIONS',
      'RECEIVE_BOOT_COMPLETED',
      'SCHEDULE_EXACT_ALARM',
      'USE_FULL_SCREEN_INTENT',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'printelyxbiz' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  extra: {
    eas: {
      projectId: 'printelyx-shopkeeper',
    },
    apiBaseUrl: 'https://printelyx.cc.cd',
  },
  plugins: ['expo-secure-store', 'expo-notifications'],
  updates: {
    url: 'https://u.expo.dev/printelyx-shopkeeper',
  },
  runtimeVersion: {
    policy: 'appVersion',
  },
});
