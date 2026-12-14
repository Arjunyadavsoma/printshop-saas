/**
 * Printelyx shared core — central config for both mobile apps.
 *
 * Both apps talk to the SAME Printelyx backend (production:
 * printelyx.cc.cd). The backend is a Next.js API at /api/v1 with a
 * `{ success, data } | { success:false, error:{code,message} }` envelope.
 * Nothing here is app-specific — the consumer and shopkeeper apps differ
 * only in which routes they call and which identity table they auth against.
 */

import { Platform } from 'react-native';

/** Production backend. Override per-environment via app.config.ts extra. */
export const API_BASE_URL = __DEV__
  ? 'https://printelyx.cc.cd'
  : 'https://printelyx.cc.cd';

/** API version prefix every route lives under. */
export const API_PREFIX = '/api/v1';

/** Public (un-versioned) routes — shop discovery lives at /api/shops. */
export const PUBLIC_API = '/api';

export const fullApiBase = (): string => `${API_BASE_URL}${API_PREFIX}`;
export const publicApiBase = (): string => `${API_BASE_URL}${PUBLIC_API}`;

/** Socket.IO relay (real-time order/job events). Same host, /socket.io. */
export const SOCKET_URL = API_BASE_URL;

/** JWT issuer/audience the backend requires (printshop-saas). informational only. */
export const JWT_AUDIENCE = 'printshop-saas';

/** App identity — used by analytics, deep links, support tickets. */
export const APP_META = {
  consumer: {
    name: 'Printelyx',
    // Android package (in.printelyx.app) — must stay in lockstep with
    // apps/consumer/app.config.ts android.package; the QR deep links and
    // intent filters registered there route to THIS app.
    bundleId: 'in.printelyx.app',
    scheme: 'printelyx',
    role: 'customer' as const,
  },
  shopkeeper: {
    name: 'Printelyx Business',
    // Android package (in.printelyx.shop) — lockstep with
    // apps/shopkeeper/app.config.ts android.package.
    bundleId: 'in.printelyx.shop',
    scheme: 'printelyxbiz',
    role: 'owner' as const,
  },
};

/** Per-platform display name for headers / support tickets. */
export const platformLabel = (): string =>
  `React Native / Expo · ${Platform.OS} ${Platform.Version}`;
