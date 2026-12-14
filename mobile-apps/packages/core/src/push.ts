/**
 * Push notification registration — shared by both apps (Phase 4).
 *
 * One call per session, from the app root once a session exists:
 *
 *   1. Installs the FOREGROUND notification handler so pushes display while
 *      the app is open (expo-notifications silently drops them otherwise).
 *   2. Creates the app's Android notification channels (importance per
 *      channel: order updates are HIGH, informational channels DEFAULT).
 *   3. Requests POST_NOTIFICATIONS (Android 13+ runtime permission) via
 *      expo-notifications — never at app launch, only at registration time.
 *   4. Fetches the FCM device push token (getDevicePushTokenAsync). This
 *      FAILS until a real google-services.json replaces the dummy checked
 *      into both apps — so every step after it is defensive and the failure
 *      is reported as { enabled:false, reason } instead of throwing.
 *   5. Registers the token with the backend (POST /devices/push-token) so
 *      order/payment events can target this install.
 *
 * Nothing here throws: registration runs during app boot and must never
 * take the app down. The caller logs/ignores the result.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { api } from './api-client';

/** Which app is registering — picks the channel set + payload label. */
export type PushApp = 'consumer' | 'shopkeeper';

export interface PushRegisterOptions {
  app: PushApp;
  /** Human-readable version string sent to the backend for diagnostics. */
  appVersion: string;
}

export interface PushRegistrationResult {
  enabled: boolean;
  /** Why registration did not complete (permission, no Firebase, backend). */
  reason?: string;
  /** The FCM token when registration succeeded end-to-end. */
  token?: string;
}

/** Android channel spec — importance maps 1:1 to Notifications.AndroidImportance. */
interface ChannelSpec {
  id: string;
  name: string;
  importance: 'high' | 'default';
}

// Customer app: a single HIGH channel — order status changes are the only
// pushes the consumer receives and they should heads-up.
// Owner app: new orders / state changes are HIGH; payments and companion
// device status are informational (DEFAULT) so they never buzz at 2am.
const CHANNEL_SPECS: Record<PushApp, ChannelSpec[]> = {
  consumer: [{ id: 'orders', name: 'Order updates', importance: 'high' }],
  shopkeeper: [
    { id: 'orders', name: 'Order updates', importance: 'high' },
    { id: 'payments', name: 'Payments', importance: 'default' },
    { id: 'devices', name: 'Devices', importance: 'default' },
  ],
};

/** Foreground behaviour: show pushes as banners while the app is open. */
export function setForegroundNotificationHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

async function ensureChannels(app: PushApp): Promise<void> {
  if (Platform.OS !== 'android') return; // channels are an Android concept
  for (const spec of CHANNEL_SPECS[app]) {
    // Idempotent: re-creating a channel only updates name/importance if the
    // user has not manually overridden its settings in the OS.
    await Notifications.setNotificationChannelAsync(spec.id, {
      name: spec.name,
      importance:
        spec.importance === 'high'
          ? Notifications.AndroidImportance.HIGH
          : Notifications.AndroidImportance.DEFAULT,
    });
  }
}

export async function registerForPushNotifications(
  opts: PushRegisterOptions,
): Promise<PushRegistrationResult> {
  // 1. Foreground display — install even if permission is later denied so a
  // push that arrives post-opt-in shows without a re-registration.
  setForegroundNotificationHandler();

  try {
    // 2. Channels (Android; no permission needed to define them).
    await ensureChannels(opts.app);

    // 3. POST_NOTIFICATIONS runtime permission (Android 13+); a no-op prompt
    // on older Android versions.
    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;
    if (!granted) {
      const requested = await Notifications.requestPermissionsAsync();
      granted = requested.granted;
    }
    if (!granted) {
      return { enabled: false, reason: 'notifications-permission-denied' };
    }

    // 4. FCM device token. With the dummy google-services.json this call
    // throws (no real Firebase project behind it) — the catch maps it to a
    // reason instead of killing the app. When a real google-services.json
    // drops in, this starts returning the token with no code change.
    const deviceToken = await Notifications.getDevicePushTokenAsync();
    const token = typeof deviceToken.data === 'string' ? deviceToken.data : String(deviceToken.data);
    if (!token) {
      return { enabled: false, reason: 'empty-push-token' };
    }

    // 5. Register the token with the backend so order/payment events can
    // target this install. Route not yet live on the backend → non-2xx →
    // ApiError → reported as a reason (token registration is retried on the
    // next app session).
    await api.post('/devices/push-token', {
      token,
      platform: 'android',
      app: opts.app,
      appVersion: opts.appVersion,
    });

    return { enabled: true, token };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown push registration error';
    return { enabled: false, reason: message };
  }
}
