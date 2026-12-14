import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  StyleSheet,
  RefreshControl,
  Modal,
  Image,
  Clipboard,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useApi, api, ApiError, relativeTime, formatMB, type Device } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Loading, ErrorView, EmptyState, Button } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** Pairing ticket returned by POST /api/v1/companion/pairing/begin — the
 *  same wire shape the web Devices page mints (single-use, 5-minute TTL). */
interface PairingTicket {
  ticket: string;
  pairingUrl: string;
  expiresAt: string;
  shopId: string;
}

/** Pairing ticket lifetime — mirrored from the backend (5 minutes). */
const PAIRING_TTL_SECONDS = 5 * 60;

export function DevicesScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const { data, loading, error, refresh } = useApi<{ devices: Device[] }>(
    '/shops/me/devices',
    { intervalMs: 15000 },
  );

  // ── Pairing dialog state (mirrors the web portal's Devices page) ──
  const [pairingOpen, setPairingOpen] = useState(false);
  const [minting, setMinting] = useState(false);
  const [mintError, setMintError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<PairingTicket | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(PAIRING_TTL_SECONDS);
  const [qrPng, setQrPng] = useState<string | null>(null);
  const [copied, setCopied] = useState<'ticket' | 'url' | null>(null);

  /** Mint a fresh single-use ticket + render its QR. Each ticket lives 5
   *  minutes and can be consumed exactly once, so every (re)open mints a
   *  new one — exactly like the web dialog. */
  const mint = useCallback(async () => {
    setMinting(true);
    setMintError(null);
    setTicket(null);
    setQrPng(null);
    setCopied(null);
    setSecondsLeft(PAIRING_TTL_SECONDS);
    try {
      const t = await api.post<PairingTicket>('/companion/pairing/begin');
      setTicket(t);
      // Rebase the countdown to the server's expiry so network latency
      // never shows a stale estimate.
      const msLeft = new Date(t.expiresAt).getTime() - Date.now();
      setSecondsLeft(Math.max(0, Math.floor(msLeft / 1000)));
      // QR: the backend's stateless generator (GET /api/v1/qr?data=…) renders
      // the pairing link as a PNG data URL — no native QR library needed.
      // Best-effort: without it the code + copyable link still pair the PC.
      try {
        const qr = await api.get<{ pngDataUrl: string }>('/qr', {
          query: { data: t.pairingUrl },
        });
        setQrPng(qr.pngDataUrl);
      } catch {
        setQrPng(null);
      }
    } catch (err) {
      // A 402 here is the maxDevices quota (free tier: one PC) — the message
      // from the backend explains the upsell; anything else surfaces as-is.
      setMintError(err instanceof ApiError ? err.message : 'Could not generate a pairing code.');
    } finally {
      setMinting(false);
    }
  }, []);

  // Opening the dialog always mints fresh; closing resets for the next one.
  useEffect(() => {
    if (pairingOpen) void mint();
    else {
      setTicket(null);
      setMintError(null);
      setQrPng(null);
      setCopied(null);
      setSecondsLeft(PAIRING_TTL_SECONDS);
    }
  }, [pairingOpen, mint]);

  // Countdown — runs only while an unexpired ticket is showing.
  useEffect(() => {
    if (!pairingOpen || !ticket || secondsLeft <= 0) return;
    const id = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [pairingOpen, ticket, secondsLeft]);

  const copy = useCallback((which: 'ticket' | 'url') => {
    if (!ticket) return;
    const text = which === 'url' ? ticket.pairingUrl : ticket.ticket;
    // react-native's built-in Clipboard — the no-new-deps rule rules out the
    // community clipboard package. The selectable code Text below covers
    // long-press copy if this API ever misbehaves.
    Clipboard.setString(text);
    setCopied(which);
    setTimeout(() => setCopied(null), 2000);
  }, [ticket]);

  if (loading && !data) return <Loading label="Loading devices…" />;
  if (error && !data) return <ErrorView message={error} onRetry={refresh} />;

  const devices = data?.devices ?? [];

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const countdownLabel = `${minutes}:${seconds.toString().padStart(2, '0')}`;
  const expired = ticket !== null && secondsLeft <= 0;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: theme.text }]}>Devices</Text>
          <Text style={[styles.count, { color: theme.textMuted }]}>{devices.length}</Text>
        </View>
        <Button
          label="Pair a computer"
          onPress={() => setPairingOpen(true)}
          style={styles.pairButton}
        />
      </View>

      <FlatList
        data={devices}
        keyExtractor={(d) => d.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={theme.primary} />}
        ListEmptyComponent={
          <EmptyState
            title="No devices connected"
            subtitle="Pair a Windows PC to enable automatic printing."
          />
        }
        renderItem={({ item }) => (
          <Card onPress={() => nav.navigate('DeviceDetail', { deviceId: item.id })}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <View style={styles.top}>
                  <Text style={[styles.name, { color: theme.text }]} numberOfLines={1}>{item.name}</Text>
                  <View style={[styles.pill, { backgroundColor: item.isOnline ? theme.success + '22' : theme.textMuted + '22' }]}>
                    <Text style={{ color: item.isOnline ? theme.success : theme.textMuted, fontSize: 10, fontWeight: '700' }}>
                      {item.isOnline ? 'ONLINE' : 'OFFLINE'}
                    </Text>
                  </View>
                </View>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  {item.printerName ?? 'No printer'} · {item.os ?? '—'} · v{item.version ?? '?'}
                </Text>
                <Text style={[styles.time, { color: theme.textMuted }]}>
                  Last seen {relativeTime(item.lastSeenAt)}
                </Text>
                {item.storageUsedMb !== null ? (
                  <View style={styles.storageRow}>
                    <Text style={[styles.storageLabel, { color: theme.textMuted }]}>Storage</Text>
                    <Text style={[styles.storageVal, { color: theme.text }]}>
                      {formatMB(item.storageUsedMb)} / {formatMB(item.storageQuotaMb)}
                    </Text>
                    <Text style={[styles.storageLabel, { color: theme.textMuted }]}>
                      {item.storageFileCount ?? 0} files
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
            {!item.isEnabled ? (
              <Text style={[styles.disabled, { color: theme.danger }]}>Disabled</Text>
            ) : null}
          </Card>
        )}
      />

      {/* Pairing dialog — mint → show code + countdown + QR (Phase 6). */}
      <Modal
        visible={pairingOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setPairingOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>Pair a computer</Text>
            <Text style={[styles.modalSubtitle, { color: theme.textMuted }]}>
              Install the Printelyx Companion on the shop's Windows PC, then scan the code or
              type the ticket there. The code expires in 5 minutes and works once.
            </Text>

            {minting ? (
              <Loading label="Generating pairing code…" />
            ) : mintError ? (
              <View style={{ alignItems: 'center' }}>
                <ErrorView message={mintError} onRetry={mint} />
              </View>
            ) : ticket ? (
              <View>
                <View style={[styles.countdown, expired ? { backgroundColor: theme.danger + '22' } : { backgroundColor: theme.surfaceAlt }]}>
                  <Text style={[styles.countdownText, { color: expired ? theme.danger : theme.textMuted }]}>
                    {expired ? 'Code expired — generate a new one' : `Code expires in ${countdownLabel}`}
                  </Text>
                </View>

                {qrPng ? (
                  <View style={styles.qrWrap}>
                    {/* Data-URL PNG from the backend's /qr generator — scan it
                        with the PC's pairing window (printelyx://pair?ticket=…
                        is the scheme PrintEXE registers on Windows). */}
                    <Image source={{ uri: qrPng }} style={styles.qrImage} accessibilityLabel="Pairing QR code" />
                    <Text style={[styles.qrCaption, { color: theme.textMuted }]}>
                      Scan with the companion's pairing screen
                    </Text>
                  </View>
                ) : null}

                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Ticket code</Text>
                <View style={styles.codeRow}>
                  {/* Selectable so long-press → Android copy always works. */}
                  <Text selectable style={[styles.codeText, { color: theme.text, borderColor: theme.border }]}>
                    {ticket.ticket}
                  </Text>
                  <Button
                    label={copied === 'ticket' ? 'Copied' : 'Copy code'}
                    variant="outline"
                    onPress={() => copy('ticket')}
                    style={styles.copyButton}
                  />
                </View>

                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Pairing link</Text>
                <View style={styles.codeRow}>
                  <Text selectable numberOfLines={1} style={[styles.linkText, { color: theme.text, borderColor: theme.border }]}>
                    {ticket.pairingUrl}
                  </Text>
                  <Button
                    label={copied === 'url' ? 'Copied' : 'Copy link'}
                    variant="outline"
                    onPress={() => copy('url')}
                    style={styles.copyButton}
                  />
                </View>

                <Text style={[styles.helpText, { color: theme.textMuted }]}>
                  If the link does not open the companion, paste the ticket code into its
                  pairing screen. The PC appears in this list within a few seconds.
                </Text>

                {expired ? (
                  <Button label="Generate a new code" variant="outline" onPress={() => void mint()} style={{ marginTop: 12 }} />
                ) : null}
              </View>
            ) : null}

            <Button label="Close" variant="ghost" onPress={() => setPairingOpen(false)} style={{ marginTop: 16 }} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  title: { fontSize: 24, fontWeight: '700' },
  count: { fontSize: 14 },
  pairButton: { height: 40, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  name: { fontSize: 16, fontWeight: '600', flex: 1 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  muted: { fontSize: 13, marginTop: 2 },
  time: { fontSize: 12, marginTop: 4 },
  storageRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  storageLabel: { fontSize: 11 },
  storageVal: { fontSize: 13, fontWeight: '600' },
  disabled: { fontSize: 12, marginTop: 8, fontWeight: '600' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard: { width: '100%', maxWidth: 480, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 20 },
  modalTitle: { fontSize: 20, fontWeight: '700' },
  modalSubtitle: { fontSize: 13, marginTop: 6, lineHeight: 19 },
  countdown: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginTop: 14, alignItems: 'center' },
  countdownText: { fontSize: 12, fontWeight: '600' },
  qrWrap: { alignItems: 'center', marginTop: 14 },
  qrImage: { width: 200, height: 200, borderRadius: 8, backgroundColor: '#FFFFFF' },
  qrCaption: { fontSize: 11, marginTop: 6, textAlign: 'center' },
  fieldLabel: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 14, marginBottom: 6 },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  codeText: { flex: 1, fontFamily: 'monospace', fontSize: 12, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 10 },
  linkText: { flex: 1, fontFamily: 'monospace', fontSize: 11, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 12 },
  copyButton: { height: 40, paddingHorizontal: 12 },
  helpText: { fontSize: 11, marginTop: 12, lineHeight: 16 },
});
