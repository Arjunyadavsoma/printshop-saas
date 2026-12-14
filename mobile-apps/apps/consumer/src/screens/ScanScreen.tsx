import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Linking,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { ApiError } from '@printelyx/core';
import { useTheme } from '../theme';
import { Button, Loading } from '../components';
import { parsePrintelyxLink, resolveOrderFromToken } from '../navigation/links';
import type { RootStackParamList } from '../navigation/RootNavigator';

/**
 * Scan (centre tab) — the camera IS the product's front door. Shop posters
 * and receipts carry Printelyx QRs; this screen turns them into ShopDetail
 * / TrackOrder navigation and offers manual entry when the camera is
 * unavailable (permission denied, broken hardware, no QR on paper).
 *
 * Permission timing: the ask happens on FIRST USE of this tab (mount), never
 * at app launch — the permission dialog must cost the user a deliberate tap
 * on the Scan button, not a cold-open prompt.
 */

// Loosened navigate convention (same as HomeScreen) — the tab pushes root
// stack screens by name.
type Nav = NativeStackNavigationProp<RootStackParamList> & {
  navigate: (screen: string, params?: object) => void;
};

export function ScanScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [manual, setManual] = useState('');
  // Scanning pauses after ANY result (good or bad) so one physical QR cannot
  // machine-gun navigation. Every paused state has an explicit way out —
  // errors are NEVER silent, per the scan spec.
  const [scanned, setScanned] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const granted = permission?.granted ?? false;
  // Null while the hook's own getPermissionsAsync resolves on mount — that
  // brief window is NOT a denial and must not flash the denied UI.
  const permissionKnown = permission !== null;

  // First use only: ask when the OS still shows the prompt (UNDETERMINED).
  useEffect(() => {
    if (permission?.status === 'undetermined') void requestPermission();
  }, [permission?.status, requestPermission]);

  const reset = useCallback(() => {
    setScanned(false);
    setScanError(null);
  }, []);

  /** Route a payload (QR data or manual entry). Unknown input is an error,
   *  never a silent no-op. */
  const routePayload = useCallback(
    async (payload: string) => {
      const parsed = parsePrintelyxLink(payload);
      if (!parsed) {
        setScanError('Not a Printelyx code');
        setScanned(true);
        return;
      }
      if (parsed.type === 'shop') {
        setScanned(true);
        nav.navigate('ShopDetail', { slug: parsed.slug });
        return;
      }
      // Order token — TrackOrderScreen polls /orders/:id/status with the
      // X-Order-Token credential, so resolve the token to an order id first
      // (the token itself is the credential; no login needed).
      setScanned(true);
      try {
        const { orderId } = await resolveOrderFromToken(parsed.token);
        nav.navigate('TrackOrder', { orderId, token: parsed.token });
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Could not open that code';
        setScanError(msg);
      }
    },
    [nav],
  );

  const handleBarcode = useCallback(
    (result: { data: string }) => {
      if (scanned) return; // paused — ignore stray decodes
      void routePayload(result.data);
    },
    [scanned, routePayload],
  );

  const openManual = useCallback(() => {
    const value = manual.trim();
    if (!value) return;
    void routePayload(value);
  }, [manual, routePayload]);

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {/* Camera — fills the screen; the overlay layers on top. */}
      {granted ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          onBarcodeScanned={scanned ? undefined : handleBarcode}
          barcodeScannerSettings={scanned ? undefined : { barcodeTypes: ['qr'] }}
        />
      ) : permissionKnown ? (
        // Permission denied: camera stays off, manual entry remains fully
        // usable — the screen never dead-ends.
        <View style={[styles.noCamera, { paddingTop: insets.top + 32 }]}>
          <Text style={styles.noCameraIcon}>📷</Text>
          <Text style={[styles.noCameraTitle, { color: theme.text }]}>
            No camera access
          </Text>
          <Text style={[styles.noCameraBody, { color: theme.textMuted }]}>
            Scan needs the camera to read Printelyx QR codes. You can still
            open a shop or order by typing its code below.
          </Text>
          {permission?.canAskAgain ? (
            <Button label="Allow camera" variant="outline" onPress={() => void requestPermission()} style={{ marginTop: 16 }} />
          ) : (
            <Button label="Open settings" variant="outline" onPress={() => void Linking.openSettings()} style={{ marginTop: 16 }} />
          )}
        </View>
      ) : (
        <Loading label="Starting scanner…" />
      )}

      {granted ? (
        <>
          {/* QR frame — a quiet 260pt square the user aims at the poster. */}
          <View style={styles.frame} pointerEvents="none">
            <Text style={styles.frameLabel}>Scan a Printelyx QR code</Text>
          </View>

          {/* Torch toggle — dim rooms are common at print shop counters. */}
          <TouchableOpacity
            accessibilityLabel="Toggle torch"
            style={[styles.torchButton, { top: insets.top + 12 }]}
            onPress={() => setTorch((v) => !v)}
          >
            <Text style={[styles.torchGlyph, { opacity: torch ? 1 : 0.55 }]}>⚡</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {/* Paused bar — error variant (red, action: Try again) or success
          variant (neutral, action: Scan again). Never silent. */}
      {scanned ? (
        <View style={[styles.pausedBar, { backgroundColor: scanError ? theme.danger : theme.surface }]}>
          <Text
            style={[
              styles.pausedText,
              { color: scanError ? '#fff' : theme.text },
            ]}
            numberOfLines={1}
          >
            {scanError ?? 'Code opened — scan another when ready'}
          </Text>
          <TouchableOpacity onPress={reset} style={styles.pausedAction}>
            <Text
              style={[
                styles.pausedActionText,
                { color: scanError ? '#fff' : theme.primary },
              ]}
            >
              {scanError ? 'Try again' : 'Scan again'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Manual entry — the fallback that always works. */}
      <View style={[styles.manualPanel, { paddingBottom: insets.bottom + 12, backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.manualLabel, { color: theme.textMuted }]}>
          No QR? Type a shop link or order code
        </Text>
        <View style={styles.manualRow}>
          <TextInput
            style={[styles.manualInput, { backgroundColor: theme.surfaceAlt, color: theme.text }]}
            value={manual}
            onChangeText={setManual}
            placeholder="printelyx.cc.cd/s/my-shop or KJDNYN"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="default"
            onSubmitEditing={openManual}
            returnKeyType="go"
          />
          <Button label="Open" onPress={openManual} style={styles.manualButton} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  frame: {
    position: 'absolute',
    alignSelf: 'center',
    top: '32%',
    width: 260,
    height: 260,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.9)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  frameLabel: {
    color: 'rgba(255,255,255,0.95)',
    fontSize: 12,
    fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: -12,
  },
  torchButton: {
    position: 'absolute',
    right: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  torchGlyph: { color: '#fff', fontSize: 18 },
  noCamera: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  noCameraIcon: { fontSize: 40, marginBottom: 12 },
  noCameraTitle: { fontSize: 17, fontWeight: '600' },
  noCameraBody: { fontSize: 13, textAlign: 'center', marginTop: 8, lineHeight: 19 },
  pausedBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 132,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    gap: 12,
  },
  pausedText: { flex: 1, fontSize: 13, fontWeight: '600' },
  pausedAction: { paddingHorizontal: 8, paddingVertical: 4 },
  pausedActionText: { fontSize: 13, fontWeight: '700' },
  manualPanel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  manualLabel: { fontSize: 11, fontWeight: '600', marginBottom: 8 },
  manualRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  manualInput: {
    flex: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  manualButton: { height: 44, paddingHorizontal: 20 },
});
