# Printelyx Mobile — Consumer + Shopkeeper Android Apps

Two production-ready React Native (Expo + TypeScript) Android applications that connect to the **existing Printelyx backend** at `https://printelyx.cc.cd`.

| App | Package | Bundle ID | Identity | Audience |
|-----|---------|-----------|----------|----------|
| **Printelyx** (Consumer) | `@printelyx/consumer` | `cc.printelyx.consumer` | Blue + white | Customers who need printing |
| **Printelyx Business** (Shopkeeper) | `@printelyx/shopkeeper` | `cc.printelyx.shopkeeper` | Steel-blue (#334E68) + violet (#5B4BC4) | Printing shop owners |

Both apps share one backend, one database schema, and one set of API contracts — they differ only in which routes they call and which identity table they authenticate against.

---

## Architecture

```
mobile-apps/
├── package.json                  # yarn workspaces root
├── packages/
│   └── core/                     # @printelyx/core — shared foundation
│       └── src/
│           ├── config.ts         # API base URL, app metadata
│           ├── types.ts          # API types (mirrors backend Prisma + routes)
│           ├── api-client.ts     # fetch wrapper: envelope, auth refresh, errors
│           ├── auth.tsx          # AuthProvider + secure token storage + refresh
│           ├── theme.ts          # design tokens (light/dark for both apps)
│           ├── currency.ts       # INR formatting, relative time
│           └── hooks.ts          # useApi, usePaginated, useMutation, polling
├── apps/
│   ├── shopkeeper/               # Printelyx Business
│   │   ├── app.config.ts         # Expo config (Android permissions, scheme)
│   │   ├── eas.json              # EAS build profiles (apk / aab)
│   │   ├── metro.config.js       # monorepo workspace resolution
│   │   └── src/
│   │       ├── theme/            # shopkeeper theme provider
│   │       ├── components/       # Button, Card, StatCard, StatusBadge…
│   │       ├── navigation/       # RootNavigator + AuthStack + ShopkeeperTabs
│   │       └── screens/          # 14 screens (auth, dashboard, orders, queue…)
│   └── consumer/                 # Printelyx
│       └── src/                  # same structure, consumer routes
└── .github/workflows/            # CI typecheck + EAS builds (in repo root)
```

### Shared core (`@printelyx/core`)

Every API type mirrors the backend's actual route responses (read from `src/app/api/v1/**`). The API client:

- Unwraps the `{ success, data } | { success:false, error:{code,message} }` envelope
- Injects `Authorization: Bearer <accessToken>`
- On 401, performs single-flight refresh-token rotation (`/auth/refresh`) and replays the call once
- Treats network failures as retryable `OFFLINE` errors
- Stores tokens in `expo-secure-store` (Android Keystore) — never AsyncStorage

### Authentication

The backend has **two separate identity tables**:

| App | Login route | Register route | JWT role |
|-----|-------------|----------------|----------|
| Consumer | `POST /api/v1/auth/customer/login` | `POST /api/v1/auth/customer/register` | `customer` |
| Shopkeeper | `POST /api/v1/auth/login` | `POST /api/v1/auth/register` | `owner` |

Google sign-in for both apps opens the backend's hosted Clerk sign-in page (`/auth/login` or `/shop/login`), which exchanges the Clerk session for a JWT via `/api/v1/auth/clerk-session` or `/api/v1/auth/clerk-session/customer`. No Clerk publishable key or secret is embedded in the apps.

### Real-time order sync

Both apps poll key endpoints on intervals (dashboard 30s, orders 15s, queue 8s, order tracking 5s). The backend also emits Socket.IO events (`order:new`, `job.dispatch`, `task.claimed`…) for push delivery — the polling layer is the resilient fallback when push permissions aren't granted.

---

## Shopkeeper app screens (14)

- **Auth**: Login, Register (combined shop + owner onboarding)
- **Dashboard**: revenue, order counts, status breakdown, 7-day trend, peak hours, quick actions
- **Orders**: paginated list with status filters, real-time refresh
- **Order detail**: files, secure download, start/complete/cancel actions, payment status, notes
- **Queue**: live print task list with priority, agent assignment, hold status
- **Devices**: companion PCs with online status + local storage telemetry
- **Device detail**: storage usage bar, diagnostics, revoke
- **Analytics**: full revenue trend, status mix, peak-hour histogram, popular settings
- **Reports**: daily reconciliation (verified vs pending vs cancelled)
- **Shop profile**: edit identity, contact, location, payment, operations
- **Settings**: dark mode, account, support, sign out
- **Subscription**: plan, features, billing, cancel

## Consumer app screens (10)

- **Auth**: Login, Register (with Google)
- **Home**: greeting, recent orders, nearby shops
- **Discover**: location-aware shop search with radius/open-now filters
- **Shop detail**: pricing, payment options, start order
- **Print Studio**: pick PDF, B/W/color/mixed, copies, page range, duplex, live price estimate, place order + UPI checkout
- **Track order**: real-time status timeline, file status, delivery attempts, pay-now
- **Orders**: history across all shops
- **Profile**: account, Google link status, dark mode, support
- **Profile edit**: update name/phone

---

## Development

### Prerequisites

- Node.js ≥ 20
- Yarn (`npm install -g yarn`)
- Android Studio (for local emulator) OR Expo Go (for physical device)
- Expo CLI (`npm install -g expo-cli`)
- An Expo account (free) — only needed for the optional EAS cloud builds; the GitHub Actions release builds need nothing

### Install & run (shopkeeper)

```bash
cd mobile-apps
yarn install

# Start the shopkeeper dev server (Metro bundler)
yarn shopkeeper

# Press 'a' to open Android emulator, or scan the QR with Expo Go
```

### Install & run (consumer)

```bash
cd mobile-apps
yarn install
yarn consumer
```

### Typecheck

```bash
cd mobile-apps
yarn typecheck   # checks core + both apps
```

The apps connect to the **production** backend at `https://printelyx.cc.cd` by default (set in `packages/core/src/config.ts`). To point at a local backend, change `API_BASE_URL` to `http://10.0.2.2:3000` (Android emulator's host loopback).

---

## Building APK / AAB with Expo EAS

### 1. Log in to Expo

```bash
npm install -g eas-cli
eas login
```

### 2. Configure the project (first time only)

```bash
cd mobile-apps/apps/shopkeeper
eas build:configure    # creates/updates eas.json (already provided)

cd ../consumer
eas build:configure
```

### 3. Build a debug APK (internal testing)

```bash
cd mobile-apps/apps/shopkeeper
eas build --platform android --profile development

cd mobile-apps/apps/consumer
eas build --platform android --profile development
```

EAS returns a download URL for the `.apk`. Sideload it onto any Android device (Settings → install unknown apps).

### 4. Build a production AAB (Play Store)

```bash
cd mobile-apps/apps/shopkeeper
eas build --platform android --profile production

cd mobile-apps/apps/consumer
eas build --platform android --profile production
```

This produces an `.aab` (Android App Bundle) for Google Play submission.

### 5. Build a preview APK (shareable, signed)

```bash
eas build --platform android --profile preview
```

### GitHub Actions — CI + GitHub Releases

Three workflows are provided in `.github/workflows/`:

| Workflow | Trigger | Action |
|----------|---------|--------|
| `mobile-ci.yml` | push/PR to `main` touching `mobile-apps/**` | Typecheck core + both apps |
| `shopkeeper-build.yml` | tag `shopkeeper-v*` or manual | Build APK on the runner + publish a GitHub Release with the APK |
| `consumer-build.yml` | tag `consumer-v*` or manual | Build APK on the runner + publish a GitHub Release with the APK |

The build workflows are fully self-contained (`expo prebuild` + Gradle on the
Actions runner) — **no `EXPO_TOKEN` secret is needed**. The manual
`workflow_dispatch` run uploads the APK as a workflow artifact instead of a
release.

### Releasing on GitHub

```bash
# from the repo root, after the app changes are on main
git tag consumer-v1.0.0 && git push origin consumer-v1.0.0    # consumer release
git tag shopkeeper-v1.0.0 && git push origin shopkeeper-v1.0.0 # shopkeeper release
```

Each tag triggers its workflow, which builds the release APK and attaches it
(plus a `.sha256` checksum) to the GitHub Release for that tag — the same
model as the companion releases (`companion-v*`).

### App icons

`apps/*/assets/{icon,adaptive-icon,adaptive-icon-bg}.png` are generated —
never edit them by hand. After changing brand colours or the glyph:

```bash
node scripts/generate-mobile-icons.mjs   # repo root; regenerates all 6 PNGs
```

---

## Installing the APK on a device

1. Download the `.apk` from the GitHub Release (latest `consumer-v*` / `shopkeeper-v*` tag), the EAS build URL, or the GitHub Actions artifact.
2. On the Android device: **Settings → Apps → Special access → Install unknown apps** → enable your browser/file manager.
3. Open the `.apk` file → **Install**.
4. Open **Printelyx** (consumer) or **Printelyx Business** (shopkeeper).
5. Sign in with your existing Printelyx account (or create one).

> The shopkeeper app uses the SAME credentials as the web dashboard at `printelyx.cc.cd/shop`. The consumer app uses the customer sign-up at `printelyx.cc.cd/auth/signup`.

---

## Android permissions

### Shopkeeper app
- `INTERNET`, `ACCESS_NETWORK_STATE` — API + realtime
- `VIBRATE`, `POST_NOTIFICATIONS` — new-order alerts
- `RECEIVE_BOOT_COMPLETED`, `SCHEDULE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT` — background order polling

### Consumer app
- `INTERNET`, `ACCESS_NETWORK_STATE` — API
- `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` — nearby shop discovery
- `CAMERA`, `READ_EXTERNAL_STORAGE` — document scanning / picking
- `VIBRATE`, `POST_NOTIFICATIONS` — order status updates

All permissions are declared in `app.config.ts` and requested at runtime.

---

## Splitting into separate GitHub repositories

The monorepo is the development surface. To publish each app as its own repo:

1. **Shopkeeper**: copy `mobile-apps/apps/shopkeeper/` + `mobile-apps/packages/core/` into a new repo. Update `babel.config.js` and `metro.config.js` paths (core moves from `../../packages/core` to `../core` or `src/core`).
2. **Consumer**: same, with `mobile-apps/apps/consumer/`.

The `@printelyx/core` package is self-contained (no app-specific code), so it copies cleanly.

---

## Backend API contracts used

All routes are under `/api/v1` (or `/api` for public discovery). See `packages/core/src/types.ts` for the full type registry.

**Shopkeeper**: `/shops/me`, `/shops/me/orders`, `/shops/me/orders/:id/{start,complete,cancel}`, `/shops/me/analytics`, `/shops/me/reports/daily`, `/shops/me/devices`, `/shop/queue`, `/shops/me/subscription`, `/shops/me/orders/:id/files/:fileId/download`

**Consumer**: `/auth/customer/{login,register}`, `/customer/me`, `/customer/orders`, `/shops/nearby`, `/shops/:slug`, `/s/:slug/orders`, `/orders/:id/files/upload-url`, `/orders/:id/checkout`, `/orders/:id/status`

No backend functionality is duplicated or modified — both apps are pure API clients.
