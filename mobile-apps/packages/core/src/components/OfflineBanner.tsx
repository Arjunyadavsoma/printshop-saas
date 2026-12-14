/**
 * Thin amber offline banner — rendered at the ROOT of both apps when the
 * api client's reachability feed (net.ts) says the device is offline.
 *
 * Deliberately NOT themed: the palette is fixed so the banner reads the
 * same in the consumer and shopkeeper apps and in light + dark modes —
 * amber is the offline convention, and the dark ink passes contrast on
 * amber in both modes.
 */

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useOffline } from '../net';

export function OfflineBanner() {
  const { offline, lastOnlineAt } = useOffline();
  if (!offline) return null;
  const hhmm = new Date(lastOnlineAt).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return (
    <View style={styles.banner} accessibilityLiveRegion="polite">
      <Text style={styles.text}>
        You're offline — showing saved data · Last updated {hhmm}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#F59E0B', // warning amber — see ThemeTokens.warning
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  text: {
    color: '#422006', // amber-900 ink — readable on amber in light + dark
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
