import type { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Printelyx',
  slug: 'printelyx-consumer',
  version: '1.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'printelyx',
  userInterfaceStyle: 'automatic',
  newArchEnabled: true,
  android: {
    // Play Store package (was cc.printelyx.consumer pre-v1.1.0).
    package: 'in.printelyx.app',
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
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'CAMERA',
      'READ_EXTERNAL_STORAGE',
      'VIBRATE',
      'POST_NOTIFICATIONS',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'printelyx' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  extra: {
    eas: { projectId: 'printelyx-consumer' },
    apiBaseUrl: 'https://printelyx.cc.cd',
  },
  plugins: ['expo-secure-store', 'expo-document-picker', 'expo-camera', 'expo-notifications'],
});
