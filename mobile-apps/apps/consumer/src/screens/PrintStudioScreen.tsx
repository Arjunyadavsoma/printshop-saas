import React, { useState } from 'react';
import { View, Text, ScrollView, StyleSheet, Alert, Linking, Pressable } from 'react-native';
import { useRoute, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as DocumentPicker from 'expo-document-picker';
import { useApi, api, useMutation, formatINR, type ShopProfile, type CheckoutResponse } from '@printelyx/core';
import { useTheme } from '../theme';
import { Card, Button, Loading, ErrorView, SectionHeader, SegmentedControl, TextField } from '../components';
import type { RootStackParamList } from '../navigation/RootNavigator';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type ColorMode = 'bw' | 'color' | 'mixed';

interface PickedFile {
  uri: string;
  name: string;
  size: number;
  mimeType: string;
}

export function PrintStudioScreen() {
  const { theme } = useTheme();
  const nav = useNavigation<Nav>();
  const route = useRoute<{ key: string; name: string; params: { slug: string } }>();
  const slug = route.params.slug;
  const { data: shop, loading, error, refresh } = useApi<ShopProfile>(`/shops/${slug}`);
  const { mutate, pending } = useMutation<CheckoutResponse>();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [colorMode, setColorMode] = useState<ColorMode>('bw');
  const [copies, setCopopies] = useState('1');
  const [duplex, setDuplex] = useState(false);
  const [pageRange, setPageRange] = useState('');
  const [placing, setPlacing] = useState(false);

  if (loading && !shop) return <Loading label="Loading shop…" />;
  if (error && !shop) return <ErrorView message={error} onRetry={refresh} />;

  const pricing = typeof shop?.pricingConfig === 'string' ? JSON.parse(shop.pricingConfig) : shop?.pricingConfig;
  const bwPerPage = pricing?.bw_a4_per_page ?? 200;
  const colorPerPage = pricing?.color_a4_per_page ?? 500;
  const minOrder = pricing?.min_order_value ?? 1000;

  // Estimate: assume 1 page if unknown; real page count comes from backend after upload.
  const estPages = 1;
  const rate = colorMode === 'bw' ? bwPerPage : colorMode === 'color' ? colorPerPage : Math.round((bwPerPage + colorPerPage) / 2);
  const estTotal = Math.max(rate * estPages * (Number(copies) || 1), minOrder);

  const pickFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/*', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const a = result.assets[0];
      setFile({ uri: a.uri, name: a.name, size: a.size ?? 0, mimeType: a.mimeType || 'application/pdf' });
    } catch (e) {
      Alert.alert('Pick failed', e instanceof Error ? e.message : 'Could not pick file');
    }
  };

  const placeOrder = async () => {
    if (!file) {
      Alert.alert('No file', 'Pick a PDF or document to print first.');
      return;
    }
    if (!shop) return;
    setPlacing(true);
    try {
      // 1. Create the order (unpaid) for this shop.
      const order = await api.post<{ id: string; customerToken: string }>(`/s/${slug}/orders`, {
        customerName: undefined,
        files: [{ filename: file.name, mimeType: file.mimeType, colorMode, copies: Number(copies) || 1, duplex, pageRange: pageRange || undefined }],
      }, { headers: {} });

      // 2. Mint a presigned upload URL for the file.
      const upload = await api.post<{ fileId: string; uploadUrl: string; storageKey: string }>(
        `/orders/${order.id}/files/upload-url`,
        { filename: file.name, mimeType: file.mimeType, size: file.size },
        { headers: { 'X-Order-Token': order.customerToken } },
      );

      // 3. PUT the bytes to the presigned URL.
      const fileResp = await fetch(upload.uploadUrl, {
        method: 'PUT',
        body: await (await fetch(file.uri)).blob(),
        headers: { 'Content-Type': file.mimeType },
      });
      if (!fileResp.ok) throw new Error(`Upload failed (${fileResp.status})`);

      // 4. Confirm the file is attached.
      await api.post(`/orders/${order.id}/files`, {
        fileId: upload.fileId,
        storageKey: upload.storageKey,
        originalFilename: file.name,
        mimeType: file.mimeType,
        size: file.size,
        colorMode,
        copies: Number(copies) || 1,
        duplex,
        pageRange: pageRange || undefined,
      }, { headers: { 'X-Order-Token': order.customerToken } });

      // 5. Checkout → payment intent (UPI deep link / QR).
      const checkout = await mutate('POST', `/orders/${order.id}/checkout`, undefined, {
        'X-Order-Token': order.customerToken,
      });

      Alert.alert(
        'Order placed!',
        `Total: ${formatINR(checkout.amountPaise)}. Pay via UPI to confirm.`,
        [
          { text: 'Pay now', onPress: () => (checkout.upiUri ? Linking.openURL(checkout.upiUri) : Linking.openURL(checkout.checkoutUrl ?? 'https://printelyx.cc.cd')) },
          { text: 'Track order', onPress: () => nav.replace('TrackOrder', { orderId: order.id, token: order.customerToken }) },
        ],
      );
    } catch (e) {
      Alert.alert('Order failed', e instanceof Error ? e.message : 'Could not place order');
    } finally {
      setPlacing(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <SectionHeader title="Upload document" />
      <Card style={{ marginBottom: 16 }}>
        {file ? (
          <View>
            <Text style={{ fontSize: 15, fontWeight: '600', color: theme.text }} numberOfLines={1}>{file.name}</Text>
            <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 4 }}>{(file.size / 1024).toFixed(0)} KB</Text>
            <Button label="Change file" variant="ghost" onPress={pickFile} style={{ marginTop: 8, alignSelf: 'flex-start' }} />
          </View>
        ) : (
          <Button label="Pick a PDF or document" variant="outline" onPress={pickFile} />
        )}
      </Card>

      <SectionHeader title="Print preferences" />
      <Card style={{ marginBottom: 16 }}>
        <Text style={{ fontSize: 13, color: theme.textMuted, marginBottom: 8 }}>Color mode</Text>
        <SegmentedControl<ColorMode>
          options={[{ label: 'B/W', value: 'bw' }, { label: 'Color', value: 'color' }, { label: 'Mixed', value: 'mixed' }]}
          value={colorMode}
          onChange={setColorMode}
        />
        <View style={{ height: 16 }} />
        <TextField label="Copies" value={copies} onChangeText={setCopopies} keyboardType="numeric" />
        <TextField label="Page range (optional)" value={pageRange} onChangeText={setPageRange} placeholder="e.g. 1-5, 8, 11-13" />
        <PressableRowInner label="Double-sided (duplex)" value={duplex} onToggle={() => setDuplex((v) => !v)} theme={theme} />
      </Card>

      <SectionHeader title="Price estimate" />
      <Card style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
          <Text style={{ color: theme.textMuted, fontSize: 14 }}>Rate per page</Text>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{formatINR(rate)}</Text>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
          <Text style={{ color: theme.textMuted, fontSize: 14 }}>Copies</Text>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{copies}</Text>
        </View>
        <View style={{ height: 1, backgroundColor: theme.border, marginVertical: 8 }} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }}>Estimated total</Text>
          <Text style={{ color: theme.primary, fontSize: 20, fontWeight: '800' }}>{formatINR(estTotal)}</Text>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 4 }}>
          Final price is calculated after the backend counts pages. Min order {formatINR(minOrder)}.
        </Text>
      </Card>

      <Button label="Place order & pay" onPress={placeOrder} loading={placing || pending} />
    </ScrollView>
  );
}

function PressableRowInner({ label, value, onToggle, theme }: { label: string; value: boolean; onToggle: () => void; theme: ReturnType<typeof useTheme>['theme'] }) {
  return (
    <Pressable onPress={onToggle} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12 }}>
      <Text style={{ color: theme.text, fontSize: 15 }}>{label}</Text>
      <View style={{ width: 50, height: 30, borderRadius: 15, backgroundColor: value ? theme.primary : theme.surfaceAlt, justifyContent: 'center', paddingHorizontal: 2 }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: '#fff', alignSelf: value ? 'flex-end' : 'flex-start' }} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({});
