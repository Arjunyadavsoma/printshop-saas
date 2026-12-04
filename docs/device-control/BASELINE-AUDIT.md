# Phase 0 — Repository and Production Baseline Audit

**Program:** PRINTELYX — Unified Multi-Device Control, Windows Print Agent, Printer Management, Synchronization and Production Release
**Phase:** 0 (baseline audit — no production changes made in this phase)
**Audit date:** 2026-12-02
**Auditor:** automated engineering pass (both repositories inspected independently; every claim below cites a file, route, model or workflow verified in source)

---

## 1. Repository SHAs and git state

### SaaS — `Arjunyadavsoma/printshop-saas`

| Item | Value | Evidence |
|---|---|---|
| Remote main HEAD | `94e9192` — `docs(device-linking): complete the program documentation set — post-merge consolidation` | `git log origin/main -1` |
| Feature branch (this program) | `feat/unified-device-control` — branched from `origin/main` | local |
| Previous program branch | `feat/device-linking` @ `b249a8c` (5 commits ahead of pre-merge main; tree identical to squash `8ab9f19`) | `git diff 8ab9f19 feat/device-linking` → empty |
| PR #23 | **MERGED** 2026-12-01T21:48:00Z — "Device linking: authenticated account login → explicit Device Link (Phases 0–8)" | GitHub API |
| CI (ci.yml) on main HEAD | run `46758455343` — **success** (2026-12-01T22:19:19Z) | GitHub Actions API |
| Local working tree (main) | clean, but local main (`5478979`) diverged from `origin/main` (`94e9192`) by one commit each; the only tree difference is `upload/Pasted Content_1796198597896.txt` (2436 lines, remote deleted it). **Preserved untouched**; this program branches from `origin/main`. | `git diff 5478979 94e9192 --stat` |
| Scheduled cron workflow | `cleanup-cron.yml` run #141 on main: **failure** (2026-12-02T09:27Z) — needs triage; main CI is green so this is a scheduled-job-specific failure | GitHub Actions API |

### PrintEXE — `Arjunyadavsoma/PrintEXE`

| Item | Value | Evidence |
|---|---|---|
| Remote main HEAD | `4503e1c` — `docs(device-linking): align with canonical doc renames + complete the index` | `git log origin/main -1` |
| Feature branch (this program) | `feat/unified-device-control` — branched from `origin/main` | local |
| PR #4 | **MERGED** 2026-12-01T21:48:16Z — "Device linking: authenticated account login → explicit Device Link (Windows side, Phases 0–8)" (squash `6fd6cc1`) | GitHub API |
| CI (build-windows.yml) on main HEAD | run `46758559951` — **success** (2026-12-01T22:19:55Z) | GitHub Actions API |
| Working tree | clean | `git status` |
| Tags | latest `v1.0.1`; release `v1.0.1` published 2026-12-01 with `PrintEXE-v1.0.1-win-x64.zip` + SHA256SUMS (self-contained win-x64, **portable zip — not MSI**) | GitHub Releases API |

### Production

| Check | Result |
|---|---|
| `GET https://printelyx.cc.cd/api/v1/ready` | **200** — `{"ready":true,"checks":[{"name":"database","provider":"prisma","healthy":true,"latencyMs":65},{"name":"storage","provider":"supabase","healthy":true,"latencyMs":170}]}` (2026-12-02) |
| `GET /api/v1/health` | **200** |

---

## 2. Actual framework versions

**SaaS:** Next.js `^16.1.1` (App Router), React `^19.0.0`, TypeScript, Prisma `^6.11.1` (PostgreSQL via Supabase), zod `^4.0.2`, socket.io `^4.8.4` (server relay) + `socket.io-client` `^4.8.4`, Vitest + Playwright. Monorepo packages: `@platform/core`, `@platform/adapters`, `@platform/utils` (pnpm workspace under `packages/`).

**PrintEXE:** .NET 10 (`net10.0;net10.0-windows` multi-target, `WINDOWS` define), WPF + CommunityToolkit.Mvvm, Serilog, xUnit, WiX v5 (MSI), SQLCipher, SumatraPDF, Capacitor 6 shell exists in the **SaaS** repo (`android-app/`).

---

## 3. Existing device flow (account → agent identity → credential)

Verified end-to-end in source. Architecture: **bearer device tokens, HMAC-SHA256 peppered hashes, asymmetric keys NOT used.**

1. **Account auth:** `POST /api/v1/auth/login` (email+password, PBKDF2 600k iters, rate-limit 20/min) → `{accessToken (JWT HS256, iss/aud 'printshop-saas', TTL 900s), refreshToken (single-use rotating, TTL 30d, DB-backed store)}` (`src/app/api/v1/auth/login/route.ts`, `src/lib/auth/jwt-auth.adapter.ts`, `src/lib/auth/refresh-token-store.ts`). Client stores in localStorage with auto-refresh-on-401 (`src/components/portal/auth-context.tsx`).
2. **Device registration:** `POST /api/v1/agents/register` — `withAuth` (account JWT). Server resolves shop server-side, dedupes on `machineId` (409 `DEVICE_ALREADY_LINKED`), enforces `multi_device` entitlement (pre-check + post-insert TOCTOU backstop), mints 256-bit CSPRNG token, stores only `v2:` HMAC hash (`src/lib/api/device-token.ts`), audits `device.registered`. Rate limit 10/h/IP.
3. **Device auth:** `withDeviceAuth` (`src/lib/api/with-auth.ts:234-332`) — v2-then-legacy hash lookup, `prevTokenHash` fallback within 10-min overlap (read-only allowlist: `/companion/token/rotate`, `/agents/heartbeat`, `/agents/jobs/pending`, `/companion/commands:GET`, `/sync/pull`, `/sync/status`), stable error codes `DEVICE_TOKEN_MISSING|DEVICE_TOKEN_INVALID|DEVICE_DISABLED|TOKEN_OVERLAP_READ_ONLY`, per-agent-per-path rate limit 150/min, presence refresh on every call.
4. **Rotation:** `POST /api/v1/companion/token/rotate` — optimistic-lock rotation, 10-min overlap, audit `device.token_rotated`. Dashboard-initiated: `POST /shops/me/devices/:id/rotate-token`.
5. **Pairing-ticket alternative (deep-link):** `POST /companion/pairing/begin` (account) → single-use 32-byte ticket, 5-min TTL → `POST /companion/pair` (unauthenticated, ticket is the auth).
6. **Dashboard management:** `GET /shops/me/agents`, `GET /shops/me/devices`, `GET/PATCH/DELETE /shops/me/devices/:deviceId` (rename/enable/disable/revoke; DELETE requeues jobs, deletes commands, publishes `agent.revoked`), `POST /shops/me/devices/:deviceId/commands`.
7. **Presence tiers:** fresh <45s / stale <5min / offline (server clock, `agents/me/route.ts:7-13`); stale-device sweep at 90s without heartbeat (`src/lib/queue/claim-service.ts` `reconcileStaleDevices`, run at instance startup + cleanup cron).
8. **PrintEXE side:** DPAPI (`CurrentUser`) encrypted bundle at `%LocalAppData%\PrintShop\Companion\Security\device.dat` (session + device token + machineId GUID, atomic write + `.bak` + round-trip verify — `src/PrintShopCompanion.Infrastructure/Storage/DeviceTokenStore.cs`); `LinkingService.LinkAsync/RelinkAsync/UnlinkAsync` with `LinkOutcome` matrix; 10-state `DeviceLinkState` (`SignedOut, Authenticating, AuthenticatedUnlinked, LinkingDevice, Linked, Reconnecting, SessionExpired, DeviceRejected, DeviceDisabled, NetworkUnavailable`); single-flight refresh + confirmed-401 revocation (`HttpShopBackend.RefreshCoreAsync`); circuit breakers route 401/403 from heartbeat/poller/socket.

**Migration/identity notes:** no public key, no key algorithm, no `publicKey`/`keyVersion` columns — device identity model is a **secret bearer token**, rotated through authenticated rotation flows only. The prior program's ADR-001 (`docs/device-linking/ADR-001-DEVICE-IDENTITY.md`) selected this model after comparing against asymmetric options; Phase 1 of THIS program will re-evaluate that decision against the new requirements (see §12).

---

## 4. Existing printer flow

- **Models:** `Printer` (`prisma/schema.prisma:689-717` — shopId, agentId?, systemName `@@unique([shopId, systemName])`, displayName, supportsColor/Duplex, paperSizes JSON, status ONLINE|OFFLINE|PAUSED|ERROR, enabled, printerUuid?) and `PrinterPath` (L722-739 — `kind WINDOWS_QUEUE|LAN_IPP|RAW9100`, uri, `@@unique([printerId, agentId, kind])`).
- **Agent push:** `POST /api/v1/shop/printers/sync` (`withDeviceAuth`) — upsert by `printerUuid` then `(shopId, systemName)`; reconciles paths (never auto-expires); aggregates status; publishes `printer.status`; audits `printer.sync`. PrintEXE pushes on startup, spooler change (5s debounce), `refresh_printers` command, and every 5 min (`PrinterSyncService`).
- **Discovery (Windows):** `WindowsPrinterService` via `System.Printing` (`LocalPrintServer.GetPrintQueues`) + `GetPrintCapabilities()` → paper sizes, duplex, color, status mapping; `PrinterInventoryMapper` normalizes to wire contract (≤50 printers, ISOA4→a4, `Paths:[{kind:"WINDOWS_QUEUE",uri:"windows:..."}]`).
- **Dashboard:** `/shop/devices` page (1606 lines) — device cards, single heartbeat `printerName` string, per-device detail drawer (GET `/shops/me/devices/:deviceId` returns connected printers), 7-type command palette. **No standalone printer-inventory page; no `GET /shop/printers` list route; no printer create/delete routes; no per-printer commands.**
- **Dispatch routing:** dispatcher gate (`src/lib/dispatch/dispatcher-gate.ts:80-227`) — AUTO jobs route to a printer only if it has a live WINDOWS_QUEUE path from an online enabled PC agent.

---

## 5. Existing job flow (physical-print safety)

- **PrintJob model** (`prisma/schema.prisma:309-363`): task columns (kind, sourcePages, taskPdfStorageKey/Sha256, copies, colorMode, paperSize, duplex…), `idempotencyKey @unique`, queue-v2 columns (priority, fractional position, isHeld, executorMode, **claimedByAgentId, claimLeaseExpiresAt, version** optimistic concurrency, lastExecutorKind).
- **Creation:** planner path `buildTasksForOrder()` (PAID/QUEUED → per-file tasks with imposed PDFs, printer chosen from enabled Printers) or legacy file dispatch (`print.service.ts:75` realtime `job.dispatch`).
- **Claim/lease:** `POST /agents/jobs/:id/claim` — atomic conditional UPDATE on `version`; 60s lease; response carries `claimVersion` (stale-report rejection). `renew` (60s), `release` (only active states), `status` (idempotent on `(taskId, attempt, status)`; publishes `job.*`; marks order ready when all files complete).
- **Safety invariants (verified):** lease expiry in dispatched/printing → **`uncertain`, never auto-requeued** (`checkLeaseExpiry`); operator resolution endpoint `POST /shops/me/jobs/:id/resolve` (completed|failed, race-protected, audited); `cancel_job` command restricted to pre-spooler states; `needs_review` on uncertain spooler outcomes; duplicate protection via idempotencyKey + status cache + SHA-256 pre-print verification (`pdfSha256` in pending response, B-010).
- **PrintEXE execution:** `JobProcessor` — SQLCipher-encrypted local queue (`SqliteJobQueue`, schema v3, `ReplayInFlightAsync` crash recovery), PDF inspection, download with checksum/disk guards, atomic `printing` status claim, then `SumatraPdfPrinter` (primary, `-print-stat` spooler confirmation, 5-min deadline → `SpoolerOutcomeUncertainException`) or `RawGdiPrinter` (PDFium rasterize + GDI/raw ESC/POS); `SpoolerOutcomeTracker` tri-state; uncertain jobs park as `UncertainSpooled`/`OutcomeUnknown` and are **never auto-retried**; `FileRetentionManager` deletes terminal PDFs after 60 min.

---

## 6. Existing real-time infrastructure

- **Relay mini-service** (`mini-services/realtime-service/index.ts`, bun, ports 3003 Socket.IO / 3004 HTTP `/emit`): shop rooms (`shop:<shopId>`) joined after `auth` event with shop access JWT verified at HTTP-API strictness (`src/lib/realtime/relay-auth.ts`); order rooms via 128-bit order tokens; kick/reinstate on `agent.revoked|device.revoked|device.disabled` / `device.enabled` (in-memory revocation list, TTL 30min > 15min agent JWT).
- **Publish path:** `getContainer().realtime.publish()` → `SocketIoRelayRealtimeAdapter` POSTs `REALTIME_EMIT_URL` (`packages/adapters/src/realtime/socketio-relay.adapter.ts`).
- **CRITICAL CONFIG GAP:** `vercel.json` pins production `REALTIME_PROVIDER=memory` — **on Vercel all realtime publishes are in-process no-ops** (no cross-instance relay). Dashboards fall back to 30s polling; command delivery is poll-only in production; relay-side kick events never fire in production. The relay topology only works in the self-hosted `render.yaml`/Caddy deployment (which is NOT the primary production).
- **PrintEXE client:** `SocketIoRealtimeClient` → `https://printelyx.cc.cd/?XTransformPort=3003`, device JWT exchanged via `POST /agents/token`; handles `job.dispatch`, `device.command.issued` (nudges `CommandPoller`), `agent.revoked`, kick events; exponential backoff 500ms→30s; `HttpFallbackPoller` (2-3s) as REST fallback.

---

## 7. Existing command system (remote control)

- **Model:** `DeviceCommand` — `commandType`, payload ≤16KB, status `requested|delivered|accepted|executing|succeeded|failed|outcome_unknown|expired|cancelled|rejected`, `idempotencyKey @unique`, `expiresAt` (5-min TTL), `initiatedBy`.
- **Dashboard issue:** `POST /shops/me/devices/:id/commands` — allowlist `refresh_printers, pause, resume, cancel_job, retry_job, test_print, diagnostics` (`src/app/api/v1/shops/me/devices/[deviceId]/commands/route.ts:26-34`); disabled device refused; realtime nudge `device.command.issued` (advisory only — delivery is poll-based).
- **Agent pull/report:** `GET /companion/commands` (flips requested→delivered), `POST /companion/commands` (terminal-state protection: identical replay absorbed, different-status skipped).
- **Server-issued:** `pullback_job` (mobile → PC handoff, NOT in shopkeeper allowlist).
- **PrintEXE execution:** `CommandPoller` (2-3s) + `DurableCommandStore` (crash-safe: 'executing' at crash → `outcome_unknown`, never re-executed) + `CommandExecutor` (7-type allowlist, expiry, 64KiB cap, `authorizedBy` required for `test_print`, retry-safety classification).
- **Gaps vs. target:** no `GetDeviceStatus`/`GetPrinterInventory`/`GetQueueSummary` read commands; no `RenameDevice`/`RenamePrinter`/`SetDefaultPrinter`/`EnablePrinterForPrintelyx`/`ApplyPrinterConfiguration`/`RefreshPrinterDiscovery` config commands; no `PauseNewJobAcceptance`/`RestartCloudConnection`/`RequestSafeSync`/`RequestApplicationRestart` processing commands; no command cancellation route; delivery latency in production = poll interval (no working realtime nudge on Vercel).

---

## 8. Sync infrastructure

- **Transactional outbox:** `src/lib/sync/outbox.ts` — per-shop monotonic `rev` from `Shop.syncRev` (optimistic UPDATE + in-process mutex), `SyncEvent` rows in the same tx as mutations; kinds `order.updated|deleted, job.updated|deleted, shop.updated`; 7-day retention with prune-safe gap detection (`deltaSafe`).
- **Snapshot/delta:** `GET /companion/shop-snapshot?cursor=R` (withDeviceAuth) — delta from outbox, full snapshot on unsafe cursor; heartbeat `syncHint{cursor,dirty}` nudges delta pulls.
- **Second sync system:** `GET /sync/pull?cursor=` (ISO-timestamp) + `POST /sync/push` (Customer entity only, bidirectional, LWW conflict detection) + `GET /sync/status` — **two coexisting cursor designs** (consolidation risk).
- **PrintEXE `SyncEngine`:** 15s loop; account session → push `SqlitePendingOpsQueue` (5-attempt cap) + pull full snapshots; session-less → device-authed read-only snapshot. **No cursor/delta use client-side — full snapshot every 15s.**

---

## 9. Incident checks (§3.3 of the program brief)

### Incident A — `DEVICE_TOKEN_INVALID` / "Unknown device token" (heartbeat 401)
**Root-caused and remediated at code level** — `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`:
- RC1 (FIXED, SaaS `56fdd95`): refresh-token replay guard was per-instance cache on serverless → moved to DB (`RefreshToken` table, `DbRefreshTokenStore`, atomic consume).
- RC2 (data condition, OPEN): token hash matched no PrintAgent row — dashboard deletion, pepper change, or rotation grace expiry. **Cannot be distinguished from code; requires production DB read (gated, not performed in Phase 0).**
- RC3 (FIXED, PrintEXE `e4c3456`): no single-flight refresh + misleading session death → single-flight keyed by token; confirmed-401-only revocation.
- Server-side rejection categories now logged (`unknown-token|device-disabled|token-overlap-read-only`) without token material.

### Incident B — Relink `InvalidOperationException: Not signed in` (`HttpShopBackend.EnsureAuthenticated` → `RegisterDeviceForLinkAsync`)
**FIXED** — `LinkingService` maps dead sessions to `LinkOutcome.SessionExpired` with explicit "sign in again, then link" guidance; `RelinkAsync` verifies the old token is server-side dead before replacing; single-flight refresh prevents spurious session death; session and device credentials are independently persisted (merge semantics, never cross-wiped). Regression tests: `LinkingServiceTests.cs` (link/relink/unlink matrix vs `FakeLinkServer`), `RefreshSingleFlightTests.cs`.

### Incident C — Background services starting while device is rejected
**PARTIALLY FIXED — residual by-design leak.** Cloud services (heartbeat/command-poll/Socket.IO) start only when `Linked` (`App.xaml.cs:515`) and stop via 401/403 breakers. BUT `StartLocalPipelineAsync` deliberately starts `JobProcessor`, `PrinterSyncService`, `SyncEngine`, `FileRetentionManager` regardless of link state ("local queue is the local authority"), and after a rejection the lazy disk-restore makes `IsAuthenticated` true, so `PrinterSyncService` retries 401s every 5 min and `SyncEngine` retries the device snapshot every 15s (logged, surfaced, but not breaker-gated). Local-only operation is correct per product requirements; the un-gated cloud retries are the defect to close in this program.

### Incident D — Version discrepancy (runtime `0.0.326.0` vs release `v1.0.1`)
**MECHANISM CONFIRMED, PARTIALLY FIXED.** `build-windows.yml` sets `BUILD_VERSION` from the git tag on `v*` tags; **non-tag refs get `0.0.<run_number>`** → `0.0.326.0` = CI run #326 from a non-tag ref. `Directory.Build.props` defaults to `1.0.2` locally; `AssemblyVersion/FileVersion = $(Version).0`. Nothing prevents run-numbered builds from being distributed or flagging false "update available" against `releases/latest`. Needs a distribution guard (fail packaging unless ref is a tag, or a distinct pre-release version scheme).

---

## 10. Android companion — actual state

`android-app/` is a **Capacitor 6 WebView shell** (`server.url = https://printelyx.cc.cd`, `capacitor.config.ts:26`) with injected bridges (camera scan/pick, UPI intent pay, secure storage, local notifications, location — `src/injector.ts`, `src/bridges/*`). **No MOBILE agent registration, no pairing, no claim/lease client, no LAN-IPP printing.** The server-side MOBILE surface exists (`kind:'MOBILE'`, claim/lease/pullback routes, `LAN_IPP`/`RAW9100` path kinds) but **no shipped client implements it**; `docs/mobile/ARCHITECTURE.md` specs an unbuilt Flutter executor. "Android remote management" today = the responsive website in a WebView. Latest APK release `companion-v12` (2026-11-24, 5.3MB).

---

## 11. Test and build baseline

**SaaS:** vitest (unit/integration colocated `*.test.ts`) + Playwright E2E + `test:postgres` (PostgreSQL-specific). ~20 device-relevant test files verified (pairing lifecycle, device-auth codes/matrix, rotation, commands, leases, reconciliation, outbox, snapshot cursers, device management). CI `ci.yml` green on main HEAD. Migration replay verified 29/29 on fresh PostgreSQL (per incident doc).

**PrintEXE:** 3 xUnit projects (`Queue.Tests`, `Infrastructure.Tests`, `Integration.Tests`) — linking matrix, state machine T1-T22, single-flight, job idempotency, queue crash-safety, corruption recovery, command executor/store, inventory mapper wire bounds, diagnostics, contract tests vs `FakePrintelyxBackend`. CI `build-windows.yml` (windows-latest) green on main HEAD: builds both TFMs, runs full test suite, publishes self-contained win-x64, bundles SumatraPDF, real-WPF `--ci-smoke` startup verification, UIA probe, fatal-path fail-closed test, SHA256SUMS. `msi-validation.yml` builds WiX v5 MSIs and runs a 10-scenario install matrix (A-J) with secret scan.

**Windows release:** v1.0.1 ships the **portable zip** (not the MSI); MSI is CI-validated artifact-only. **No code signing anywhere** (no signing credentials in CI).

---

## 12. Known defects, missing features, security and production risks

### Known defects (open)
1. **Production realtime is effectively off** (`REALTIME_PROVIDER=memory` in `vercel.json`) — no relay, no kick events, poll-only command delivery.
2. **Incident C residual:** PrinterSyncService/SyncEngine un-gated cloud retries after device rejection.
3. **Incident D residual:** non-tag CI builds produce `0.0.N` versions that can be distributed and confuse the updater.
4. **Scheduled cleanup-cron run #141 failed on main (2026-12-02)** — untriaged.
5. `shops/me/jobs` + `.../resolve` bypass `withAuth` with inline JWT checks (rate-limit wrapper only) — inconsistent auth surface.
6. `DeviceCommand` status comment omits `rejected`; Prisma schema comment vs route mismatch.
7. Local SaaS main diverged from origin/main by one trivial commit (pasted-content file) — preserved, not reconciled destructively.

### Missing features vs. program goals
1. **Multi-device control surface:** website lacks standalone printer inventory page, per-printer detail/config, per-printer commands; no `GET /shop/printers` route; no printer create/delete.
2. **Command allowlist gap:** none of the 20+ target command types beyond the current 7 (`GetDeviceStatus`, `RenamePrinter`, `SetDefaultPrinter`, `ApplyPrinterConfiguration`, `PauseNewJobAcceptance`, `RestartCloudConnection`, `RequestSafeSync`, `RequestApplicationRestart`, `RequestQueueRefresh`, …).
3. **Android:** no native remote-management client (WebView only), no push notifications, no MOBILE agent.
4. **Printer identity:** no desired-vs-applied configuration model; no config versioning; no printer rename/set-default commands; PrintEXE has no command handlers for these.
5. **Client delta sync:** PrintEXE pulls full snapshots every 15s (no cursor use) despite server outbox support.
6. **No command cancellation** route; no `DeliveryUnknown` explicit handling on the dashboard.
7. **Version strategy:** no single authoritative version source guard for distribution artifacts.

### Security risks (to address in Phase 13 threat model)
1. Bearer-token device identity (no proof-of-possession) — token theft = device impersonation until rotation; mitigation exists (rotation, revocation, rate limits) but asymmetric-key model (CNG/TPM) is the program's stated target and must be decided via Phase 1 research + ADR.
2. Tokens in browser localStorage (`printshop_token`) — XSS exfiltration risk for shopkeeper sessions.
3. `REALTIME_PROVIDER=memory` in production eliminates relay-side kick enforcement (revoked devices keep polling until 401).
4. No code signing on Windows artifacts (SmartScreen warnings, updater trust relies on GitHub digest only).
5. Per-IP rate limits (`agent-register` 10/h) behind shared NATs could collide for multi-PC shops.
6. `companion/pair` is unauthenticated by design (ticket = auth) — ticket entropy/TTL must remain enforced (currently 32-byte/5-min — adequate).

### Production configuration risks
1. Vercel + in-memory cache/realtime — any feature relying on cross-instance state degrades silently (the RC1 class of bug). Current mitigations: DB-backed refresh store; but queue-event gap detection and presence sweeps depend on cron cadence.
2. `multi_device` entitlement gates >1 device per shop — now a core product requirement; commercial decision needed (keep gate or open).
3. Cleanup-cron failure (defect #4) — if it persists, lease-expiry/stale-device sweeps and SyncEvent pruning degrade.

---

## 13. Unverified assumptions (explicit)

1. **RC2 data condition** — which production condition produced the original unknown-token (deleted row / pepper change / rotation expiry) requires production DB read; NOT performed (gated).
2. **End-to-end pairing/heartbeat/dispatch against the live production backend** — NOT-VERIFIED.md records this was never exercised end-to-end with the live backend; contract conformance is source-verified only.
3. **Physical printing on real hardware** — PrintEXE print pipeline is unit/contract tested; real-driver spooler confirmation heuristics and ESC/POS raw mode remain unverified on hardware.
4. **MSI distribution** — CI-validated but never shipped as the release artifact; upgrade path from portable-zip installs untested.

---

## 14. What Phase 0 did NOT change

No application code, schema, configuration, or production state was modified in this phase. Deliverable of this phase is this document (and its PrintEXE counterpart) only, committed to `feat/unified-device-control` branches in both repositories.
