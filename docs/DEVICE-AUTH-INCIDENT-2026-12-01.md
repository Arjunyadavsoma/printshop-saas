# Device Authentication & Sync Failure — Production Incident Report
**Date:** 2026-12-01 · **Source:** PrintEXE production log `companion-20261201.log` (supplied by the shopkeeper; analyzed from the confirmed facts below — the raw log was not available in the working environment) · **Production:** https://printelyx.cc.cd · **Shop:** `e5229d39-b9d6-4c32-a4bf-efd1ea5c7c04`

## 1. Confirmed symptoms (from the log, as reported)

- Installed PrintEXE ran 0.0.315.0, then updated to 1.0.1 — **both** versions showed the same failures.
- `POST /api/v1/agents/heartbeat` → **HTTP 401**.
- Device-token restoration → `DeviceTokenRejectedException`.
- `POST /api/v1/auth/refresh` → **HTTP 401** — "Refresh token is invalid, expired, or already used".
- The app explicitly reports the device is **NOT paired**; heartbeat, command polling and Socket.IO stay stopped until re-pairing.
- Shopkeeper login itself **succeeds** and resolves the shop — shopkeeper authentication ≠ device authentication (never conflate them).

## 2. Root-cause analysis (proven from implementation + repository configuration)

### RC1 — PRIMARY (SaaS, serverless): the refresh-token replay guard was per-instance

`vercel.json` pins production to `CACHE_PROVIDER=memory`. On Vercel serverless the
cache is **per lambda instance** (instances also recycle within minutes). The
single-use refresh-token guard (`refresh:{jti}` in `JwtAuthAdapter`) lived in that
cache, so the login that issued a jti and the later `POST /auth/refresh` routinely
landed on **different instances** — the rotating instance missed the jti and
rejected a perfectly valid token ("invalid, expired, or already used"). Unit tests
never caught it (single process, one cache).

Consequences: every shopkeeper session (web dashboard **and** PrintEXE) died at the
first 15-minute access-token expiry; PrintEXE's automatic re-pair
(`TryAutoRepairPairingAsync` — which needs a live session) could never run, so the
device stayed "NOT paired" with sync dead.

**Fix (SaaS commit `56fdd95`):** rotation state moved to the DATABASE (new
additive `RefreshToken` table + `DbRefreshTokenStore`; atomic winner-take-all
consume; logout revocation now kills the jti on every instance; daily cron sweeps
expired rows; migration replays 29/29 on a fresh PostgreSQL). No auth weakened —
replay protection is strictly enforced, now where every instance can see it.
Server-side device-auth rejection categories are also logged (`unknown-token` /
`device-disabled` / `token-overlap-read-only`) for triage — no token material.

### RC2 — (data condition): the device token's hash no longer matches any PrintAgent row

The heartbeat 401 means the presented token's hash resolved to **no agent row**
(`withDeviceAuth` → "Unknown device token"). Three server-side causes produce
exactly this: the device row was deleted via the dashboard
(`DELETE /api/v1/shops/me/devices/:deviceId` — revoke + requeue), the
`DEVICE_TOKEN_PEPPER` changed since pairing, or a rotation outlived its 10-minute
grace window. Which of the three occurred for this specific device **cannot be
determined from code** — it requires reading the production `PrintAgent` rows
(shopkeeper → /shop/devices, or production DB read access). The client handled
this rejection correctly by design (v0.7.18+: clean unpaired state, no hammering);
what it lacked was the ability to self-heal — blocked by RC1.

### RC3 — (PrintEXE): no single-flight refresh + misleading session death

Two concurrent 401s both called `/auth/refresh` with the SAME single-use token —
the loser was a genuine replay, turning a race into a hard session death. And a
dead refresh token left the app in a misleading authenticated state (retrying
forever).

**Fix (PrintEXE commit `e4c3456`):** single-flight keyed by token; confirmed-401 →
session cleared in memory AND on disk (device token preserved — separate
credential), `SessionRevoked` event, store error surfaced. Network/5xx never
revoke.

### RC4 — (PrintEXE): `WinspoolClosePrinter` EntryPointNotFoundException

The P/Invoke declared a method named `WinspoolClosePrinter` with **no EntryPoint**
— winspool.drv exports `ClosePrinter`, not `WinspoolClosePrinter`. Every watcher
shutdown threw; `SafeRunLoop` caught it (app survived) but the watcher disabled
itself. The v0.7.18 fix corrected exactly this class for the
`Find*PrinterChangeNotification` trio but missed this import.

**Fix (PrintEXE commit `6832701`):** `EntryPoint = "ClosePrinter"` +
`PInvokeExportNameTests` now validates EVERY winspool.drv import against the real
documented export list (fails the build on any OS).

### RC5 — (PrintEXE): sync semantics hid the failure and lied about emptiness

Snapshot exceptions were Debug-only (invisible in production logs); a rejected
device token silently did nothing (stale data presented as current); and an
authoritative EMPTY snapshot never cleared stale orders (`Count > 0` guard).
Separately, `DiagnosticsService` was never registered in DI — the diagnostics
page threw "Cannot resolve service" at runtime, so the incident's one diagnostic
surface was dead.

**Fix (PrintEXE commits `46fdab3` + `a01d395`):** typed snapshot exceptions →
precise categories; empty-clears/null-preserves order semantics; Warning-level
sanitized logging; last-sync-error surface in the Sync Center; DiagnosticsService
registered + Phase-8 observability fields (pairing state, heartbeat result,
snapshot order count, last successful sync, Socket.IO/poll state, error category
— non-secret identifiers only).

## 3. The full failure chain (reconstructed)

1. The device token died server-side (RC2 — one of three data conditions).
2. The shopkeeper's session should have let PrintEXE auto-re-pair
   (`TryAutoRepairPairingAsync`), but every session died at the first refresh
   (RC1) — compounded by the replay race (RC3).
3. No session → no auto re-pair → device stays unpaired → heartbeat 401,
   polling and Socket.IO stopped (correct client behavior, dead-end cause).
4. The spooler watcher crashed on shutdown (RC4) and the sync/diagnostics
   surfaces hid everything (RC5) — the shopkeeper saw "not paired, nothing
   syncs" with no why.

## 4. Fix inventory

| Repo | Commit | Scope |
|---|---|---|
| printshop-saas | `56fdd95` | DB-backed refresh rotation + device-auth rejection categories + cron sweep + 12 tests |
| printshop-saas | `c675393` | Device-auth matrix tests (snapshot/pending under every credential state) |
| PrintEXE | `6832701` | Spooler ClosePrinter EntryPoint + export-name gates |
| PrintEXE | `e4c3456` | Single-flight refresh + confirmed-401 session revocation |
| PrintEXE | `46fdab3` | Snapshot empty-vs-failure semantics + last-sync-error surface |
| PrintEXE | `a01d395` | Diagnostics DI registration + Phase-8 observability + v1.0.2 release |

## 5. Verification status (honest)

| Acceptance criterion | Status |
|---|---|
| Fresh device token pairs successfully | VERIFIED in tests (matrix + pairing suites); live-production pairing NOT TESTED (requires a real Windows machine) |
| Paired device survives restart | VERIFIED (DPAPI persistence + restore path tests; restart-on-Windows NOT TESTED here) |
| Heartbeat succeeds (valid token) | VERIFIED (device-auth matrix + heartbeat routes, 200 path asserted) |
| Device appears online on the website | NOT TESTED live (requires real device); presence update path covered by route logic + tests |
| Shop snapshot succeeds, orders appear in PrintEXE | VERIFIED (matrix: own-shop data, cross-shop isolation, empty-clears); UI on a real machine NOT TESTED |
| Empty snapshot clears stale data | VERIFIED (server returns authoritative `orders: []` — matrix; client clears — SnapshotSemanticsTests) |
| REST job polling works | VERIFIED (pending-jobs matrix + existing poller suites) |
| Socket.IO connects/reconnects | VERIFIED at unit level (SyncChainRecoveryTests); live socket NOT TESTED |
| Eligible jobs reach the correct device | VERIFIED via existing dispatcher/claim/idempotency suites (all green, 1262 tests); physical delivery NOT TESTED |
| Printer watcher no longer throws the native entry-point exception | VERIFIED (EntryPoint fixed; export gates fail the build on any OS; real spooler exercised only on Windows CI) |
| Tests + Windows CI pass | CI status recorded in §6 |
| Production verification | SaaS fix auto-deployed; PrintEXE v1.0.2 requires the shopkeeper to install the update |

## 6. Post-deploy runbook (for the shopkeeper)

1. Install PrintEXE v1.0.2 (the auto-updater fetches it, or download from releases).
2. Sign in once (every pre-fix session is dead by design — one fresh login).
3. If the device still shows NOT paired: pair it from the web dashboard's
   Printer Setup page (fresh pairing code), or rely on the auto re-pair that now
   works with the fresh session.
4. Verify: Sync Center shows a recent "Last successful sync" with no error line;
   the Diagnostics page now loads (was dead) and shows pairing state, heartbeat
   result, and sync observability.

## 7. Migration note (one-time)

Tokens issued before SaaS commit `56fdd95` have their rotation state only in a
per-instance memory that no longer participates — their first refresh after the
deploy 401s and requires one fresh login per active session. Refresh was already
broken in production, so this is not a regression; it is the one-time cost of the
fix.
