# Shopkeeper Data Ownership Model

**Repository:** `Arjunyadavsoma/printshop-saas` · **HEAD at authoring:** `ee18f4e`
**Status:** AS-IS ownership (verified by inspection) + the explicit boundaries the spec (Phase 5) requires. Every claim cites a file or schema model.

The Printelyx shopkeeper platform is **server-authoritative**. Ownership is split across three tiers — Cloud, PrintEXE (desktop), and Android (mobile) — with strict boundaries so each tier can be developed, deployed, and recovered independently without corrupting the other. This document is the canonical ownership contract; conflicts with older docs (`docs/SYNC_PROTOCOL.md` is stale and marked for retirement — see B6) are resolved in favor of this document and the code.

---

## 1. Ownership matrix

| Data | Cloud owns | Desktop (PrintEXE) owns | Mobile (Android) owns |
|---|---|---|---|
| Accounts & authentication | ✅ `User`, JWT minting, `/auth/*`, role strings | ❌ | ❌ |
| Shop information | ✅ `Shop` (identity, location, hours, payment, toggles, `syncRev`) | ❌ (cached read-only) | ❌ (cached read-only) |
| Roles & permissions | ✅ `User.role` (loose string today; Staff model TBD — B3) | ❌ | ❌ |
| Orders (lifecycle) | ✅ `Order` + full status machine — authoritative | ❌ (claim/complete/fail **reports** state; never owns it) | ❌ (Start/complete/cancel **requests** state; never owns it) |
| Payments | ✅ `Payment`, `PaymentAttempt`, `PaymentEvent`, `Refund`, webhook dedup | ❌ | ❌ |
| Subscriptions & quotas | ✅ `ShopSubscription`, `Plan`/`PlanVersion`/`PlanPrice`, entitlements | ❌ | ❌ |
| Device registry | ✅ `PrintAgent` (tokenHash, rotation, revocation, presence, storage telemetry), `PairingTicket`, `DeviceCommand` | ❌ (receives commands; reports status) | ❌ |
| Authoritative job lifecycle | ✅ `PrintJob` (status incl. `needs_review`, `claimedByAgentId`, `claimLeaseExpiresAt`, `version`, `idempotencyKey`, `attempts`) | ❌ (claims/reports; the row is the cloud's) | ❌ |
| Business analytics | ✅ computed server-side (`/shops/me/analytics`, `/reports/daily`, `/admin/analytics`) | ❌ | ❌ (renders server numbers) |
| Sync events | ✅ `SyncEvent` (transactional outbox, monotonic `rev`), `DeviceSyncState` | ❌ (consumes deltas) | ❌ |
| Notifications | ✅ `Notification` (kind, payload, readAt) | ❌ | push-token registration state (TBD — M1) |
| Local printer configuration | ❌ | ✅ `config.json` (selected printer, API base, device name, storage quota/retention, mini-server port/LAN) | ❌ |
| Printer discovery | ❌ | ✅ `PrinterService.GetInstalledPrinters` (System.Drawing.Printing) | ❌ |
| Physical print execution | ❌ | ✅ SumatraPDF `-print-to`; SHA-256 verify; local-store-then-print | ❌ (explicitly no direct print) |
| Local queue persistence | ❌ | ✅ JSON files today (`history.json`, `storage/index.json`, `pendingReport.json`); TO-BE SQLite (D3) | ❌ |
| Local printer observations | ❌ | ✅ `/stats` (mini-server), HistoryStore, StatsViewModel | ❌ |
| Local diagnostics | ❌ | ✅ rolling logs (`Log.cs`, 7-day, JWT-scrub), `/health`, `/stats` | ❌ |
| Mobile presentation | ❌ | ❌ | ✅ screen state, form state, navigation |
| User interactions | ❌ | ❌ | ✅ taps, gesture, form input → mapped to backend API calls |
| Push notification state | ❌ | ❌ | ✅ (TO-BE — `expo-notifications` token + handler; M1) |
| Locally cached read-only data | ❌ | ✅ (synced snapshot, provisional until confirmed) | ✅ (polling cache, stale-response discard via `seq` ref) |

---

## 2. Cloud ownership — authoritative state

The cloud (Next.js SaaS + Postgres) is the **single source of truth** for every business-critical fact. No client may mutate authoritative state without going through a server API that enforces auth, tenant isolation, idempotency, and valid state transitions.

### 2.1 What the cloud owns (and why)
- **Accounts/auth** — JWT minting, refresh-token rotation (`/auth/refresh`), device-token minting (`/companion/pair` → v2 HMAC hash). Clients never see plaintext tokens beyond their own.
- **Shop information** — `Shop.syncRev` is the monotonic counter the transactional outbox uses for delta sync; it is cloud-owned and incremented via conditional `UPDATE WHERE syncRev = expected` + bounded retry (`src/lib/sync/outbox.ts`). A client cannot bump it.
- **Order lifecycle** — the `Order.status` machine (`awaiting_payment → payment_submitted → paid → queued → printing → partially_printed → ready → collected → paid_on_pickup`; exits `cancelled/failed/expired`; `refunded`) transitions are server-validated. The shopkeeper "Start" button is a *request* (`POST /shops/me/orders/{id}/start`); the server decides whether the transition is legal.
- **Payments** — `paidAt` + `paymentTxnId` are set only by an authorized shopkeeper or a verified webhook. A customer-submitted UTR is **never** auto-paid. Webhook dedup is 4-layer.
- **Subscriptions/quotas** — entitlements are JSON in `Plan.entitlementsJson`, enforced server-side via `requireEntitlement`; the client cannot unlock a gated feature by editing local state.
- **Device registry** — `PrintAgent.tokenHash` (v2 HMAC with `DEVICE_TOKEN_PEPPER`), `prevTokenHash` + `tokenRotatedAt` (10-min rotation overlap), `isEnabled`, `isOnline`, `lastSeenAt`, presence diagnostics, storage telemetry. Revocation = `DELETE /shops/me/devices/{id}` → row gone → token invalid immediately → queued jobs requeued → realtime `device.revoked`.
- **Authoritative job lifecycle** — `PrintJob` carries `claimedByAgentId`, `claimLeaseExpiresAt`, `version` (optimistic concurrency), `idempotencyKey` (`@unique`), `attempts`, `lastError`. The atomic claim is a server-side conditional `UPDATE WHERE status='queued'` — first-device-wins, losers get `{skipped:true,reason}`.
- **Business analytics** — revenue, status mix, peak hours, daily trends, daily reconciliation. Computed server-side (timezone-correct). The cloud owns the *definition* of "collected revenue" (the `COLLECTED_STATUSES` set — see `SHOPKEEPER-EXPERIENCE-AUDIT.md` C1).

### 2.2 Sync events (transactional outbox — Gen-2)
- `appendSyncEvent()` joins the caller's transaction (`inTransaction()` check) — **state change and sync event commit atomically** (A18 invariant). No event is published for an uncommitted state change; no state change is silently unsynced.
- `Shop.syncRev` is per-shop monotonic; the conditional UPDATE + in-process mutex + bounded retry makes it race-safe across serverless instances.
- `getEventsSince(cursor)` returns `deltaSafe:false` when the cursor predates the 7-day retention window (pruned events) or exceeds the current rev — the caller falls back to a full snapshot. The newest event per shop is never pruned (anchor for gap detection).
- Event kinds: `order.updated`, `order.deleted`, `job.updated`, `job.deleted`, `shop.updated`, `subscription.updated`, `printer.config_changed`.

---

## 3. PrintEXE (desktop) ownership — local execution & observation

The desktop client owns **only** what happens on the shop's PC: printer configuration, printer discovery, physical print execution, local queue persistence, local observations, and local diagnostics. It **reports** state to the cloud; it does not own authoritative state.

### 3.1 What the desktop owns
- **Local printer configuration** — selected printer name (stored in `config.json`, passed to Sumatra's `-print-to`), API base URL, device name, storage quota/retention, mini-server port + LAN toggle, start-with-Windows, notifications toggle. The cloud never selects the user's printer. **The desktop never changes the OS default Windows printer** (`PrinterService.GetDefaultPrinter` reads `IsDefaultPrinter` only — preserve).
- **Printer discovery** — `PrinterService.GetInstalledPrinters` enumerates installed printers via `System.Drawing.Printing`. The cloud does not know which printers are installed until the desktop reports them.
- **Physical print execution** — SumatraPDF invocation (`-print-to … -print-settings "<copies>x,color|monochrome,duplex,paper=A4" -silent -exit-when-done`), SHA-256 integrity gate before any byte reaches a printer, 5-min bounded wait, exit-code outcome. This is **irreversible** — once paper leaves a printer, it cannot be un-printed, which is why the uncertain-outcome rule exists.
- **Local queue persistence** — today JSON files (`history.json`, `storage/index.json`, `pendingReport.json`). TO-BE: SQLite with `ON CONFLICT DO NOTHING` dedup (D3). The `pendingReport.json` outbox replays the **status report** once on next start — it **never re-fetches or re-executes the job** (the no-reprint property).
- **Local printer observations** — `/stats` (mini-server `HttpListener` :8751): agent name, online, paused, storage (used/fileCount/quota/freeDisk/retention/evicted/rootPath), job totals + success rate. `/health`: online/paused/storage summary. These are observations the cloud may request, not authoritative state.
- **Local diagnostics** — rolling 7-day logs (JWT-scrubbed), app version, OS info (Settings). TO-BE: in-app Diagnostics view + diagnostic report export with redaction (D5).

### 3.2 What the desktop reports to the cloud (and how)
- **Heartbeat** (15 s): presence + storage telemetry (`storageUsedMb`, `storageFileCount`, `storageQuotaMb`, `storageFreeDiskMb`, `storageReportedAt`). The cloud persists these on `PrintAgent`; they are observations, not authoritative configuration.
- **Job status** (`POST /agents/jobs/{id}/status`): atomic claim (`status=printing`), then `completed` / `failed` / **`needs_review`** (the last is the TO-BE gap D1 — the desktop must report `needs_review` when the physical outcome is uncertain: timeout, crash-leftover, ambiguous recovery). The cloud owns the resulting `PrintJob.status` row.
- **Command acks** (`POST /companion/commands/{id}/result`): `accepted` → `succeeded`/`failed`/`outcome_unknown`. The cloud owns `DeviceCommand.status`.

### 3.3 What the desktop must NOT do
- Auto-reprint a job whose physical outcome is uncertain (the no-auto-reprint invariant — currently satisfied; preserve).
- Change the OS default printer.
- Mutate order/payment/subscription state directly (only via server API calls).
- Persist the plaintext device token to disk (DPAPI CurrentUser, fixed entropy — preserve).
- Send explicit `null` JSON fields (server Zod `.optional()` rejects them — `DefaultIgnoreCondition=WhenWritingNull` + null-strip; preserve).

---

## 4. Android (mobile) ownership — presentation & interaction

The mobile app owns **only** mobile presentation, user interactions, push notification state (TO-BE), and locally cached read-only data. It is a **monitor and control surface**, not an execution surface.

### 4.1 What the mobile owns
- **Mobile presentation** — screen state, form state, navigation, theme (light/dark tokens), bottom-nav structure. The app decides how to render server data; it does not invent data.
- **User interactions** — taps/gestures/forms mapped to backend API calls (Start/Mark-collected/Cancel/revoke/toggle). Every interaction is a *request* the server validates.
- **Push notification state** (TO-BE, M1) — `expo-notifications` push token + handler + local notification preferences. The token is registered with the cloud; the cloud decides what to push.
- **Locally cached read-only data** — polling cache with stale-response discard via the `seq` ref in `useApi`/`usePaginated`/`useMutation`. The cache is provisional; the server is authoritative. The app should render stale cache during offline windows (TO-BE — M7, `NetInfo` + stale-cache display).

### 4.2 What the mobile must NOT do
- **Promise or attempt direct physical printing.** The app explicitly directs the shopkeeper to "Pair a Windows PC from the shop dashboard to enable automatic printing" (`DevicesScreen.tsx:48`). Physical printing is the desktop's responsibility. This discipline must be preserved — no IPP/USB/native-print code.
- Mutate authoritative state directly (only via server API calls through `@printelyx/core`'s api-client).
- Store tokens in AsyncStorage (must use `expo-secure-store` / Android Keystore — preserve).
- Fabricate metrics — every number renders server data; unavailable signals show "—"/error/empty, never a guess.

### 4.3 The `@printelyx/core` shared package
- Single API-contract source: types mirror the backend (`ShopProfile`, `Order`, `AnalyticsResponse`, `DailyReport`, `Device`, `QueueTask`, `SubscriptionView`); both apps import from one package.
- api-client: unwraps the `{success,data}`/`{success:false,error}` envelope, injects `Bearer`, 401 → single-flight `/auth/refresh` rotation + replay once, `OFFLINE`/`TIMEOUT` ApiError codes.
- INR paise-safe formatting (`formatINR`, `formatINRCompact`).

---

## 5. Synchronization requirements (spec §Phase 5) — compliance status

| Requirement | Status | Evidence |
|---|---|---|
| No manual pairing codes when account-based linking can handle it | ✅ Account-based: shopkeeper generates a single-use ticket in the web dashboard; the desktop consumes it via `printelyx://` deep link or 64-char ticket | `PairingViewModel.cs`, `devices/page.tsx` |
| Secure device linking | ✅ Ticket hash (SHA-256), 5-min TTL, single-use, atomic consume | `PairingTicket` model, `pair/route.ts` |
| Token rotation | ✅ Backend (`/companion/token/rotate`, 10-min overlap, read-only during overlap); ❌ Desktop does not rotate (D2) | `PrintAgent.prevTokenHash`/`tokenRotatedAt`; `TokenStore.cs` |
| Revocation | ✅ Backend (`DELETE /shops/me/devices/{id}` → token invalid immediately, jobs requeued, realtime `device.revoked`); ❌ Desktop does not self-discover revocation (D2) | `devices/[id]/route.ts` |
| Re-linking | ✅ Desktop Unlink clears token → restarts into Pairing | `SettingsViewModel.cs:84-104` |
| Heartbeats | ✅ 15 s, carries storage telemetry | `JobOrchestrator.cs:58-66`, `heartbeat/route.ts` |
| Conflict handling | ✅ Atomic claim (conditional UPDATE, `skipped` back-off); transactional outbox monotonic rev; server-authoritative ("server wins") | `outbox.ts`, `jobs/[id]/status/route.ts` |
| Retry with backoff | ✅ Poll loops swallow exceptions and retry on cadence (3 s jobs / 10 s commands / 15 s heartbeat); mobile 401→refresh→replay-once | `JobOrchestrator.cs`, `api-client.ts:132-139` |
| Offline recovery | ✅ `pendingReport.json` bridges status reports across offline windows; mobile polling resumes | `JobOrchestrator.cs:377-419` |
| Duplicate-event prevention | ✅ `PrintJob.idempotencyKey @unique`; `PaymentEvent @@unique([provider,eventId])`; job-status cache dedup `(taskId,attempt,status)` 24 h; atomic claim | schema, `jobs/[id]/status/route.ts` |
| Consistent timestamps | ✅ Timezone-correct bucketing (shop tz via `Intl.DateTimeFormat`); ⚠️ orders/reports UI uses browser-local (C8) | analytics/daily-report routes; `orders/page.tsx:203` |
| Explicit synchronization state | ✅ `DeviceSyncState` (Gen-1), `SyncEvent` rev (Gen-2), `deltaSafe` flag, `Deprecation`/`Sunset` headers on Gen-1; ⚠️ no shop-facing sync-status UI | `outbox.ts`, `sync/pull/route.ts` |

---

## 6. Conflict resolution policy

**Server wins.** The cloud is authoritative; client local data is provisional until the server confirms it. Specifically:

- **Order/job state conflicts** — resolved by server-validated state transitions + atomic conditional UPDATE. A client's claim only succeeds if the row is still `queued`; otherwise `skipped`. A client's status report only transitions legally.
- **Sync cursor conflicts** — the transactional outbox's monotonic `rev` is race-safe (conditional UPDATE + bounded retry). If a client's cursor is stale beyond the 7-day retention window, `deltaSafe:false` forces a full snapshot — no silent data loss.
- **Token rotation conflicts** — during the 10-min overlap, the old token is read-only (heartbeat, jobs/pending, sync pull/status); state-mutating calls require the current token (`403 TOKEN_OVERLAP_READ_ONLY`). This prevents a revoked-then-rotated token from mutating state.
- **Payment conflicts** — webhook dedup (4-layer) + `paymentTxnId @unique` + race-safe transition + unique-constraint catch. A replayed webhook is absorbed, not double-counted.
- **Physical-print conflicts** — there is no conflict resolution that reprints. An uncertain physical outcome parks as `needs_review` for operator resolution (TO-BE D1 on desktop). **The server never claims success for an uncertain job.**

---

## 7. What must NOT cross ownership boundaries

1. The cloud must not select the user's printer, change the OS default printer, or assume a printer's supplies are known (B2 — only model supplies if printers report them).
2. The desktop must not mutate order/payment/subscription state except via server API calls; must not auto-reprint uncertain outcomes; must not persist plaintext tokens.
3. The mobile app must not attempt direct physical printing; must not store tokens outside the Android Keystore; must not fabricate metrics.
4. No tier may label order value as collected revenue, or gross as net (see `SHOPKEEPER-EXPERIENCE-AUDIT.md` C1/C5 — the `COLLECTED_STATUSES` definition is the cloud's authoritative "collected" boundary).
5. No tier may surface paper/ink/toner levels unless the printer actually reports them (`Printer` schema has no supply fields today — B2).

---

## 8. References
- `SHOPKEEPER-EXPERIENCE-AUDIT.md` — defect table + preserve list.
- `SHOPKEEPER-SYSTEM-ARCHITECTURE.md` — topology + data flow.
- `prisma/schema.prisma` — `Shop`, `Order`, `PrintJob`, `PrintAgent`, `Printer`, `SyncEvent`, `PairingTicket`, `DeviceCommand`, `Payment`, `Refund`.
- `src/lib/sync/outbox.ts` — transactional outbox.
- `docs/integration/COMPANION_V1_CONTRACT.md` (v1.3) — device API SSOT.
- `mobile-apps/packages/core/src/api-client.ts`, `auth.tsx` — mobile auth + envelope.
