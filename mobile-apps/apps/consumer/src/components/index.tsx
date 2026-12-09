import React, { type ReactNode } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, TextInput, StyleSheet, type ViewStyle } from 'react-native';
import { useTheme } from '../theme';

type BtnVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';

export function Button({ label, onPress, variant = 'primary', loading, disabled, style, icon }: {
  label: string; onPress?: () => void; variant?: BtnVariant; loading?: boolean; disabled?: boolean; style?: ViewStyle; icon?: ReactNode;
}) {
  const { theme } = useTheme();
  const bg = variant === 'primary' ? theme.primary : variant === 'secondary' ? theme.accent : variant === 'danger' ? theme.danger : 'transparent';
  const fg = variant === 'outline' || variant === 'ghost' ? theme.primary : theme.textInverse;
  const border = variant === 'outline' ? theme.primary : 'transparent';
  return (
    <TouchableOpacity onPress={onPress} disabled={disabled || loading} activeOpacity={0.8}
      style={[styles.btn, { backgroundColor: bg, borderColor: border, borderWidth: variant === 'outline' ? 1.5 : 0 }, disabled && { opacity: 0.5 }, style]}>
      {loading ? <ActivityIndicator color={fg} size="small" /> : (
        <View style={styles.row}>
          {icon}
          <Text style={{ color: fg, fontSize: 16, fontWeight: '600' }}>{label}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: ViewStyle; onPress?: () => void }) {
  const { theme } = useTheme();
  const Tag = onPress ? TouchableOpacity : View;
  return <Tag onPress={onPress} activeOpacity={0.85} style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }, style]}>{children}</Tag>;
}

export function StatusBadge({ status }: { status: string }) {
  const { theme } = useTheme();
  const color = theme.statusColors[status] ?? theme.textMuted;
  return (
    <View style={[styles.badge, { backgroundColor: color + '22' }]}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={{ color, fontSize: 11, fontWeight: '600', textTransform: 'capitalize' }}>{status.replace(/_/g, ' ')}</Text>
    </View>
  );
}

export function Loading({ label }: { label?: string }) {
  const { theme } = useTheme();
  return <View style={styles.center}><ActivityIndicator size="large" color={theme.primary} />{label ? <Text style={{ color: theme.textMuted, marginTop: 8 }}>{label}</Text> : null}</View>;
}

export function EmptyState({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={styles.center}>
      <Text style={{ fontSize: 40, marginBottom: 16 }}>📭</Text>
      <Text style={{ fontSize: 17, fontWeight: '600', color: theme.text, textAlign: 'center' }}>{title}</Text>
      {subtitle ? <Text style={{ color: theme.textMuted, textAlign: 'center', marginTop: 4 }}>{subtitle}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorView({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { theme } = useTheme();
  return (
    <View style={styles.center}>
      <Text style={{ fontSize: 40, marginBottom: 12 }}>⚠️</Text>
      <Text style={{ color: theme.danger, fontSize: 16, fontWeight: '600', textAlign: 'center' }}>{message}</Text>
      {onRetry ? <Button label="Retry" variant="outline" onPress={onRetry} style={{ marginTop: 12 }} /> : null}
    </View>
  );
}

export function TextField({ label, value, onChangeText, placeholder, secureTextEntry, keyboardType, autoCapitalize, error, multiline }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; secureTextEntry?: boolean;
  keyboardType?: 'default' | 'email-address' | 'phone-pad' | 'numeric'; autoCapitalize?: 'none' | 'sentences' | 'words'; error?: string | null; multiline?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ marginBottom: 16 }}>
      <Text style={{ fontSize: 13, fontWeight: '500', color: theme.textMuted, marginBottom: 6 }}>{label}</Text>
      <View style={[styles.input, { backgroundColor: theme.surface, borderColor: error ? theme.danger : theme.border }]}>
        <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={theme.textMuted}
          secureTextEntry={secureTextEntry} keyboardType={keyboardType} autoCapitalize={autoCapitalize ?? 'none'}
          multiline={multiline} style={{ color: theme.text, flex: 1, paddingVertical: multiline ? 12 : 12, minHeight: multiline ? 80 : 0 }} />
      </View>
      {error ? <Text style={{ color: theme.danger, fontSize: 12, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}

export function SegmentedControl<T extends string>({ options, value, onChange }: { options: Array<{ label: string; value: T }>; value: T; onChange: (v: T) => void }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.segment, { backgroundColor: theme.surfaceAlt }]}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <TouchableOpacity key={o.value} onPress={() => onChange(o.value)}
            style={[styles.segmentItem, active && { backgroundColor: theme.primary }]}>
            <Text style={{ color: active ? theme.textInverse : theme.textMuted, fontSize: 13, fontWeight: '600' }}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, marginTop: 8 }}>
      <Text style={{ fontSize: 18, fontWeight: '700', color: theme.text }}>{title}</Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  btn: { height: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16 },
  badge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, gap: 6, alignSelf: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  input: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14 },
  segment: { flexDirection: 'row', borderRadius: 10, padding: 4, gap: 4 },
  segmentItem: { flex: 1, paddingVertical: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
});
