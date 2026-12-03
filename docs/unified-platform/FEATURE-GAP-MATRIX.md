# FEATURE GAP MATRIX — Unified Shopkeeper Ecosystem (Phase 0)

Classification legend: **CV** = Complete and verified · **IT** = Implemented
but insufficiently tested · **P** = Partially implemented · **M** = Missing ·
**OG** = Blocked by external authorization or infrastructure.
Evidence column cites files at the audited heads
(SaaS `426df04`, PrintEXE `954eaa4`).

---

## A. Windows PrintEXE

| # | Feature | Class | Existing implementation | Missing work | Evidence | Risk |
|---|---|---|---|---|---|---|
| A1 | Account login (email/password) | CV | `LoginViewModel` → `POST /api/v1/auth/login`; DPAPI session persist; session restore; honest session death | Google login button (optional path — SaaS supports Clerk Google for web) | `src/PrintShopCompanion.App/ViewModels/LoginViewModel.cs`; PR #4 merged | Low |
| A2 | Shop selection (multi-shop) | OG→D-4 | Single `User.shopId` on SaaS; Windows links to the account's one shop | SaaS `ShopMembership` + Windows shop-picker UI | `prisma/schema.prisma` (User); D-4 | High until D-4 |
| A3 | Device linking + persistent identity | CV | 13-state `DeviceLinkPhase`; DPAPI bundle store; machineId GUID; ticket paste + deep link; recovery paths | — | `Linking/DeviceLinkState.cs`, `Storage/DeviceTokenStore.cs`; PR #4 CI | Low |
| A4 | Complete dashboard (Phase 2 spec) | P | `DashboardView`/`DashboardViewModel`: shop/device/printer identity, local pending/printing/completed/failed, 10 recent local jobs | Cloud orders today, pending orders, revenue summary, connected/offline devices, printer warnings, recent activity, notifications feed; loading/empty/offline states for cloud sections | `ViewModels/DashboardViewModel.cs` (65 lines, local-queue only); D-5 | **High** |
| A5 | Orders view + details | IT | `OrdersView`, `OrderDetailsView` fed by `companion/shop-snapshot` orders (50 newest) + rev-cursor deltas | Payment-status visibility vs. actual rows, document metadata, assignment/progress fields — verify mapping coverage against mission Phase 5 list | `Views/OrdersView.xaml`, `shop-snapshot/route.ts` | Medium |
| A6 | Printer management | CV | `PrintersView` + `WindowsPrinterService.DiscoverPrinters()`, `PrinterSyncService`, 23-type handlers (set_default_printer, apply_printer_configuration, enable/disable server-owned), desired-state client, CUPS reasons | Pause/resume + safe queue inspection/cancellation where driver-supported (mission Phase 3 "where technically supported") | PR #5 handlers; `shops/me/printers` | Low-Medium |
| A7 | **Devices management view** | M | — | Full `DevicesView`: current + other shop devices, identity, version, connection, last heartbeat/sync, workload, health, authorization state; rename/reconnect/safe-sync/command-history actions | `Views/` listing (no Devices view); D-6 | **High** |
| A8 | Print queue + physical execution | CV | `PrintQueueView`, `JobProcessor` (idempotency tests), spooler tri-state, `SpoolerOutcomeTracker`, outcome_unknown discipline, ADR-11 ladder + in-flight cap on SaaS | — | `Queue/*`, PR #24 job extensions | Low |
| A9 | **Customers view** | M | — | Read-only customers list/detail (role-permitted fields) — needs companion endpoint (see D2/C4) | `Views/` listing; D-6 | Medium |
| A10 | **Pricing & services view** | M | — | Read (and role-gated edit) of price rules/addons/services — needs companion or shopkeeper-session surface | `Views/` listing; D-6 | Medium |
| A11 | **Notifications (in-app)** | P | `NotificationService` = conservative tray toasts for local events only | In-app notifications center fed by SaaS `Notification` rows (unread list, mark-read), plus cloud event toasts | `App/Services/NotificationService.cs`; D-2 | **High** |
| A12 | **Reports view** | M | — | Daily reports (SaaS `shops/me/reports/daily` exists) surfaced in-app | `Views/` listing; D-6 | Medium |
| A13 | Diagnostics | CV | `DiagnosticsView` + `DiagnosticsService`, `SystemDiagnostics`, `DatabaseRecovery` (quarantine), fatal-path CI | — | PR #5 CI fatal-path job | Low |
| A14 | **Shop settings** | M | `SettingsViewModel` = local app settings only (tray/autostart/theme/renderer/printer/revoke) | Shop profile, opening hours, service availability, pricing management via authorized SaaS contracts (versioned, optimistic concurrency) | `ViewModels/SettingsViewModel.cs`; D-6 | Medium |
| A15 | **Account & permissions view** | M | — | Current user, role, shop membership, sign-out (without deleting local queue), credential/device status | `Views/` listing; D-6 | Medium |
| A16 | Sync engine | CV | Rev-cursor delta (`ShopSyncDelta`), full-snapshot self-heal, `SqlitePendingOpsQueue` outbox, `CloudWorkGate` gating | — | PR #5 `SyncEngineDeltaTests` | Low |
| A17 | Credential storage | CV | DPAPI bundle format (consolidation defect chain fixed + 5 tests), SQLCipher queue DB with DPAPI key | TPM/CNG backing (mission Phase 16 "where supported") — optional hardening | `Storage/DeviceTokenStore.cs` | Low |
| A18 | Installer / updater | CV (CI-verified) | WiX v5 MSI + bundle, install matrix A–J, SHA-256-verified updater, safe restart, tag guard | D-7 asset-name reconciliation; code signing (unsigned — OG) | `installer/*`, `build-windows.yml` | Medium |

## B. Web application

| # | Feature | Class | Existing implementation | Missing work | Evidence | Risk |
|---|---|---|---|---|---|---|
| B1 | Shop dashboard | CV | `/shop/dashboard` + `shops/me/analytics` (entitlement-gated) | — | `src/app/shop/dashboard/page.tsx` | Low |
| B2 | Orders + details + actions | CV | `/shop/orders(+[id])` full action set (start, ready, complete, cancel, refund, verify/confirm payment, print, activity) | — | `src/app/api/v1/shops/me/orders/*` | Low |
| B3 | Printers (device-grouped tree) | CV | `/shop/printers` (PR #24): tree, presence, desired-config editor, remote actions, freshness labels | — | `src/app/shop/printers/page.tsx` | Low |
| B4 | Devices | CV | `/shop/devices` + rename/enable/revoke/rotate/commands/config | — | `shops/me/devices/*` | Low |
| B5 | Print queue / jobs | CV | `/shop/print-jobs`, queue routes, needs_review resolve | — | `src/app/shop/print-jobs/page.tsx` | Low |
| B6 | Customers | CV | `/shop/customers` | Role-permitted PII columns — verify | `src/app/shop/customers/page.tsx` | Low |
| B7 | Pricing & services | CV | `/shop/services` | — | `src/app/shop/services/page.tsx` | Low |
| B8 | **Notifications** | M | Model + repository + order-flow emission | API routes (list/mark-read/read-all), `/shop/notifications` page, nav item + unread pill | D-2 | **High** |
| B9 | Reports | CV | `/shop/reports` + `shops/me/reports/daily` | — | `src/app/shop/reports/page.tsx` | Low |
| B10 | **Diagnostics** | M | — | Command-history endpoint + `/shop/diagnostics` page (devices, printers, recent commands, failures/expiries) | D-3 | Medium |
| B11 | Shop settings | CV | `/shop/settings` | — | `src/app/shop/settings/page.tsx` | Low |
| B12 | Staff & permissions | CV | `/shop/staff` | Verify vs. D-4 (role model is owner/operator/staff on single shop) | `src/app/shop/staff/page.tsx` | Low |
| B13 | Stale-data labelling | CV | Printers page labels last-sync + disables offline-device controls | Extend to any new page that shows device state | `shop/printers/page.tsx` | Low |

## C. Android

| # | Feature | Class | Existing implementation | Missing work | Evidence | Risk |
|---|---|---|---|---|---|---|
| C1 | Consumer app | CV | Capacitor shell + native bridges (UPI/camera/location/notifications/settings/storage), `build-android.yml` signed APK | — | `android-app/` | Low |
| C2 | **Shopkeeper experience** | P/IT | Web `/shop/*` pages are responsive (mobile tab bar in `shop-shell.tsx`) so the shell can render them | Audit + verify each shopkeeper page on Android; offline cached views; push/deep links; command acknowledgement UX | D-11 | **High** (unverified) |

## D. SaaS backend

| # | Feature | Class | Existing implementation | Missing work | Evidence | Risk |
|---|---|---|---|---|---|---|
| D1 | AuthN/AuthZ | CV | JWT + refresh, OTP, Clerk (web), `withAuth` roles, `withDeviceAuth` (disabled ⇒ rejected), rate limits, entitlements | — | `src/lib/api/*` | Low |
| D2 | **Notifications API** | M | `NotificationRepository` (createForShop/unreadForShop/markRead), emission on order events | `GET /shops/me/notifications`, mark-read/read-all routes, companion device read surface, tests | D-2 | **High** |
| D3 | Command system | CV | 23-type registry, zod validation, TTL, idempotency, cancellation, capability gating, `deliveries` counter | Comment-count drift fix (D-1); command-history list endpoint for diagnostics UI | `src/lib/commands/command-types.ts` | Low |
| D4 | **Multi-shop membership** | M | `User.shopId` single-shop | `ShopMembership` model + migration + auth principal extension + shop-switch endpoints + Windows/Android shop pickers (architectural; needs ADR) | `prisma/schema.prisma` | **High** |
| D5 | Desired-state sync | CV | `DeviceConfigState` (monotonic version, applied ack), printer desired config | — | PR #24 | Low |
| D6 | Job safety | CV | Backoff ladder, in-flight cap, outcome_unknown discipline, operator resolve | — | PR #24 ADR-11 | Low |
| D7 | Real-time | CV | Socket.IO + rooms + 401/403 classification + ForceReconnect; outbox spine | — | `realtime-service/`, PR #5 | Low |
| D8 | Companion data for Windows dashboard | P | `companion/shop-snapshot` (orders 50, analytics, rev-cursor deltas of orders/jobs/shop) | Unread notifications count/list; customers summary; pricing/services snapshot (read-only) for Windows modules A9–A12 | `companion/shop-snapshot/route.ts` | **High** (blocks A4/A9–A12) |
| D9 | Payments | CV | Multi-provider + webhooks + reconciliation + refund + state machine | — | `src/lib/payments/*` | Low |
| D10 | Audit | CV | `AuditLog` + emission on key routes | Extend to new surfaces (notifications read, diagnostics) | `src/lib/repositories/audit-log.repository.ts` | Low |

## E. Cross-client consistency (mission Phase 15)

| # | Scenario | Class | Notes |
|---|---|---|---|
| E1 | Printer add/rename/disable propagation W↔Web↔Android | IT | Substrate exists (printer sync + outbox + realtime); scripted matrix test missing |
| E2 | Order receive/status update propagation | IT | Orders flow to Windows via snapshot deltas; matrix test missing |
| E3 | Offline device → stale labels → reconnect reconcile | CV (web/printers) / IT (Windows) | Reconcile-after-reconnect verified in unit tests; E2E matrix missing |
| E4 | Device revoke → stops cloud work everywhere | CV | CloudWorkGate + withDeviceAuth disabled⇒rejected; E2E matrix missing |
| E5 | Pricing update propagation | M | No Windows pricing surface yet (A10/D8) |

## F. Security (mission Phase 16)

| # | Control | Class | Notes |
|---|---|---|---|
| F1 | AuthN/Z, device auth, revocation, rotation | CV | Merged programs; 23-threat model in `docs/device-control/SECURITY-THREAT-MODEL.md` |
| F2 | Payload validation, rate limits, replay/idempotency | CV | zod per-type; idempotencyKey; TTL |
| F3 | Secret hygiene | CV | Token redactor; DPAPI; hash-only storage; no secrets in repo |
| F4 | Code signing (Windows artifacts) | **OG** | Unsigned; requires owner certificate decision |
| F5 | TPM/CNG key storage | P | DPAPI fallback is solid; TPM backing optional hardening |

## G. Testing (mission Phase 19)

| # | Area | Class | Notes |
|---|---|---|---|
| G1 | SaaS unit/API/auth/migration/command/sync | CV | 1366 passed / 32 skipped on branch head (PR #24); real-PG suites env-gated in CI |
| G2 | Windows unit/VM/handlers/credentials/queue-recovery/delta | CV (CI) | 60 files; branch CI green; local .NET SDK absent in sandbox (evidence = CI runs) |
| G3 | Cross-client E2E matrix (E1–E5) | M | Build as scripted integration harness |
| G4 | Physical-print + real-Windows evidence | **OG** | Recorded separately from CI; requires owner hardware |

## H. Release (mission Phases 20–21)

| # | Item | Class | Notes |
|---|---|---|---|
| H1 | Windows MSI/installer validation | CV (CI) | Matrix A–J in CI; production installer = owner-gated |
| H2 | Version metadata consistency | CV | Tag guard (Incident D); fix D-8 comment |
| H3 | D-7 updater-asset reconciliation | P | Read `build-windows.yml` release job; align name or updater lookup |
| H4 | Production rollout | **OG** | Staged plan documented in roadmap; owner executes |

---

## Priority ordering for implementation (drives the roadmap)

1. **D-2/D8 + B8 + A11** — notifications end-to-end (SaaS API → web page →
   Windows in-app center): unblocks the shopkeeper's awareness loop.
2. **A7** — Windows DevicesView: completes multi-device management parity.
3. **D-3 + B10** — diagnostics + command history on web.
4. **A4** — Windows dashboard enrichment from cloud snapshot data.
5. **A9–A12, A14, A15** — remaining Windows modules (customers, pricing,
   reports, shop settings, account) each gated on D8 companion extensions.
6. **D-4** — multi-shop membership (architectural ADR + owner decision).
7. **C2** — Android shopkeeper audit + verification.
8. **G3** — cross-client consistency matrix.
