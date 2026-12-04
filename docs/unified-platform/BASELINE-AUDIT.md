# BASELINE AUDIT — Unified Shopkeeper Ecosystem (Phase 0)

**Audit date:** 2026-12-03 (UTC)
**Method:** Direct verification against the live GitHub API (branches, PRs,
check runs, file trees) and the local authenticated clone's git object
database. Every SHA, PR number and CI conclusion below was re-verified on the
audit date; nothing is carried over from prior session claims unverified.

---

## 1. Repository state (verified 2026-12-03)

### printshop-saas (`Arjunyadavsoma/printshop-saas`)

| Item | Verified value |
|---|---|
| `main` | `94e91921ab3c735af500e8cdec878ac6b6f5fee7` |
| `feat/unified-device-control` | `426df04ab4c3470e92d84a1b60d4d1c319d7c70c` (12 commits ahead of `main`; +4,255/−117 across 46 files) |
| PR #24 | **open draft**, head `426df04`, base `main@94e9192`, `mergeable_state: clean`, updated 2026-12-03T11:41:44Z — "Unified device control: command system, printer management, desired-state config, presence (Phases 0-11)" |
| PR #23 (foundation) | **merged** 2026-12-01T21:48:00Z — "Device linking: authenticated account login → explicit Device Link (Phases 0–8)" |
| CI on head `426df04` | `validate` ✓ · `audit` (site-audit) ✓ · `migrate-deploy-execution` ✓ · `Vercel Preview Comments` ✓ (all completed 2026-12-03T11:31–11:39Z) |
| Branch-local dev sandbox | `/home/z/my-project` checked out at `main` (post-#23 docs consolidation `5478979`), origin token-authenticated, clean tree |

### PrintEXE (`Arjunyadavsoma/PrintEXE`)

| Item | Verified value |
|---|---|
| `main` | `4503e1c876896f208839f504e70cf6c579d37f10` |
| `feat/unified-device-control` | `954eaa402a7530583a065ece48e608d2bf78f6e1` (11 commits; +2,195/−36 across 28 files) |
| PR #5 | **open draft**, head `954eaa4`, base `main@4503e1c`, updated 2026-12-03T11:47:34Z — "Unified device control: commands.v2 handlers, Incident C gate, Incident D guard" |
| PR #4 (foundation) | **merged** 2026-12-01T21:48:16Z — "Device linking … (Windows side, Phases 0–8)" |
| CI on head `954eaa4` | `Build, test, package PrintEXE (win-x64)` ✓ (run 47098820668, 6m20s) · `XAML static audit` ✓ · `Build MSI + install smoke` **skipped** (artifact-only, correct for a branch build) · `Create GitHub Release` **skipped** (tag-only, correct) — the Incident D guard is demonstrably working |
| Latest release (main) | `v1.0.1` portable zip per the device-control baseline; `CHANGELOG.md` head records `v1.0.2 — 2026-12-01` |

### Production

- Canonical domain `https://printelyx.cc.cd` (referenced by
  `.github/workflows/cleanup-cron.yml` on the branch — verified).
- Deployment target is Vercel (preview integration active on PR #24).
- Deploying production or touching production data/secrets is **owner-gated**
  for this program.

### Authentication used for this audit

GitHub identity `Arjunyadavsoma` (id 115440056, repository owner) — verified
via the authenticated user endpoint. No tokens appear in any file, log or
document produced by this program.

---

## 2. Delivered foundation (verified in source, reused — not rebuilt)

### Device Linking (merged: SaaS #23, PrintEXE #4)

- SaaS: `PairingTicket` model (single-use, 5-min TTL, hash-only storage),
  `POST /api/v1/companion/pairing/begin` (shopkeeper-authed, rate-limited),
  `POST /api/v1/companion/pair` (ticket-is-the-auth, atomic first-wins),
  `POST /api/v1/agents/register` (account-JWT device registration),
  `withDeviceAuth` middleware, token rotation with 10-min grace
  (`prevTokenHash`), `PrintAgent.machineId` GUID linking.
- Windows: `LoginViewModel` (email/password → `POST /api/v1/auth/login`),
  13-state `DeviceLinkPhase` machine (SignedOut … RecoveryRequired), DPAPI
  `DeviceTokenStore` (`%LocalAppData%\PrintShop\Companion\Security\device.dat`,
  bundle-format with format-aware readers), deep-link
  `printshopcompanion://pair`, `LinkingService` with non-secret machineId.

### Unified Device Control (in review: SaaS #24, PrintEXE #5)

- 23-type command registry (`src/lib/commands/command-types.ts`; 16 types
  gated behind the `commands.v2` capability), per-type zod payload validation,
  per-type TTL, idempotency keys, cancellation route, `deliveries` counter.
- Printer inventory API (`GET /shops/me/printers` — shop → device → printer
  with live presence + CUPS-style reasons), desired-state authoring
  (`PATCH /shops/me/printers/:id`, `PUT /shops/me/devices/:id/config`) and
  agent pull/ack (`GET|POST /companion/device-config[/:ack]`, monotonic
  versions), `DeviceConfigState` model.
- Presence (`connectedToControl`, 45 s grace), delivery backoff ladder
  (`PrintJob.nextClaimAt`, 30s/2m/5m/15m, 5-strikes terminal), per-device
  in-flight cap (max 5 active claims).
- Windows: `CommandExecutor` handlers for all 23 types (restart-class via
  host hooks, server-owned state acknowledged honestly), `CloudWorkGate`
  kill-switch (Incident C), CI version guard (Incident D), rev-cursor delta
  sync in `SyncEngine`, credential bundle consolidation (defect chain fixed).
- Web: `/shop/printers` page — shop → device → printer tree, remote actions,
  desired-config editor, pending-vs-applied labels, offline control disabling.

---

## 3. Implementation inventory — SaaS repo @ `426df04`

### Data layer

- Prisma + PostgreSQL; 35 models, 0 enums (string columns with documented
  values); 34 migrations (3 added by PR #24:
  `20261202120000_devicecommand_deliveries`,
  `20261202130000_printer_desired_state`,
  `20261203100000_printjob_delivery_ladder` — all additive, each mirrored by
  an idempotent `scripts/ensure-*.sql` deploy guard).
- Key models: `Shop`, `User` (single `shopId` + `role: owner|operator` —
  **no membership table**), `CustomerAccount`, `Order`, `PrintFile`,
  `PrintJob` (multi-task, queue-v2 lease fields), `PrintAgent` (capabilities,
  kind PC|MOBILE, `configState`), `PairingTicket`, `DeviceCommand`,
  `DeviceConfigState`, `Printer` (CUPS vocabulary + desired-state columns),
  `Payment`/`PaymentAttempt`/`PaymentEvent`/`WebhookInbox`, `SyncEvent`
  (rev-cursor outbox), `Notification`, `AuditLog`, `OrderEvent`, `Refund`,
  `UploadSession`/`UploadChunk`.

### API surface (`src/app/api/v1/**` — 148 route files)

- Companion/device: `companion/{pairing/begin, pair, commands, token/rotate,
  shop-snapshot, device-config, device-config/ack}`, `agents/{register,
  heartbeat, me, jobs/pending, jobs/[id]/{claim, lease/renew, pullback,
  received, release, status}, token}`.
- Shopkeeper (`withAuth` owner/operator/staff): `shops/me/{route, agents,
  analytics, deliveries, qr, sticker, upi-qr, reports/daily,
  payment-events, payment-credentials(+activate), printers, printers/[id],
  devices, devices/[deviceId]/{route, commands, commands/[commandId]/cancel,
  config, rotate-token}, jobs, jobs/[jobId]/resolve, gmail/*, orders/*}`.
- Consumer: `s/[slug]/{specs, quote, orders, files/[fileId],
  uploads/{init,chunk,complete,status}}`, `o/[token]/*`, `orders/[id]/*`.
- Auth: `auth/{login, register, refresh, logout, otp/*, forgot-password,
  reset-password, clerk-session(+customer)}`.
- Payments: `payments/{razorpay, phonepe, toropay, paytm, upi}` + dev
  simulators. Ops: `cron/*`, `admin/*`, `metrics`, `health`, `ready`.
- `sync/{pull,push,status}` carry FROZEN banners (ADR-15.5) — the rev-cursor
  outbox (`SyncEvent` + `companion/shop-snapshot?cursor=`) is the spine.

### Web application

- Shopkeeper: 21 pages under `src/app/shop/` (dashboard, orders + [id],
  print-jobs, payments, customers, services, devices, printers, printer
  (legacy redirect), reports, staff, billing, settings, walk-in, qr-poster,
  setup, register, login, forgot/reset-password).
- Consumer: `src/app/s/[shopSlug]/` full order flow (SmartPrintStudio steps:
  upload → settings → preview → payment → confirmation) + `track`, `orders`,
  `o/[token]` timeline, find-a-shop, pricing.
- Admin: `src/app/admin/` (analytics, monitoring, orders, shops).
- Navigation shell: `src/components/clear/shop-shell.tsx` — 3 sections
  (Operations/Catalog/Manage), mobile tab bar, count pills for orders/payments.

### Android (`android-app/` in this repo)

Capacitor shell (`capacitor.config.ts`) wrapping the web app; native bridges
(`src/bridges/{camera,location,notifications,settings,storage,upi}.ts`),
`UPIIntentPlugin.java`, `AppSettingsPlugin.java`, Gradle project under
`android/`, CI `build-android.yml` (signed APK + GitHub Release on main).
**Shopkeeper-specific mobile verification: none found** — see gap matrix.

### CI (`.github/workflows/`)

`ci.yml` (PostgreSQL service; typecheck/lint/vitest incl. real-PG suites;
production build), `migration-integrity.yml` (fresh-install, diff-empty,
idempotency, edited-migration, baseline gates), `site-audit.yml` (seeded
Playwright smoke), `cleanup-cron.yml` (5-min cleanup / 10-min reconcile
against production, owner-gated `CRON_SECRET` documented),
`build-android.yml`.

---

## 4. Implementation inventory — PrintEXE @ `954eaa4`

- **Solution:** `PrintShopCompanion.sln` — 9 projects (Core, Shared,
  Infrastructure, App (WPF), Worker (headless service), Backend (local mock),
  3 test projects). `net10.0-windows`, CommunityToolkit.Mvvm 8.4.0, DI via
  Microsoft.Extensions, Serilog.
- **Views/ViewModels (13 each):** Login, DeviceLink, Dashboard, Overview,
  PrintQueue, Printers, Orders + OrderDetails, SyncCenter, Diagnostics,
  Settings (local app settings), Setup, MainWindow/MainViewModel.
- **Services:** `CommandExecutor` (all 23 types; restart-class via
  `RemoteControlHooks`; server-owned state acknowledged honestly),
  `CommandPoller`, `CommandDedupStore`, `DurableCommandStore`,
  `CloudWorkGate` (kill-switch), `JobProcessor`, `SqliteJobQueue`
  (SQLCipher-at-rest, DPAPI-protected key), `SyncEngine` (rev-cursor delta +
  `SqlitePendingOpsQueue` outbox), `PrinterSyncService`,
  `WindowsPrinterService.DiscoverPrinters()` (System.Printing),
  `SpoolerChangeWatcher`, `SpoolerOutcomeTracker`, `SumatraPdfPrinter`,
  `RawGdiPrinter`, `HttpPrintShopBackend` (+ single-flight refresh,
  `DeviceSlotRecovery`, `JobOwnershipValidator`), `SocketIoRealtimeClient`
  (+ ForceReconnect), `DiagnosticsService`, `DatabaseRecovery`
  (quarantine-never-delete), `GitHubUpdateService` (SHA-256-verified),
  `DeviceTokenStore` (DPAPI bundle format), `MagicLinkPairingService`,
  `ReconnectBackoff`, `NotificationService` (tray toasts, conservative
  policy), `TrayIcon`, `ThemeService`, `AutoStartService`, `UriActivator`.
- **Installer/updater:** WiX v5 MSI (`installer/*.wxs`, perMachine,
  `printshopcompanion://` protocol, optional Worker feature) + bundle
  bootstrapper (.NET 10 Desktop Runtime); CI `build-windows.yml` (build →
  tests per TFM → publish → real-WPF `--ci-smoke` → UIA probe → fatal-path
  fail-closed → ZIP + SHA-256 → xaml-audit → msi (branch: artifact-only) →
  release (tag-only, asset/updater-contract verification));
  `msi-validation.yml` (install matrix A–J).
- **Tests:** 60 test files across 3 xUnit projects (Infrastructure 41,
  Queue 13, Integration 6) including `CommandExecutorTests`,
  `DeviceLinkStateExtensionTests` (T23–T30), `SyncEngineDeltaTests`,
  `ContractArtifactTests` (registry drift-guard), `JobProcessorIdempotencyTests`,
  `SqlCipher*` tests, `CorruptionRecoveryTests`.
- **Docs:** 50 files under `docs/` (architecture, phases 2–6, security ×4,
  contracts, printing, update system …) + `docs/device-control/README.md`
  index. **No top-level `docs/README.md` index** (defect D-9).

---

## 5. Incident ledger (predecessor programs) + status

| Incident | Description | Status |
|---|---|---|
| A | Baseline production anomaly (details in `docs/device-control/BASELINE-AUDIT.md`) | Fixed server-side; RC2 production DB read **owner-gated** |
| B | Baseline defect #2 | **Fixed** |
| C | Windows background services kept running after device rejection | **Closed** by `CloudWorkGate` (PR #5) |
| D | Windows version discrepancy in CI artifacts | **Closed** by tag guard (PR #5) — re-verified: branch CI correctly skips MSI/Release |

## 6. Defects found by THIS audit (new ledger)

| ID | Repo | Finding | Severity |
|---|---|---|---|
| D-1 | SaaS | Command-count comment drift: `command-types.ts` header says "24-command", commands route says "24-type allowlist"/"13 new types", schema comment says "13 commands.v2 types" — the registry actually holds **23 types / 16 gated** | Low (cosmetic, but docs-grade accuracy required) |
| D-2 | SaaS | Notifications: `NotificationRepository` + order-flow emission (`order-flow.ts` lines 315, 489, 641, 711 — new_order, payment_submitted, order_ready …) exist, but **zero API routes, zero UI page, zero nav item** — shopkeeper can never see them | **High** |
| D-3 | SaaS | No shopkeeper diagnostics surface: no command-history list endpoint, no aggregated device/printer/queue health page | Medium |
| D-4 | SaaS | No `ShopMembership` model — `User.shopId` is single-shop; multi-shop accounts and in-app shop selection (mission Phase 1) are impossible without schema + auth extension | **High** (architectural) |
| D-5 | Windows | `DashboardViewModel` is scaffold-grade (65 lines): local queue counts only — no cloud orders, revenue, device inventory, printer warnings, recent activity, notifications | **High** (mission Phase 2 core) |
| D-6 | Windows | Missing views for: Devices, Customers, Pricing & services, Reports, in-app Notifications, Account & permissions, Shop settings (`SettingsViewModel` is local app settings: tray/autostart/theme/renderer) | **High** |
| D-7 | Windows | Updater asset-name question: `GitHubUpdateService` looks for `PrintShopCompanion-portable.zip` while CI packages `PrintEXE-vX.Y.Z-win-x64.zip`; CI release job has an asset/updater-contract verification step — **must be read and reconciled** before any release | Medium (verify) |
| D-8 | Windows | `Directory.Build.props` stale comment ("0.4.3" beside the `1.0.2` fallback) | Low |
| D-9 | Windows | `docs/` has 50 files but no top-level index | Low |
| D-10 | SaaS | Mixed Prisma versions in `package.json` (`prisma ^6.11.1` + `@prisma/adapter-pg ^7.10.1`) — flagged for awareness; migration-integrity CI is green on this pairing | Low |
| D-11 | SaaS | Android shopkeeper experience unverified: `android-app/` is a consumer-facing Capacitor shell; no evidence of shopkeeper screens, push or deep links | Medium (needs Phase 14 audit) |

## 7. Verification limits (honesty statement)

- The dev sandbox has **no .NET SDK and no Windows OS** — Windows compile/test
  evidence for PrintEXE changes comes from the branch's GitHub Actions runs
  (this is the established evidence path for PR #5 and is cited, never
  fabricated).
- **No physical printer or real Windows machine is available in this
  environment.** Physical-print verification remains owner-gated and must be
  recorded separately from CI (mission Phase 19).
- SaaS changes are verified locally (typecheck, lint, targeted vitest) plus
  the branch CI suite (validate / audit / migration-integrity) before PR
  update.
- Production (`printelyx.cc.cd`) is not modified by this program except
  through the owner-gated release process.
