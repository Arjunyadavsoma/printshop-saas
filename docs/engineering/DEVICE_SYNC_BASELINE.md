# Device Sync Baseline — Phase 0 Repository Audit

**Date:** 2026-12-01 (device-sync engineering program, Phase 0)
**Audit type:** Read-only inspection plus completion of one in-flight work package (documented below).
**Purpose:** Establish the exact state of both repositories before the device-synchronization redesign program (identity, pairing, heartbeat, order sync, job delivery, recovery). Every claim cites file paths and commit SHAs verified during this session.

---

## 1. Repository state

### 1.1 printshop-saas (`Arjunyadavsoma/printshop-saas`)

| Item | Value |
|---|---|
| Branch | `main` |
| HEAD | `ffefeb5220c2a8d8e86db3dca789d112078017c1` (`fix(auth): distinguishable device-auth + refresh error codes; pairing compensation`) |
| Local vs remote | In sync (`HEAD === origin/main`, 0 ahead / 0 behind) |
| Working tree | Clean |
| Open PRs | #22 `fix(tests): client-level error guards on pg clients checked out via pool.connect()` (head `a780e6f`, CI green on branch, **not merged**) |
| Latest CI on `main` | CI run #203 **success**, site-audit #122 **success** (on `ffefeb52`, 2026-12-01T12:44Z) |
| Known CI failures | `Scheduled Background Jobs` (cleanup-cron) failing 3 consecutive scheduled runs: #137 (`7766ef71`), #138 (`445c76a3`), #139 (`c0b240aa`) — the `cleanup` job's "Call cleanup endpoint" step fails. **Outstanding issue OS-1** (P1: daily cleanup cron does not complete). |
| Migration Integrity | Run #2 on `56fdd95` **success** (29/29 migrations replay on fresh PostgreSQL) |
| Deployment | Vercel, region `bom1`, auto-deploy from `main` (production = `https://printelyx.cc.cd`). `vercel.json` pins `CACHE_PROVIDER=memory`, `REALTIME_PROVIDER=memory`, `STORAGE_PROVIDER=supabase`; daily crons: `reconcile-payments` (02:00), `cleanup` (03:00), `cleanup-uploads` (04:00). |

Historical checkpoints verified present in history:
- `56fdd95` — refresh-token rotation state moved to the database (RC1 fix).
- `c0b240a` — incident report `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`.
- `ffefeb5` — device-auth/refresh error codes + pairing compensation (current HEAD).

### 1.2 PrintEXE (`Arjunyadavsoma/PrintEXE`)

| Item | Value |
|---|---|
| Branch | `main` |
| HEAD at audit start | `116faabe73e9b08b29f4fc642e4a3d1950be3535` (`fix(tests): complete the real-winspool-exports set`) |
| HEAD after this session | `e47b843` (see §5 — completion of the in-flight incident follow-up) |
| Working tree at audit start | **4 uncommitted changes** (in-flight work; preserved and completed — see §5) |
| Open PRs | None |
| Windows CI | `windows-build` run **#318** on `116faabe` **success**; `msi-validation` run #56 **success**. Runs #316/#317 (windows-build on `a01d3958`/`aa661181`) failed and were fixed by `116faab` — the P/Invoke export-whitelist work is COMPLETE and green. |
| CI on `e47b843` | **Pending at time of writing** — this document will be updated with the result; no success is claimed before the workflow finishes. |
| Latest release | `v1.0.1` (2026-12-01T00:00:37Z). Commit `a01d395` set the assembly version to `1.0.2` but **no v1.0.2 tag/release exists yet**. |
| Installed production build | **v0.0.318** = windows-build run #318 = commit `116faabe` (2026-12-01T10:04Z, success). The versioning scheme is `0.0.<CI run number>` (CI-driven), distinct from the assembly/product version — see `Directory.Build.props` (`BUILD_VERSION` env override, fallback `1.0.2`). |

Historical checkpoints verified present in history: `a01d395`, `aa66118`, `116faabe` (all in recent `main` log).

### 1.3 Prior research assets (previous session, preserved)

`/home/z/research/findings/` contains four read-only audits that remain accurate reference material:
- `saas-inventory.md` (40 KB, at `c0b240a`)
- `printexe-inventory.md` (32 KB, at `116faab`)
- `benchmarks.md` (28 KB — 14 print-domain open-source candidates, license-verified)
- `PRINTELYX-OPEN-SOURCE-BENCHMARK-AUDIT.md` (61 KB — full two-repo benchmark vs those projects)

These cover a *different* candidate set (print-shop domain projects) than the Phase 1 targets of this program (MeshCentral, Syncthing, CUPS, NATS JetStream) and remain complementary.

---

## 2. Current architecture (verified from source)

### 2.1 SaaS (`printshop-saas`)

**Stack:** Next.js 16 App Router, TypeScript, Prisma (PostgreSQL/Supabase), Socket.IO relay, Vercel serverless (bom1).

**Authentication domains (deliberately separate — never conflated):**

1. **Shopkeeper session auth** — JWT access token (15 min) + single-use rotating refresh token. Rotation state is **database-backed** (`RefreshToken` table, jti PK, additive migration `20261201120000`; `DbRefreshTokenStore` with atomic winner-take-all consume: `findOne` → `delete-where-jti`, exactly one concurrent racer wins). This was RC1 of the 2026-12-01 incident (per-instance memory cache on serverless) — fixed by `56fdd95`. Logout revocation kills the jti on every instance; daily cron sweeps expired rows.
2. **Device auth** — long-lived 64-hex device token (32 random bytes), stored server-side ONLY as a versioned HMAC hash (`hashDeviceToken` in `src/lib/api/device-token.ts`, legacy fallback `legacyDeviceTokenHash`). `withDeviceAuth` (`src/lib/api/with-auth.ts:234`) resolves the agent from the hash (current v2 → legacy → rotation-overlap previous hash within a 10-minute grace window), enforces:
   - `DEVICE_TOKEN_MISSING` (401) — no bearer
   - `DEVICE_TOKEN_INVALID` (401) — unknown hash; **deliberately** also covers deleted-row / pepper-rotated / grace-expired (no enumeration oracle)
   - `DEVICE_DISABLED` (403) — recognized but disabled by shopkeeper
   - `TOKEN_OVERLAP_READ_ONLY` (403) — previous credential used outside the read-only allowlist (`PREVIOUS_CREDENTIAL_ALLOWED`: heartbeat, commands GET, sync/pull, sync/status, snapshot, pending jobs, token rotate)
   - `AUTH_CONFIGURATION_ERROR` (500) — server-side pepper/config failure (operator problem)
   - Per-device+route rate limiting; presence update (`isOnline`, `lastSeenAt`) on every authenticated call.

**Pairing flow** (`src/app/api/v1/companion/pair/route.ts`):
Shopkeeper mints a ticket via `/companion/pairing/begin` (64-hex, SHA-256-hashed storage, short expiry). The companion redeems it at `/companion/pair`: ticket lookup by hash → expiry check → **atomic first-wins consume** (`UPDATE … WHERE status='active'`, 0 rows = 409) → multi-device entitlement re-check at consume time AND post-insert over-limit disable → mint device token (returned ONCE, hashed at rest) → insert `PrintAgent` → link ticket/resolve shop/audit — **with compensation** (`ffefeb5`): any post-insert failure deletes the agent row so no enabled orphan blocks the one-device entitlement. The ticket stays consumed (safe side).

**Token rotation** (`/companion/token/rotate`): server issues a new token; `PrintAgent.prevTokenHash` + `tokenRotatedAt` retain the previous credential for a 10-minute read-only grace window.

**Heartbeat** (`src/app/api/v1/agents/heartbeat/route.ts`): device-token-authed, shop-scoped via the resolved agent (never trusts client-supplied ids). Updates presence + device metadata (version, platform, capabilities, printer name) and publishes realtime `agent.status`/`agent.heartbeat` events. Idempotent.

**Order sync:** session path (`/shops/me/orders…`) for signed-in shopkeepers; **device snapshot path** (`/companion/shop-snapshot`) for paired-but-not-signed-in devices (read-only, device-token-authed, authoritative `orders: []` on genuine empty).

**Job delivery (two executor paths):**
- **PC (PrintEXE):** `GET /agents/jobs/pending` filtered by the dispatcher gate (`src/lib/dispatch/dispatcher-gate.ts`): `executorMode='AUTO'`, not held, `claimedByAgentId IS NULL`, target printer has a `WINDOWS_QUEUE` path from an online enabled PC agent (legacy fallback: no PrinterPath rows → all queued tasks visible). Response carries presigned `downloadUrl` (900 s) + server-side `pdfSha256`; contract v1.2 adds task-aware settings (`task`, `taskDownloadUrl`, `taskPdfSha256` for imposed PDFs). After download+verify, the companion POSTs `/agents/jobs/:id/received` — **idempotent** durable receipt (checksum, fileSize; schedules 15-min cloud cleanup). Print progress flows through `/agents/jobs/:id/status`.
- **MOBILE:** lease-based claim (`/agents/jobs/:id/claim` — MOBILE agents only), `/release`, `/lease/renew`, `/pullback` (see `src/lib/queue/claim-service.ts`).

**Delivery dispatch** (`src/lib/services/delivery-coordinator.ts`): on job creation, finds eligible agents (heartbeat ≤ 30 s old), creates a `PrintDeliveryAttempt`, publishes `job.dispatch` via Socket.IO; if no agent online the job stays queued for polling.

**Refresh error contract** (`ffefeb5`): `/auth/refresh` maps `DEVICE_REFRESH_INVALID` / `DEVICE_REFRESH_REPLAYED` / `DEVICE_REFRESH_EXPIRED` (all 401) — the store's `consume` returns `rotated|replayed|expired|unknown` so the race loser is distinguishable from an unknown token.

### 2.2 PrintEXE (`Arjunyadavsoma/PrintEXE`)

**Stack:** .NET 10, WPF (MVVM), 6 src + 3 test projects; SQLCipher local queue, DPAPI token protection, SumatraPDF + GDI printing, WiX v5 MSI, GitHub Actions Windows CI (`windows-build`, `msi-validation`).

**Credential model:**
- Device token: DPAPI-protected file, atomic persistence (`.tmp/.bak/verify`), legacy path migration.
- Shopkeeper session: access + single-use refresh token; **single-flight refresh** (`HttpShopBackend.RefreshAsync`, commits `e4c3456` + `aa66118`): all concurrent refreshes for the same token share ONE in-flight `Task.Run` flight (registered in-progress BEFORE the lock releases — the exact fix for the duplicate-rotation replay), waiters receive the same rotated session; a refresh for a different token runs separately. Confirmed-401 clears the session (memory + disk), raises `SessionRevoked`, never loops. `SessionChanged` persists the rotated refresh token (v0.7.20 fix).
- **Rejection circuit breaker** (`App.xaml.cs`): heartbeat 401/403 trips the breaker — stop timers, clear credential, return to pairing state (no 401 spam; the v0.7.18 fix). A disabled-recovery watch probes once per minute and resumes when the shopkeeper re-enables the device.

**Heartbeat lifecycle:** `System.Threading.Timer`, interval from `BackendOptions.HeartbeatInterval` (default 15 s; server marks offline after 30 s). Typed exception handling per tick: `DeviceTokenRejectedException` → breaker; `DeviceDisabledException` → disabled watch; others → debug-log retry.

**SyncEngine** (`src/PrintShopCompanion.Infrastructure/Sync/SyncEngine.cs`, 309 lines):
- 15 s loop (`SyncNowAsync`): connectivity check → session path (push pending ops, pull shop/orders/analytics/devices) OR device path (paired, not signed in: `GetShopSnapshotAsync` through the device credential).
- Snapshot semantics (`46fdab3`): **failed section = null ("preserve what we have")**, **authoritative empty = `[]` (clears stale orders)**; `DeviceTokenRejectedException` preserves last-known orders and sets `SetSyncError("device-token-rejected")` (stale data is labeled, never presented as current).
- Pending-ops queue: durable SQLite (`SqlitePendingOpsQueue`), attempt cap 5, backoff, conflict-aware.

**Job pipeline:** pending-jobs poller → claim-free receipt (for PC) → authenticated presigned download → SHA-256 verification (`pdfSha256`/`taskPdfSha256`) → atomic local queue insert (SQLCipher) → execution (SumatraPDF/GDI) → `/status` reporting. Print-state model includes `UncertainSpooled` and `SpoolerOutcomeUncertainException` — uncertain physical outcomes NEVER auto-reprint (Phase 6/11 hardening).

**Realtime:** `SocketIoRealtimeClient` (591 lines) — REST polling is the independent fallback; Socket.IO is acceleration.

**Diagnostics (as of `e47b843`, this session):** three INDEPENDENT facts with timestamps — (1) reachability via unauthenticated `GET /api/v1/ready` probe (`IsReachableAsync`: ANY HTTP answer = reachable; only DNS/TCP/TLS/timeout = unreachable), (2) authentication (backend verdict + stable error code on `DeviceTokenRejectedException.ErrorCode`), (3) registration (server-confirmed identity only). `DevicePairingMetadataStore` persists the last-known non-secret identity (agent/shop ids+names) next to the token. See §5.

### 2.3 P/Invoke whitelist CI — final state (verified)

`6832701` fixed `WinspoolClosePrinter` → `EntryPoint="ClosePrinter"`; `116faab` completed the real-winspool-exports set (RawGdiPrinter's raw-print sequence is legitimate). `PInvokeExportNameTests` validates EVERY winspool.drv import against the real documented export list and fails the build on any OS. Windows CI run #318 (`116faabe`) — both workflows **success**. **Closed; do not revisit.**

---

## 3. The 2026-12-01 incident — current resolution state

Root causes (per `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`, verified in source):

| RC | Cause | Fix | State |
|---|---|---|---|
| RC1 | Refresh replay guard per-instance (serverless memory cache) | SaaS `56fdd95` — DB-backed rotation | **Deployed** (auto-deploy) |
| RC2 | Device token hash matched no PrintAgent row (deleted / pepper-rotated / grace-expired — one of three, requires production DB read to distinguish) | Client-side clean-unpaired handling was already correct; self-heal was blocked by RC1 | **Resolved by unblocking auto-repair**; residual: no way to distinguish the three server-side data conditions from outside (by design — no enumeration oracle) |
| RC3 | No single-flight refresh + misleading session death | PrintEXE `e4c3456` + `aa66118` | **In installed v0.0.318** |
| RC4 | `WinspoolClosePrinter` EntryPointNotFoundException | PrintEXE `6832701` + `116faab` | **In installed v0.0.318** |
| RC5 | Sync/diagnostics hid failures; DiagnosticsService not in DI | PrintEXE `46fdab3` + `a01d395` | **In installed v0.0.318** |
| — | Diagnostics lied: 401 → "Reachable: False"; "Token valid" showed local presence; empty Device/Shop ID | PrintEXE `e47b843` (this session, §5) + SaaS `ffefeb5` (deployed) | **SaaS deployed; client NOT yet in any installed build** — requires a release ≥ v0.0.319 |

**Production delta:** the shopkeeper runs v0.0.318 (`116faabe`). It contains all incident fixes EXCEPT the diagnostics-semantics follow-up (`e47b843`), which was in-flight and uncommitted at audit start. After Windows CI passes `e47b843`, a new release must be cut for the client-side half to reach production.

---

## 4. Current failure points and gaps (inputs to Phase 2 design)

Identified during this audit — each is a candidate for the redesign phases, listed honestly with evidence:

| # | Gap | Evidence | Program phase |
|---|---|---|---|
| G-1 | **Connectivity probe is session-scoped**: `SyncEngine.SyncNowAsync` checks `_backend.IsAuthenticated` then `GetCurrentUserAsync`; a paired-not-signed-in device with no network reports `IsOnline=true` until the snapshot pull fails (and the failure path leaves `_isOnline` true). The new `IsReachableAsync` exists but is not used here. | `SyncEngine.cs:105-129` | Phase 5/6 |
| G-2 | **No unified sync coordinator**: SyncEngine (15 s), heartbeat timer (15 s), CommandPoller, pending-jobs poller, Socket.IO client each run their own loops; no single owner of "is a sync operation already running". | `SyncEngine.cs`, `App.xaml.cs:941-960` | Phase 9 |
| G-3 | **PC job delivery has no exclusive claim**: pending jobs are filtered by `claimedByAgentId IS NULL` but the PC path never sets it (claim is MOBILE-only); two PC agents on one shop would both receive the same job; dedupe relies on the idempotent `/received` ack, not on exclusive assignment. | `dispatcher-gate.ts`, `claim/route.ts` (MOBILE-only guard) | Phase 7 |
| G-4 | **Snapshot is full-pull, no cursor**: shop-snapshot returns the current list (limit-shaped), no revision/cursor — every 15 s tick transfers the full set; no incremental sync; no stale-snapshot protection beyond section-level null semantics. | `SyncEngine.cs:240-271` | Phase 6 |
| G-5 | **Heartbeat fixed 15 s cadence**: no jitter, no outage backoff, no fast-recovery-after-restore; on server outage the timer keeps firing every 15 s (only the device-rejection breaker stops it). | `App.xaml.cs:941-960` | Phase 5 |
| G-6 | **Lease/in-progress semantics are mobile-only**: PC print executions have no server-visible lease; a PC crashing mid-print leaves the server's job state to the `/status` reports only; the local `UncertainSpooled` state is not mirrored server-side as a distinct "needs review" category. | `claim/route.ts` (MOBILE guard), `PrintJobRecord` statuses | Phase 7/10 |
| G-7 | **cleanup-cron failing in production** (OS-1): 3 consecutive scheduled failures of the "Call cleanup endpoint" step — the daily 03:00 cleanup is not completing. | Actions runs #137-#139 | P1 side-quest |
| G-8 | **`Healthy` still conflates** — `DiagnosticsSnapshot.Healthy` requires `CloudReachable && TokenValid && DeviceRegistered && DatabaseHealthy && Errors.Count == 0`; for a not-paired device this is fine, but "Errors" includes non-fatal advice-class entries; acceptable but worth revisiting with the new tri-fact model. | `DiagnosticsService.cs:514` | Phase 12 |
| G-9 | **No protocol version negotiation surface** for device-sync contracts (contract v1.2 exists ad hoc on the pending-jobs payload; `protocolVersion: 1` is returned by `/companion/pair` but there is no compatibility matrix or deprecation policy). | `pair/route.ts:240` | Phase 11 |
| G-10 | **Socket.IO reconnection does not trigger authoritative reconciliation** (REST poll continues at its own cadence; missed events between disconnect and reconnect are only recovered by the next full snapshot pull, which is correct-but-slow given G-4). | `SocketIoRealtimeClient.cs` | Phase 8 |

Non-gaps (verified working, do not re-litigate): DB-backed refresh rotation; single-flight refresh; pairing atomicity + compensation; ticket single-use; device-auth error codes; overlap grace; circuit breakers; snapshot empty-vs-failure; SHA-256 verification; uncertain-outcome protection; P/Invoke gates; DPAPI/SQLCipher.

---

## 5. In-flight work completed this session (preserved, not discarded)

At audit start the PrintEXE working tree had 4 uncommitted changes — the client half of the incident follow-up whose SaaS half (`ffefeb5`) was already deployed:

1. `IPrintShopBackend.IsReachableAsync` — unauthenticated `GET /api/v1/ready` probe.
2. `DeviceTokenRejectedException.ErrorCode` — carries the backend's stable code from every 401 body.
3. `BackendConfigurationException` — 500 `AUTH_CONFIGURATION_ERROR` surfaced as an operator problem.
4. `DevicePairingMetadataStore` — non-secret last-known identity persisted next to the DPAPI token.
5. `DiagnosticsService.CollectCloudAsync` — the three-independent-facts model.
6. `HttpPrintShopBackend` — shop-context preservation on paste-token pairing; snapshot resolves real shop identity.

**Completion performed (commit `e47b843`, pushed):**
- Added `IsReachableAsync` to all 6 test `IPrintShopBackend` fakes (the 12 compile errors blocking the commit).
- Fixed a real gap the old test caught: unpaired+unreachable produced an empty `Errors` list — now records an honest "Backend unreachable" entry.
- Strengthened `DiagnosticsServiceTests` to assert the v1.0.2 contract (`AuthErrorCode`, `HeartbeatResult`, `CredentialsStored`, `BackendAuthenticated`).

**Verification (local, Linux, net10.0 TFM):** build 0 errors; Infrastructure.Tests 324 passed / 4 skipped (Windows-only SQLCipher); Queue.Tests 85 passed / 23 skipped (Windows-only spooler); Integration.Tests 23 passed / 1 skipped. Windows CI (both TFMs + real spooler + MSI) gates the push — result recorded in §1.2 when complete.

---

## 6. Production vs local differences

| Aspect | Production | Local (this environment) |
|---|---|---|
| SaaS runtime | Vercel serverless, `bom1`, auto-deploy from `main` | Not running; source + tests only |
| Cache | `memory` (per-instance — the RC1 lesson: any security state MUST be in the DB, not here) | n/a |
| Database | Supabase PostgreSQL | Not connected; unit tests use SQLite/pg test configs in CI |
| PrintEXE runtime | Windows 10/11 shop machines, installer v0.0.318 | Linux container: net10.0 TFM build + tests only; net10.0-windows build works (EnableWindowsTargeting) but WPF/spooler tests run on Windows CI only |
| Real devices | Shopkeeper's PC (the incident machine) | None — no physical printing, no live pairing, no production DB access |

**Constraints honored:** no production data access, no live device operations, no physical printing, no payment operations. Production verification happens only via deployment health checks and (with explicit authorization) shopkeeper-assisted checks.

---

## 7. Baseline decision record

1. Both repositories are at a known-good, CI-green (SaaS) / CI-green-at-parent (PrintEXE, pending on `e47b843`) state.
2. The 2026-12-01 incident's code-side root causes are all fixed and deployed (SaaS) or committed (PrintEXE); the only production delta is the unreleased client diagnostics-semantics work (`e47b843`).
3. The outstanding engineering gaps for the device-sync program are catalogued in §4 and feed Phases 5-12 of the roadmap.
4. Side-quest OS-1 (cleanup-cron) is tracked separately and does not block the sync program.
5. Next: Phase 1 open-source reverse engineering (MeshCentral, Syncthing, CUPS, NATS JetStream) → `OPEN_SOURCE_SYNC_RESEARCH.md`.
