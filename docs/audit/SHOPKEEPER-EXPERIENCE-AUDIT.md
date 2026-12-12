# Shopkeeper Experience 2.0 — Evidence-Based Audit

**Repository:** `Arjunyadavsoma/printshop-saas`
**Audited at:** HEAD `ee18f4e` ("fix(ci): attach the APKs to the releases")
**Scope:** Shopkeeper web dashboard (`src/app/shop/**`), PrintEXE / Printelyx.Companion Windows desktop client (`desktop-app/**`), Shopkeeper Android app (`mobile-apps/apps/shopkeeper/**` + `mobile-apps/packages/core/**`), and the shared backend (schema, API contracts, sync, CI).
**Method:** Every claim below is grounded in files actually read from the repository at the commit above. No fabricated metrics, no aspirational claims presented as fact. Where a feature does not exist, the document says so plainly.

---

## 0. Executive summary

The shopkeeper experience is a **functional but uneven** three-surface platform. The **backend is mature** (40+ Prisma models, transactional-outbox sync, atomic job claiming, `needs_review` uncertain-outcome state, 4-layer webhook idempotency, entitlement-gated analytics). The **web dashboard is the strongest surface** — realtime, timezone-correct, entitlement-aware — but has several **correctness defects** (revenue counts refunded orders as paid; "pages" KPIs are actually file counts; every list silently caps at 200 rows; refund/cancel APIs exist with no UI). The **desktop client is a reliable printing agent but not yet a console** — 5 of the 9 spec navigation items exist, there is no uncertain-outcome (`needs_review`) reporting, no diagnostics view, and no token rotation. The **Android app is a competent read-only monitor** with a solid secure-auth core, but **notifications are entirely stubbed**, orders pagination is silently broken by an envelope contract mismatch, and secure file download cannot authenticate.

A focused correctness pass on the web dashboard (this audit's verified fixes: C1 revenue filter, C2 mislabel) is already applied. The remaining work is documented below as a prioritized, evidence-based plan with exact file references, sized so each item is independently executable and reversible.

### Severity key
- **P0 Critical** — financial integrity, data loss, or security.
- **P1 High** — broken core workflow or silent wrong numbers shown to a shopkeeper.
- **P2 Major** — missing feature the spec requires, or a workflow that needs too many clicks.
- **P3 Medium** — inconsistency, staleness, or a missing non-core surface.
- **P4 Low** — polish, dead code, doc drift.

---

## 1. Feature inventory

Status legend: **Yes** = exists and works; **Partial** = exists but incomplete; **No** = absent.

### 1.1 Web dashboard (`src/app/shop/**`)

| Area | Status | Evidence (file) | What exists today | Gap vs spec |
|---|---|---|---|---|
| Dashboard | Partial | `src/app/shop/dashboard/page.tsx` (858 lines) | Orders today, Collected so far (excl. refunded), "B&W/Colour files" KPIs (was mislabeled "pages" — fixed this audit), "Needs you" action queue (payments to confirm, offline printers, stuck prints >10 min, no printer paired), "Next in queue" (top 5), shop open/accepting toggles persisted via `PATCH /shops/me`, 7-day collected-revenue sparkline (entitlement-gated), realtime Live/Connecting/Offline badge, PC online/offline banner, SubscriptionStrip | No monthly revenue, AOV, outstanding payments, active-printers count, printer-error count, pending/in-progress/completed/cancelled counts, period-over-period comparison |
| Operational overview | Partial | `src/app/shop/print-jobs/page.tsx`, dashboard "Needs you" | Print-jobs board: in-flight/needs-attention/done-today/failed stats, devices strip, per-job hold/release/urgent/to-top/reprint, operator resolution of `needs_review`/`uncertain` (final, never re-queues), socket.io + 20 s poll | No single consolidated ops section on the dashboard with incoming / awaiting-acceptance / awaiting-printing / currently-printing / awaiting-pickup / completed / failed; no "awaiting acceptance" step (orders auto-advance paid→queued) |
| Revenue & analytics | Partial | `src/app/shop/reports/page.tsx`, `src/app/api/v1/shops/me/analytics/route.ts`, `…/reports/daily/route.ts` | Reports page: Total Revenue, Pending Revenue, AOV, Unique Customers KPIs with period-over-period trend %; revenue-trend area chart, orders-by-status donut, daily-volume bar, hourly peak-hour bar, top-customers table; date range (today/7d/30d/all); CSV export (formula-injection-sanitized); refresh. Analytics API: full-history paginated scan, exact COUNT per status, tz-correct buckets, 7-day dailyRevenue, popular settings. Daily-report API: totalOrderValue/verifiedCollections/outstanding/cancelledValue | Reports page derives everything client-side from `?limit=200` orders (no server aggregation); no B&W-vs-colour revenue split; no printing volume (pages) over time; no repeat-customer rate; no payment-method distribution; no subscription/platform-charge breakdown; no gross-vs-collected-vs-outstanding-vs-refunds-vs-net distinction in any UI; daily-report API has no UI consumer (C5) |
| Orders management | Partial | `src/app/shop/orders/page.tsx`, `src/app/shop/orders/[id]/page.tsx` | Search (name/phone/order#/code, client-side); date filter (all/today/7d/30d); payment filter; sort; mobile segmented tabs w/ counts; desktop Table/Kanban toggle; realtime + 30 s poll; "Add walk-in". Detail: payment card (UTR/amount/paid-at), customer card, files card (per-file pages/copies/duplex/paper/size), print-split card, actions (confirm/reject w/ two-state armed destructive, start, ready, complete) | No pagination (hard `limit=200` — C6); no bulk actions except "Confirm all" on Payments; no print-type filter; no activity timeline on detail even though `GET /orders/[id]/activity` exists (C3); no refund/cancel actions in UI though APIs exist (C4); no document-privacy controls for staff |
| Printers & devices | Partial | `src/app/shop/devices/page.tsx`, `print-jobs/page.tsx` | Devices page lists **companion PCs** (not individual printers): name, health (online/stale/offline), enabled/paused, last seen, single `printerName`, PC storage (used/quota/files/free-disk), version, OS; stat tiles; commands (refresh_printers, pause, resume, test_print, diagnostics, restart_sync, refresh_cloud_connection, restart_application w/ confirm); pair/rename/revoke/toggle-enabled; recent-commands panel; 15 s poll | No printer model/connection-type/assigned-device/paper/ink-status/availability/heartbeat-value/current-job/jobs-completed/error-count/last-error/driver-info; operational states are online/stale/offline + enabled/paused only (no printing/idle/error/needs-attention/unknown per device); no per-printer diagnostics |
| Business intelligence / reports | Partial | `reports/page.tsx`, `analytics/route.ts`, `reports/daily/route.ts` | Sales/orders/volume/customer/peak-hours/payment-status reports + CSV export; permission-checked (`withAuth(['owner'])` + `requireEntitlement('reports'|'analytics')`) | No monthly sales report; no printer-utilization report; no failed-job report; no subscription-usage report; daily-report API has no UI consumer (C5); CSV is client-side only |
| Alerts panel | Partial | dashboard "Needs you", `print-jobs/page.tsx` "Needs attention", `devices/page.tsx`, `billing/page.tsx` | Inline alerts: payments-to-confirm, offline printers, stuck prints (>10 min), no-printer-paired, needs_review/uncertain jobs, device offline/stale, subscription needs attention. Each links to the fixing page | No unified alerts/notifications surface; missing categories: device-auth-expired, orders-waiting-too-long (no SLA timer), storage-near-quota, subscription-near-expiry (status pill, not actionable alert), quota-exhausted, failed-sync; alerts do not consistently carry what/when/impact/action/resolved metadata |
| Business settings | Partial | `src/app/shop/settings/page.tsx`, `src/app/shop/shop-profile/page.tsx`, `src/app/shop/services/page.tsx` | Settings = account/security (change password, 2 device-local ordering toggles, sign-out). Shop-profile = identity, location, hours, est. ready time, payment details, UPI QR, shop-ordering QR. Services = per-page pricing (bw/color × A4/A3/Letter/Legal) | No printer default management from web; no notification preferences |
| Staff & permissions | **No (informational)** | `src/app/shop/staff/page.tsx` | Staff page is explicitly informational — "there is no backend staff API yet. A single owner runs most Printelyx shops." Permission matrix (Owner/Manager/Operator/Cashier) is a future contract, not enforced. `/api/v1/shops/me/staff` returns 404 | Multi-staff, role-based access, document-privacy-for-staff do not exist |
| Support | Partial | `/help` (consumer-facing), `support/tickets` API exists | No `/shop/support` page; support tickets API exists but no shopkeeper UI consumes it | Shopkeeper has no in-dashboard support route |
| Desktop synchronization | Partial | dashboard PC banner, `payment-verification` Gmail sync, `/api/v1/sync/*` + outbox | No dedicated desktop-sync-status surface; `/api/v1/sync/*` and the transactional outbox have no shop UI | Sync state is invisible to the shopkeeper except as a PC online/offline pill |
| Payments | Partial | `src/app/shop/payments/page.tsx`, `payment-verification/page.tsx` | Confirm/reject/counter-payment, bulk "Confirm all" (UTR only, skips counter rows), UPI-today/Counter-today/Unpaid-ready summary, PaymentEventAudit trail. Payment-verification = acceptance mode + Razorpay gateway (AES-256-GCM) + Gmail UTR reader | No refunds/cancellations UI (C4); payment screenshot never captured on the order record (C13) |
| Subscriptions / quotas | Partial | `src/app/shop/billing/page.tsx`, dashboard `SubscriptionStrip` | Billing: subscription status/plans/quote/Razorpay-checkout/cancel/resume/offers/invoices (server-computed). Quotas via entitlements (`analytics`/`reports` gate) | No explicit quota-usage dashboard; no storage-quota surface (shown per-device only) |
| Notifications | **No** | — (`/api/console/notifications` serves the legacy console portal) | No shopkeeper notifications surface under `/shop` | Entirely absent on the web dashboard |

### 1.2 PrintEXE / Printelyx.Companion desktop client (`desktop-app/**`)

Solution: `desktop-app/Printelyx.Companion.sln`. .NET WPF, MVVM (CommunityToolkit.Mvvm). 39 source files.

| Area | Status | Evidence (file) | What exists today | Gap vs spec (Phase 3 nav) |
|---|---|---|---|---|
| Navigation | Partial | `Views/MainWindow.xaml`, `ViewModels/MainViewModel.cs` | 5 nav items: Dashboard, Jobs, History, Statistics, Settings + tray icon | Missing: Overview, Live Queue, All Jobs, Printers, Customers, Analytics, Diagnostics (5 of 9 missing; no empty stubs) |
| Overview / Dashboard | Partial | `Views/DashboardView.xaml`, `ViewModels/DashboardViewModel.cs` | Connection dot, shop/agent name (`/agents/me`), Sumatra-missing banner, printer ComboBox + Refresh + Test print, Printed/Failed today counters (local history), device-disabled message | No cloud-sync state, active/offline printer counts, jobs waiting/printing/completed today, pending customer orders, recent activity feed, device identity (agentId/shopId/registeredAt), last successful sync time |
| Live print queue | **No (session board)** | `Views/JobsView.xaml`, `ViewModels/JobsViewModel.cs` | "Live board — every claim, print and result this session"; columns File/Status/Time; read-only rows; statuses shown: Printing…/Completed/Failed/Info only; max 200 rows | Not a queue — it is a session log of jobs already claimed. Missing per-job fields (order#, customer, page count, copies, print type, color, printer, received time, progress); missing status distinctions (waiting/claimed/spooler-accepted/outcome-uncertain/needs-review); missing actions (preview/start/pause/cancel/details/diagnostics) |
| Printer control center | **No (single combo)** | `Views/DashboardView.xaml`, `Services/PrinterService.cs` | One ComboBox of installed printers, Refresh, Test print. Selection persisted to `config.json`, passed to Sumatra `-print-to`. **Never changes the OS default printer** (reads `IsDefaultPrinter` only) | No printer detail card (model/driver/port/connection/default-state/current-job/last-success/recent-errors); no diagnostics/queue-inspection/config/troubleshooting actions |
| Print job details | **No** | — | Nothing | No document preview, no per-job settings display, no execution history, no cloud-vs-local status, no error detail, no retry-eligibility explanation. (`JobHistoryEntry` carries the data but only History renders it inline) |
| Diagnostics & health | Partial | `Services/MiniServer.cs` (`/health`,`/stats`), `ViewModels/StatsViewModel.cs`, `Services/Log.cs` | `/stats` exposes agent name/online/paused/storage/job-totals/success-rate/mini-server-url; rolling 7-day logs (JWT-scrubbed) | No in-app Diagnostics view; no cloud-connectivity probe, token-validity check, last-heartbeat, queue/DB health, per-printer connectivity, app version (Settings only), OS info, recent-errors list, diagnostic-report export w/ redaction |
| Reliability & recovery | Partial | `Services/JobOrchestrator.cs`, `Services/ApiClient.cs`, `Services/TokenStore.cs` | Atomic claim (`POST /jobs/{id}/status status=printing`, `skipped` back-off); SHA-256 verify before print; crash-safe `pendingReport.json` outbox (replays status report once on next start — never reprints); serial `_jobGate`; DPAPI token storage; global unhandled-exception handlers | **No `needs_review`/outcome-uncertain reporting** (timeout-killed & crash-leftover claims reported as plain `failed`); no lease renewal; no local SQLite durable queue (JSON files only); no client-side dedup table; no token rotation policy; no revocation self-discovery (daemon keeps polling when disabled) |
| Pairing / device linking | Yes | `Views/PairingWindow.xaml`, `ViewModels/PairingViewModel.cs`, `Services/DeepLink.cs` | Ticket (64-char or `printelyx://`/`printshop://` deep link) → `POST /companion/pair` → long-lived device token; DPAPI-persisted; post-pair heartbeat; precise HTTP-status UX; HKCU scheme registration; single-instance handoff | Matches spec. No auto-pair (explicit Link button) |
| Remote control (web→exe) | Yes | `JobOrchestrator.cs` (`CommandLoopAsync`), `ApiClient.cs` | 10 s command poll; handles test_print/pause/resume/heartbeat/refresh_printers/restart_agent; expired-command double-check | `restart_agent` is acknowledge-only (no real restart); `refresh_printers` raises a refresh event but does not re-enumerate |
| Statistics / local storage | Yes | `Views/StatsView.xaml`, `Services/StorageService.cs` | Storage used/quota/files/free-disk/retention/evicted + path; jobs today/failed/success-rate/all-time/last-job; mini-server URL; "files kept on this PC" list; PC-first delivery (PDFs kept locally, printed from local copy, oldest-printed-first eviction, unprinted never evicted) | Solid for storage; not "Analytics" in the spec sense |
| Settings | Yes | `Views/SettingsView.xaml`, `ViewModels/SettingsViewModel.cs` | API base URL, device name, start-with-Windows, notifications, storage quota/retention, mini-server port + LAN toggle, Save, Unlink (clears token → restarts into pairing), Open logs, version | No printer default management, no diagnostics export, no about/update |

### 1.3 Shopkeeper Android app (`mobile-apps/apps/shopkeeper/**`)

Stack: React Native 0.76.9 / Expo SDK 52 / TypeScript. Bundle `cc.printelyx.shopkeeper`.

| Screen | Status | Evidence (file) | What exists today | Gap vs spec (Phase 4) |
|---|---|---|---|---|
| Home / Dashboard | Partial | `screens/DashboardScreen.tsx` | Greeting + shop name; ACCEPTING/PAUSED pill; 2 StatCards (lifetime revenue + lifetime paid orders); status breakdown across all 8 statuses; 7-day revenue bar chart; peak-hour line; quick-action cards; 30 s poll | No today's orders/revenue KPI (shows lifetime); no pending-orders count; no active-jobs count; no printer-status card; no critical-alerts surface; "recent activity" is only a peak-hour line |
| Orders | Partial | `screens/OrdersScreen.tsx`, `screens/OrderDetailScreen.tsx` | Filter chips (All/Pending/Queued/Printing/Ready/Collected); paginated list w/ token/status/customer/INR/relative time; 15 s poll; pull-to-refresh; empty state. Detail: token/customer/total/placed/payment/UTR; Start/Mark-collected/Cancel actions; file cards (pages/copies/color/duplex/paper + price); notes; share link; 10 s poll | **Pagination broken** (envelope/meta mismatch — only first 30 orders load, C3-mobile); **file download uses `Linking.openURL` without Bearer → 401** (C4-mobile); no "failed" filter; no search; no date filter |
| Operations (Devices + Queue) | Partial | `screens/DevicesScreen.tsx`, `screens/DeviceDetailScreen.tsx`, `screens/QueueScreen.tsx` | Devices: companion PCs w/ ONLINE/OFFLINE, printer name, OS, version, last-seen, storage used/quota/files, disabled flag; 15 s poll; revoke (DELETE). Detail: storage StatCards + disk-usage bar + diagnostics rows. Queue: live tasks w/ filename/copies/colorMode/sheets/status/held/agent/priority; 8 s poll. **Correctly does NOT promise direct Android printing** ("Pair a Windows PC from the shop dashboard to enable automatic printing.") | Queue lives in a separate tab, not on Operations; no recent-job-errors surface; printer health is online/offline + name only; no app online/offline indicator |
| Analytics | Partial | `screens/AnalyticsScreen.tsx` | Lifetime revenue + orders; 7-day revenue trend; status mix; 24-hour peak histogram; popular settings; single fetch | No daily/weekly/monthly toggle; no printing volume (sheets/pages); no payment summary; entitlement-gated 403 renders as a generic `ErrorView`, not an upsell (C6-mobile) |
| Notifications | **No** | — | **Entirely missing.** No `NotificationsScreen`; no `expo-notifications` dependency; no push-token registration; `SOCKET_URL` defined in `core/src/config.ts` but never imported/used. Permissions declared in `app.config.ts` (POST_NOTIFICATIONS/VIBRATE/RECEIVE_BOOT_COMPLETED/SCHEDULE_EXACT_ALARM/USE_FULL_SCREEN_INTENT) but unused. README "Socket.IO events for push delivery" is aspirational, not implemented | Real-time is polling-only (dashboard 30 s, orders 15 s, detail 10 s, devices 15 s, queue 8 s) |
| Profile & settings | Partial | `screens/ShopProfileScreen.tsx`, `screens/SettingsScreen.tsx`, `screens/SubscriptionScreen.tsx`, `screens/MoreScreen.tsx` | ShopProfile: identity/contact+location/payment/operations (min/page bw+color); PATCH `/shops/me`. Settings: dark-mode, account, support links, sign out. Subscription: plan/state/days-left/grace/features/billing/cancel/manage-billing deep-link. More: hub | `acceptingOrders`, `cashOnPickup`, `businessHours` loaded into form state but **have no UI controls** (C8-mobile); no business-hours editor; no notification preferences; no password-change; no staff/customers/services/walk-in/QR-poster |
| Loading/error/empty/offline/retry | Partial | `components/index.tsx`, every screen | `Loading`/`ErrorView`(+Retry)/`EmptyState`/`RefreshControl` consistently per screen; boot splash = `return null` during auth hydration | No proactive offline banner (no `NetInfo` dep); no stale-cache display; no skeleton loaders; no global network indicator |
| Bottom nav / touch / KPI / charts | Yes (mostly) | `navigation/ShopkeeperTabs.tsx`, `components/index.tsx` | 5-tab bottom nav (Home/Orders/Queue/Devices/More, 60 px); compact StatCards; inline bar charts (no chart lib); 52 px buttons; StatusBadge w/ dot+text | Icons are text glyphs (◆ ☰ ⇅ 🖥 ⋯) — no icon library; no badge counts on tabs |

### 1.4 Shared backend (schema, contracts, sync, CI)

| Area | Status | Evidence | Assessment |
|---|---|---|---|
| Data model | Strong | `prisma/schema.prisma` (~40+ models) | Order (full status machine), PrintJob (claim/lease/`needs_review`/idempotencyKey/version), PrintAgent (tokenHash v2 HMAC, rotation overlap, revocation, storage telemetry, presence), Printer (status, desired/reported config loop, `pagesPrintedToday`), PairingTicket, DeviceCommand (`outcome_unknown`), AuditLog, SyncEvent (transactional outbox), ShopSubscription, Plan/PlanVersion. Gaps: no paper/ink/toner levels; no Staff/Role/Permission model; no DB-level aggregation (analytics in JS scans); role naming inconsistency (schema `operator` vs routes `staff`) |
| API contracts | Strong | `docs/integration/COMPANION_V1_CONTRACT.md` (v1.3 SSOT), `src/lib/contracts/companion.ts` (Zod), generated schema | Device endpoints: pairing, heartbeat, jobs/pending, jobs/[id]/status (atomic claim → completed/failed/`needs_review`), jobs/[id]/received, token/rotate, commands, shop-snapshot (Gen-2 delta), config/ack. Shopkeeper: analytics, reports/daily, orders, jobs, jobs/[id]/resolve. Contract drift enforced by tests in both repos |
| Sync protocol | Strong (Gen-2) | `src/lib/sync/outbox.ts`, `src/app/api/v1/companion/shop-snapshot/route.ts` | Gen-2 transactional outbox: `appendSyncEvent` joins the caller's tx (state+event commit together), per-shop monotonic `syncRev` via conditional UPDATE + bounded retry, delta-safety flag, 7-day retention w/ anchor preservation, backlog-repair. Gen-1 timestamp-cursor sync **deprecated but still live** (tech debt). **`docs/SYNC_PROTOCOL.md` is stale/misleading** (says "NOT IMPLEMENTED" for everything implemented) |
| Token rotation / revocation | Strong (backend) | `POST /companion/token/rotate` (10-min overlap, read-only during overlap, `403 TOKEN_OVERLAP_READ_ONLY`), `DELETE /shops/me/devices/[id]` | Backend fully supports rotation + revocation. **Desktop client does not rotate or self-discover revocation** (reliability gap) |
| Duplicate-event prevention | Strong | `PrintJob.idempotencyKey @unique`, `PaymentEvent @@unique([provider,eventId])`, job-status cache dedup on `(taskId,attempt,status)` 24 h, atomic claim conditional UPDATE | Multi-layer; sound |
| Uncertain-outcome handling | Strong (backend) | `PrintJob.status: needs_review`, `POST /shops/me/jobs/[id]/resolve` | Backend parks uncertain jobs for operator resolution, never auto-retries, audit-logged. **Desktop client never reports `needs_review`** (reports timeout/crash as plain `failed`) — the single biggest reliability gap |
| CI | Strong (web) / weak (desktop+mobile) | `.github/workflows/*` | Web `ci.yml`: tsc + ESLint + Vitest (real-Postgres integration tier, REQUIRED) + payment-concurrency flake check + migration deploy on fresh DB. `site-audit.yml`: Playwright + axe + Lighthouse. `migration-integrity.yml`: strong. `build-desktop.yml`: Ubuntu compile + Windows self-contained exe + GitHub Release on `v*` (**no tests**). `mobile-ci.yml`: typecheck only (**no tests, no emulator**). `shopkeeper-build.yml`/`consumer-build.yml`: build + APK + Release (**no tests, no emulator**). `cleanup-cron.yml`: CRON_SECRET-authenticated 5-min scheduler |

---

## 2. Confirmed defects (evidence-based)

### 2.1 Web dashboard — correctness

| ID | Severity | Defect | Evidence | Status |
|---|---|---|---|---|
| **C1** | P0 | Analytics revenue counted `refunded` (money returned), `failed`, `expired`, and `payment_submitted` (unverified) as paid — inflating `revenue.totalPaise` and `dailyRevenue` vs the dashboard's own `collectedTodayPaise` and the reports `PAID_STATUSES`. Three divergent "paid" definitions. | `analytics/route.ts:223` old `isPaid = status !== 'cancelled' && status !== 'awaiting_payment'`; dashboard `page.tsx:384` `paidAt != null && status != 'refunded'`; reports `page.tsx:156` `PAID_STATUSES={paid,printing,ready,collected}` | **FIXED this audit** — single `COLLECTED_STATUSES` set now drives both `paidCount` (exact, from COUNTs) and the revenue scan. Verified: tsc clean, ESLint clean, 1402 tests pass (4 pre-existing PG-only failures unchanged) |
| **C2** | P1 | Dashboard "B&W pages" / "Colour pages" KPIs displayed **file counts**, not page counts (the analytics `popular.bw/color` increment per file, not per page). | `analytics/route.ts:260` `if (f.colorMode==='color') fileAgg.color++; else fileAgg.bw++;`; dashboard `page.tsx:506/517` labels | **FIXED this audit** — relabeled to "B&W files" / "Colour files" (truthful unit). Real page-count metric deferred: `PrintFile.pageCount` is nullable/placeholder, so a truthful "pages printed" metric requires the pageCount pipeline to be reliable first (documented in architecture doc) |
| C3 | P2 | Activity-timeline API exists but the order-detail page never renders it. | `src/app/api/v1/shops/me/orders/[id]/activity/route.ts` returns audit-log-derived entries; `orders/[id]/page.tsx` never calls it | Open (planned) |
| C4 | P2 | Refund & cancel APIs exist but no shop UI invokes them — a shopkeeper cannot refund or cancel from the web. | `…/orders/[id]/refund/route.ts` (owner-only, full/partial, idempotent) + `…/cancel/route.ts`; grep of `src/app/shop` = zero calls | Open (planned) |
| C5 | P1 | Daily-report API computes the exact gross/collected/outstanding/cancelled distinction the spec requires, but no UI consumes it — the reports page re-derives everything client-side from 200 orders, losing the distinction. | `reports/daily/route.ts` returns `totalOrderValue/verifiedCollections/outstanding/cancelledValue`; grep = no `src/app/shop/**` page fetches `/reports/daily` | Open (planned) |
| C6 | P1 | Every list-driven page silently caps at 200 orders (no pagination) — a busy shop's lists/reports silently ignore older orders. | Dashboard/orders/payments/reports/customers all call `GET /shops/me/orders?limit=200`; analytics API was fixed to full-history scan but **the UI pages were not** | Open (planned) |
| C7 | P2 | Staff & permissions is informational-only — no backend staff API; single-owner assumption. | `staff/page.tsx:39-53`; `/api/v1/shops/me/staff` returns 404 | Open (planned — schema + API + UI) |
| C8 | P2 | Date filters on orders/reports use browser-local time; dashboard & APIs use shop timezone — "today" differs across surfaces. | `orders/page.tsx:203`, `reports/page.tsx:142` use `Date.now()`; `dashboard/page.tsx:130` + analytics + daily-report use shop tz | Open (planned) |
| C9 | P2 | "Paid" detection diverges across surfaces; counter-cash without `paymentTxnId` excluded from daily-report `verifiedCollections`. | dashboard `paidAt!=null && status!='refunded'`; reports `PAID_STATUSES`; daily-report `paidAt && paymentTxnId` | Partially addressed by C1 fix (analytics unified); daily-report counter-cash gap open |
| C10 | P2 | No unified alerts/notifications panel; missing categories (device-auth-expired, orders-waiting-too-long, storage-near-quota, subscription-near-expiry, quota-exhausted, failed-sync). | No `/shop/notifications` route; inline alerts only | Open (planned) |
| C11 | P3 | Redundant data fetching — `layout.tsx` fetches `?limit=200` orders on every route change for sidebar badges, on top of each page's own fetch; three concurrent polls when realtime is down. | `src/app/shop/layout.tsx:99-116`; devices 15 s, print-jobs 20 s, orders 30 s | Open (planned) |
| C12 | P3 | Parallel/legacy `/console` portal duplicates shopkeeper functionality — two sources of truth. | `src/app/console/**` + `src/app/api/console/**` overlap `/shop/**` | Open (decision: consolidate to `/shop`) |
| C13 | P3 | Payment screenshot is never captured — UTR verification is text-only with no visual proof. | `orders/[id]/page.tsx:383-386` always "No screenshot was attached" | Open (planned) |
| C14 | P4 | Order-detail "Print split" invents printer labels ("Colour printer"/"B&W printer") — no real printer→job assignment surfaced. | `orders/[id]/page.tsx:465/495` | Open (planned) |

### 2.2 Desktop client — reliability

| ID | Severity | Defect | Evidence | Status |
|---|---|---|---|---|
| D1 | P1 | **No `needs_review`/outcome-uncertain reporting.** Timeout-killed (5-min Sumatra timeout) and crash-leftover claims are reported as plain `failed`; the backend's `needs_review` state is never used by this client, so the shop dashboard cannot distinguish "definitely failed" from "spooler may have printed." | `Services/PrinterService.cs:120-137` (exit-code-only outcome); `JobOrchestrator.cs:226-227` (pending-report only on ReportCompleted failure); no `MarkOutcomeUnknown`/`needs_review` code path anywhere in `desktop-app/` | Open (planned — requires Windows CI to verify) |
| D2 | P1 | No token rotation policy; no revocation self-discovery — the daemon keeps polling when `isEnabled==false`. | `Services/TokenStore.cs` (long-lived token, never rotated); `DashboardViewModel.cs:106-110` (disabled only updates Dashboard text on manual Refresh) | Open (planned) |
| D3 | P2 | No lease renewal; no local SQLite durable queue (JSON files only); no client-side dedup table. | `JobOrchestrator.cs` (claim is permanent until report); `HistoryStore.cs`/`StorageService.cs` (JSON) | Open (planned) |
| D4 | P2 | Bounded completion reporting is one attempt (falls through to pending-report replay next start). | `JobOrchestrator.cs:226-227` | Open (planned — 3-attempt bounded report, distinct from any print retry) |
| D5 | P2 | Missing nav: Overview, Live Queue, Printers, Job Details, Diagnostics, Customers, Analytics. | `Views/MainWindow.xaml` (5 nav items only) | Open (planned) |
| D6 | P3 | `restart_agent` command is acknowledge-only (no real restart); `refresh_printers` raises an event but does not re-enumerate. | `JobOrchestrator.cs:333-336` | Open (planned) |

> **The "never auto-reprint an uncertain outcome" rule (spec §G / Phase 5) IS satisfied.** There is no auto-reprint code path anywhere in `desktop-app/`. The only reprint is the manual History "Re-print" button (user-triggered, downloads from the retained presigned URL, does not touch server job status). This invariant must be preserved in all future work.

### 2.3 Android app

| ID | Severity | Defect | Evidence | Status |
|---|---|---|---|---|
| M1 | P1 | **Push notifications are entirely stubbed.** Permissions declared + README claims but zero dependency (`expo-notifications`), zero registration, zero handler code. `SOCKET_URL` defined but never imported. | `apps/shopkeeper/package.json` (no expo-notifications); grep `expo-notifications\|getExpoPushToken\|socket.io-client` = zero matches; `core/src/config.ts:28` SOCKET_URL unused | Open (planned — requires a real notification infrastructure + Android build to verify) |
| M2 | P1 | **Orders pagination silently broken** — api-client discards `json.meta`, so `usePaginated.total` stays 0 and `loadMore` never fires; only the first 30 orders ever load. | `core/src/api-client.ts:126-128` returns only `json.data`; backend envelope puts `pagination` in `meta`; `core/src/hooks.ts:104-117` | Open (planned — typecheckable, but full verification needs an Android build) |
| M3 | P1 | **Secure file download is broken** — `Linking.openURL` hands the authed download URL to the system browser (no Bearer) → 401. | `screens/OrderDetailScreen.tsx:70-78`; `download/route.ts` is `withAuth(['owner'])` | Open (planned — use the presigned-URL `print-url` route or a filesystem+auth fetch) |
| M4 | P2 | Entitlement-gated screens degrade to a generic `ErrorView`, not the upsell/locked-card pattern. | `screens/AnalyticsScreen.tsx` / `ReportsScreen.tsx` render 403 as `ErrorView` | Open (planned) |
| M5 | P2 | Reports date picker missing — screen locked to "today" despite backend supporting any `?date=`. | `screens/ReportsScreen.tsx:10` `setDate` never called by any UI control | Open (planned) |
| M6 | P2 | ShopProfile holds `acceptingOrders`/`cashOnPickup`/`businessHours` in state but renders no controls — cannot toggle from the app. | `screens/ShopProfileScreen.tsx:14-32` | Open (planned) |
| M7 | P3 | No proactive offline banner / stale-cache display (no `NetInfo` dep); no skeleton loaders. | `components/index.tsx`, no netinfo dependency | Open (planned) |
| M8 | P4 | Dead dependency: `@react-native-async-storage/async-storage` declared but never imported. | `packages/core/package.json:12`, `apps/shopkeeper/package.json:26` | Open (planned) |

### 2.4 Backend / docs / CI

| ID | Severity | Defect | Evidence | Status |
|---|---|---|---|---|
| B1 | P1 | `companion/shop-snapshot` full-snapshot analytics uses the **old capped-at-200-orders** code, so devices see wrong/stale revenue vs the fixed `/shops/me/analytics`. | `src/app/api/v1/companion/shop-snapshot/route.ts:121` `repos.orders.listByShop(shop.id, { limit: 200 })` | Open (planned — port the fixed full-history computation) |
| B2 | P2 | No paper/ink/toner levels modeled — `Notification.kind: "low_supplies"` has no data source; the spec's printer supply alerts cannot be surfaced honestly. | `prisma/schema.prisma` (no supply fields on Printer); schema line 1079 Notification comment | Open (planned — schema migration + device reporting protocol; do NOT fabricate supply levels) |
| B3 | P2 | No Staff/Role/Permission model — multi-staff is a loose `User.role` string with naming inconsistency (`operator` vs `staff`). | `schema.prisma:122` `// owner | operator`; routes use `['owner','staff']`; `/api/v1/shops/me/staff` = 404 | Open (planned) |
| B4 | P2 | No DB-level aggregation — analytics computed in JS pagination scans (the adapter contract is CRUD + count only); won't scale to tens of thousands of orders. | `analytics/route.ts:185-246` JS fold over pages | Open (planned — materialized view or adapter aggregation extension) |
| B5 | P3 | `admin/metrics` route documented in `docs/API_CONTRACT.md §8` but returns 404. | API_CONTRACT.md §8 vs route absence | Open (planned — build or remove from contract) |
| B6 | P3 | `docs/SYNC_PROTOCOL.md` is stale/misleading (says "NOT IMPLEMENTED" for everything implemented). `docs/DATABASE_SCHEMA.md` is stale (lists "10 models", actually 40+). | `docs/SYNC_PROTOCOL.md §12`; `docs/DATABASE_SCHEMA.md` | Open (planned — retire/rewrite) |
| B7 | P3 | Gen-1/Gen-2 sync coexistence — deprecated timestamp-cursor sync still live alongside the superior transactional outbox. | `/api/v1/sync/pull` emits `Deprecation`+`Sunset` headers | Open (planned — remove Gen-1 after PrintEXE ships snapshot-only) |
| B8 | P2 | No Windows desktop integration tests — exe is built but never run against a test backend. | `build-desktop.yml` (compile + publish, no test runner) | Open (planned — requires Windows runner) |
| B9 | P2 | No Android emulator/instrumentation tests — all mobile workflows are typecheck + build only. | `mobile-ci.yml`, `shopkeeper-build.yml`, `consumer-build.yml` | Open (planned — requires Android emulator) |

---

## 3. Preserve list — working functionality that MUST NOT be broken

Any redesign or fix pass must preserve these verified-working behaviors.

### Web
1. **Realtime shop-channel listener + silent-refresh** (`src/lib/hooks/use-shop-realtime.ts`): socket.io JWT auth, shop-room join derived server-side (tenant isolation), idempotent silent refetch, polling fallback.
2. **Toggle persistence** (`dashboard/page.tsx:218-260`): `isActive`/`acceptingOrders` PATCH with per-shop seeding, in-flight guard against realtime-race double-dispatch, inline `saveError`.
3. **Entitlement gating with actionable upsell** (`dashboard/page.tsx:308-318`): `requireEntitlement` returns 403 + `ENTITLEMENT_REQUIRED` + `upgradeHint`; dashboard renders the server's upsell card (not a dead-end).
4. **Two-state armed destructive Reject** (`orders/[id]/page.tsx:560-577`): first click arms, second fires; customer notified with reason.
5. **Counter-payment flow** (`payments/page.tsx:168-227`): submits `counter_cash` via the public `/o/{token}/payment` pipeline then confirms; bulk "Confirm all" skips counter rows (cash-in-hand safety).
6. **CSV export with formula-injection sanitization** (`reports/page.tsx:384-415`): prefixes `=+-@` cells with a space.
7. **Timezone-correct server-side bucketing** (analytics + daily-report + dashboard `isToday`): shop-timezone day/hour buckets via `Intl.DateTimeFormat`.
8. **Operator resolution on print-jobs** (`print-jobs/page.tsx:252-283`): `needs_review`/`uncertain` jobs park for operator check; resolution is final, never re-queues.
9. **Device pairing + command channel + restart-application confirmation** (`devices/page.tsx`): single-use pairing ticket (5-min TTL), `requiresConfirmation` gating for `restart_application`.
10. **Honest empty states / "—" placeholders**: no demo/fake data; empty shop shows real zeros.
11. **Analytics full-history scan with loud guard** (`analytics/route.ts`): paginated, `MAX_SCAN_PAGES` warns loudly instead of silently truncating; exact COUNT queries for status totals.
12. **Idempotent refund service** (`refund/route.ts` + `src/lib/payments/refund.service.ts`): un-refunded-balance check, `@@unique([provider,providerRefundId])`, secrets never exposed.
13. **PC-first delivery status banner** (`dashboard/page.tsx:528-560`).
14. **PaymentEventAudit trail** (`src/components/portal/payment-event-audit.tsx`).

### Desktop
1. **Atomic claim protocol + `skipped` back-off** (`JobOrchestrator.cs:146-157`, `ApiClient.cs:221-227`).
2. **SHA-256 integrity gate before any byte reaches a printer** (`JobOrchestrator.cs:194-203`).
3. **Crash-safe `pendingReport.json` outbox — replays the status report only, never reprints** (`JobOrchestrator.cs:377-419`).
4. **DPAPI (CurrentUser) token storage with fixed entropy** (`TokenStore.cs`).
5. **JSON serializer `DefaultIgnoreCondition=WhenWritingNull` + null-strip** (`ApiClient.cs:58-69,258-261`) — required because server Zod `.optional()` rejects explicit `null`.
6. **Ticket-based pairing** (`PairingViewModel.cs:30-107`).
7. **SumatraPDF `-print-to … -print-settings "<copies>x,color|monochrome,duplex,paper=A4" -silent -exit-when-done` + missing-binary banner** (`PrinterService.cs:84-165`).
8. **PC-first local storage** — keep job PDF locally, print from local copy, evict oldest-printed-first, **never evict unprinted** (`StorageService.cs`).
9. **Single-instance mutex + deep-link handoff** (`SingleInstance.cs`, `DeepLink.cs`).
10. **Tray-icon close-to-tray + global unhandled-exception handlers keep the process alive** (`MainWindow.xaml.cs`, `App.xaml.cs:21-38`).
11. **Never changes the OS default Windows printer** (`PrinterService.GetDefaultPrinter` reads only).
12. **Rolling 7-day logger with JWT-scrub, never throws** (`Log.cs`).
13. **Fault-tolerated service pattern** — every API/storage call returns a failure value instead of throwing; offline is a normal state.
14. **The no-auto-reprint invariant** (see §2.2 note).

### Mobile
1. **Secure auth pipeline** — `expo-secure-store`, single-flight `/auth/refresh` rotation, 401→refresh→replay-once (`core/src/auth.tsx`, `core/src/api-client.ts:132-139`).
2. **Envelope handling + ApiError taxonomy** (`OFFLINE`/`TIMEOUT`/`UNAUTHORIZED`/`isRetryable`).
3. **Data hooks with polling + stale-response discard via `seq` ref** (`core/src/hooks.ts`).
4. **INR paise-safe formatting** (`formatINR`, `formatINRCompact`, `formatMB`, `relativeTime`).
5. **Light/dark design tokens + ThemeProvider + system-scheme fallback** (steel-blue `#334E68` + violet `#5B4BC4`).
6. **5-tab bottom navigation** (Home/Orders/Queue/Devices/More).
7. **Order lifecycle actions** (Start/Mark-collected/Cancel hitting correct backend routes).
8. **Device management** (list + online/offline + storage telemetry + revoke).
9. **Queue live view** (priority/agent/held, 8 s poll).
10. **Subscription view + cancel + manage-billing deep-link**.
11. **Shared `@printelyx/core` as the single API-contract source**.
12. **The explicit "pair a Windows PC" no-direct-print contract** — the app must stay a monitor/control surface.

---

## 4. Prioritized implementation plan

Each item is sized to be independently executable and reversible. Items marked **[web-verifiable]** can be built and verified in this environment (lint + tsc + vitest + browser). Items marked **[needs-platform-CI]** require Windows or Android tooling to compile/verify and are specified with exact file references for execution under proper CI.

### Tier 1 — Correctness (do first)
- **[web-verifiable, DONE]** C1 — unify the "collected revenue" definition (analytics route).
- **[web-verifiable, DONE]** C2 — relabel file-count KPIs truthfully.
- **[web-verifiable]** C5 — surface the daily-report gross/collected/outstanding/cancelled distinction in the reports UI (fetch existing `/reports/daily` API).
- **[web-verifiable]** C3 — wire the activity timeline (`/orders/[id]/activity`) into the order-detail page.
- **[web-verifiable]** C8 — move orders/reports date filters to shop timezone.
- **[web-verifiable]** C6 — add server-backed pagination to the orders list (backend already returns `pagination.total`).
- **[web-verifiable]** B1 — port the fixed full-history analytics computation into `companion/shop-snapshot` so devices stop seeing capped-at-200 revenue.

### Tier 2 — Missing workflows
- **[web-verifiable]** C4 — add refund/cancel actions to the order-detail UI against the existing idempotent APIs.
- **[web-verifiable]** C10 — build a unified `/shop/notifications` alerts panel covering the missing categories (device-auth-expired, orders-waiting-too-long, storage-near-quota, subscription-near-expiry, quota-exhausted, failed-sync), each carrying what/when/impact/action/resolved.
- **[web-verifiable]** Dashboard KPI extension — monthly revenue, AOV, outstanding payments, pending/in-progress/completed/cancelled counts, active printers, printer errors (extend the analytics API response + render; all derivable from existing backend data).

### Tier 3 — Desktop console (needs Windows CI)
- **[needs-platform-CI]** D1 — implement `needs_review` reporting on timeout/crash-leftover claims (`JobOrchestrator.cs` + `PrinterService.cs`; preserve the no-auto-reprint invariant).
- **[needs-platform-CI]** D2 — token rotation + revocation self-discovery (`TokenStore.cs`, `JobOrchestrator.cs`).
- **[needs-platform-CI]** D5 — add Overview / Live Queue / Printers / Job Details / Diagnostics views (`Views/`, `ViewModels/`).
- **[needs-platform-CI]** D3/D4 — local SQLite durable queue + 3-attempt bounded completion reporting.

### Tier 4 — Android (needs Android CI)
- **[needs-platform-CI]** M1 — real push notification infrastructure (`expo-notifications` + backend push-token registration + a functioning delivery path).
- **[typecheckable, needs Android build]** M2 — fix orders pagination (api-client must merge `json.meta.pagination`).
- **[typecheckable, needs Android build]** M3 — fix secure file download (use the presigned `print-url` route or an authed filesystem fetch).
- **[typecheckable]** M4/M5/M6/M7/M8 — upsell-on-403, reports date picker, shop-profile toggles, offline banner, remove dead dep.

### Tier 5 — Schema / docs / CI
- **[web-verifiable]** B6 — retire/rewrite `docs/SYNC_PROTOCOL.md` and `docs/DATABASE_SCHEMA.md` (stale).
- **[needs migration]** B2 — paper/ink/toner supply model (only if printers report it; never fabricate).
- **[needs migration]** B3 — Staff/Role/Permission model + `/api/v1/shops/me/staff` API.
- **[needs Windows runner]** B8 — desktop integration tests.
- **[needs Android emulator]** B9 — mobile instrumentation tests.

---

## 5. Final assessment

| Surface | Verifiable in this environment? | State |
|---|---|---|
| Web dashboard | Yes (lint/tsc/vitest/browser) | Correctness fixes C1+C2 applied and verified; Tier 1–2 items planned and web-verifiable |
| Desktop client | No (no .NET/Windows toolchain) | Reliability gaps (D1–D6) specified with exact file:line references for Windows CI execution |
| Android app | Partial (typecheck only; no emulator) | Defects M1–M8 specified with exact file:line references; M2/M3 typecheckable, full verification needs Android build |
| Backend/schema | Partial (web routes verifiable; migrations need care) | B1 web-verifiable; B2/B3 need migrations; sync + contracts are strong |

The platform's backend, sync, and security foundations are sound and must be preserved. The highest-leverage work is the web-dashboard correctness + missing-workflow tier (Tier 1–2), all of which is verifiable here. The desktop `needs_review` gap (D1) is the single most important reliability item and requires Windows CI. The Android notification gap (M1) requires a real notification infrastructure and Android build verification. None of these should be shipped unverified.
