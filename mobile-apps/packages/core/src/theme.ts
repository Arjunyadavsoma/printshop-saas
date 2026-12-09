/**
 * Printelyx design tokens — shared foundation for both apps.
 *
 * The consumer app overrides `primary` to blue (#2563EB) and the shopkeeper
 * app overrides to steel-blue (#334E68) + violet (#5B4BC4). Everything else
 * (spacing, radius, typography scale) is identical so components look
 * consistent across both products.
 */

export interface ThemeTokens {
  primary: string;
  primaryDark: string;
  primaryLight: string;
  accent: string;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textInverse: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  // semantic helpers
  statusColors: Record<string, string>;
  radius: { sm: number; md: number; lg: number; xl: number; pill: number };
  spacing: { xs: number; sm: number; md: number; lg: number; xl: number; xxl: number };
  fontSizes: { xs: number; sm: number; md: number; lg: number; xl: number; xxl: number; title: number };
  fontWeights: { regular: string; medium: string; semibold: string; bold: string };
}

const base = {
  radius: { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  fontSizes: { xs: 11, sm: 13, md: 15, lg: 17, xl: 22, xxl: 28, title: 34 },
  fontWeights: { regular: '400', medium: '500', semibold: '600', bold: '700' },
};

const statusColors: Record<string, string> = {
  awaiting_payment: '#F59E0B', // warning amber
  paid: '#3B82F6',             // blue
  queued: '#6366F1',           // indigo
  printing: '#8B5CF6',         // violet
  printed: '#0EA5E9',          // sky
  ready: '#10B981',            // emerald
  collected: '#64748B',        // slate
  cancelled: '#EF4444',        // red
};

/** Light-mode tokens for the CONSUMER app (blue + white identity). */
export const consumerLight: ThemeTokens = {
  ...base,
  primary: '#2563EB',
  primaryDark: '#1D4ED8',
  primaryLight: '#DBEAFE',
  accent: '#0EA5E9',
  bg: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceAlt: '#F1F5F9',
  border: '#E2E8F0',
  text: '#0F172A',
  textMuted: '#64748B',
  textInverse: '#FFFFFF',
  success: '#10B981',
  warning: '#F59E0B',
  danger: '#EF4444',
  info: '#3B82F6',
  statusColors,
};

/** Light-mode tokens for the SHOPKEEPER app (steel-blue + violet identity). */
export const shopkeeperLight: ThemeTokens = {
  ...base,
  primary: '#334E68',
  primaryDark: '#243B53',
  primaryLight: '#D9E2EC',
  accent: '#5B4BC4',
  bg: '#F0F4F8',
  surface: '#FFFFFF',
  surfaceAlt: '#E8EDF3',
  border: '#CBD5E1',
  text: '#102A43',
  textMuted: '#486581',
  textInverse: '#FFFFFF',
  success: '#10B981',
  warning: '#F59E0B',
  danger: '#EF4444',
  info: '#3B82F6',
  statusColors,
};

/** Dark-mode variants — invert bg/surface/border/text, keep brand primaries. */
export const consumerDark: ThemeTokens = {
  ...consumerLight,
  bg: '#0B1120',
  surface: '#111827',
  surfaceAlt: '#1E293B',
  border: '#334155',
  text: '#F8FAFC',
  textMuted: '#94A3B8',
  textInverse: '#0F172A',
  primaryLight: '#1E3A5F',
};

export const shopkeeperDark: ThemeTokens = {
  ...shopkeeperLight,
  bg: '#0F1B2D',
  surface: '#172033',
  surfaceAlt: '#223049',
  border: '#3B4D6B',
  text: '#F0F4F8',
  textMuted: '#8B9DB8',
  textInverse: '#0F1B2D',
  primaryLight: '#243B53',
};
