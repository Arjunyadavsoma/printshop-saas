# PHASE 0 — Dual-Repository Baseline & Source-Backed Integration Matrix

> Program: Printelyx + PrintEXE complete production integration.
> Audited: 2026-11-29. Method: full-source audit of both repositories (every
> claim below is cited to a file at the audited revision), plus local
> validation gates. No production infrastructure was modified.

## 1. Repository states

| | Repository A: Printelyx SaaS | Repository B: PrintEXE |
|---|---|---|
| GitHub | `Arjunyadavsoma/printshop-saas` | `Arjunyadavsoma/PrintEXE` |
| `main` SHA | `a6a65ef` (clean, in sync with origin) | `90e7bbf` (clean, in sync with origin) |
| Release state | production `printelyx.cc.cd` serving `2e18ca8` (docs-only commits since) | `v1.0.0` tag **= `90e7bbf`** (current main is the shipped release) |
| App version | n/a | 1.0.0 (`Directory.Build.props` fallback `1.0.0`, CI resolves from tag) |
| Contract artifact | `src/lib/contracts/companion.ts` v1.1 + `docs/integration/companion-v1.schema.json` (SSOT, 26 drift tests) | byte-identical copy at `docs/contracts/companion-v1.schema.json` + C# DTO deserialization tests |
| CI | local gates (below) | GitHub Actions @ `90e7bbf`: `windows-build` ×2 **success**, `msi-validation` **success** (incl. real WPF `--ci-smoke` startup, UIA login probe, MSI install matrix A–J, secret scan) |

## 2. Validation gates at baseline

**Printelyx SaaS (`a6a65ef`)**

| Gate | Result |
|---|---|
| `tsc --noEmit` | PASS — 0 errors |
| `eslint .` | PASS — 0 errors, 8 warnings |
| `vitest run` (unit tier) | **82 test files passed — 1066 passed, 0 failed, 4 skipped** |
| Real-PG tests | green against user-space PG 17.12 @ 127.0.0.1:5433 (`printshop_test`, `printshop_ci`) — recipe in `docs/STAGING_TESTS.md` §A (fixed this phase: `unix_socket_directories`) |
| `test:postgres` tier | **BLOCKED by P1-14** (migration chain not replayable on fresh DB: `20251124000001_mobile_executor_queue_v2` references `Printer` table created by `20261121_*`) — unchanged from prior baseline |

**PrintEXE (`90e7bbf`)**: Windows CI fully green at this SHA (see table above). No dotnet SDK exists in the audit sandbox — all PrintEXE validation in this program runs via its Windows CI or code-level review until a real Windows machine is available (see §6).

## 3. Integration matrix

Legend — **V** implemented+verified (automated tests/CI) · **U** implemented, not verified · **P** partial · **M** missing · **X** cross-repo incompatible · **B** blocked by external infra. "SaaS" = printshop-saas; "EXE" = PrintEXE.

| # | Capability | SaaS | PrintEXE | Status | Owner phase |
|---|---|---|---|---|---|
| 1 | Contract SSOT v1.1 (routes/events/DTOs + drift tests) | `src/lib/contracts/companion.ts` + `companion.contract.test.ts` | schema copy + DTO deserialization tests | **V** | — |
| 2 | Contract artifact fidelity | regenerates `docs/integration/companion-v1.schema.json` | byte-identical copy | **X** minor: `printJob` schema omits `pdfSha256`; `failedJobs` mis-typed as `printJob[]` vs actual `{jobId,fileId,code,message}` (`companion.ts:119–138` vs `pending/route.ts:23–31`) | P1 |
| 3 | Pairing begin (64-hex ticket, SHA-256 stored, 5-min TTL, 5/min rate) | `companion/pairing/begin/route.ts` + tests | `LoginViewModel` ticket entry + deep-link prefill | **V** | P2 |
| 4 | Pairing consume (atomic single-use, entitlement gates, rollback) | `companion/pair/route.ts` + `companion-api.test.ts` | `HttpPrintShopBackend.PairWithTicketAsync` + `PairingSecretSanitizer` | **V** | P2 |
| 5 | Device token persistence (DPAPI, atomic write + .bak + migration) | n/a | `HttpPrintShopBackend.cs:895–966`, `LocalStorageLayout.cs:93–239` | **V** (CI) / **U** on real machine | P2 |
| 6 | Token rotation (v2 HMAC pepper, 10-min overlap read-only, 409 conflict) | `companion/token/rotate/route.ts` + `rotation-and-job-state.test.ts` (23 tests) | rotation policy 30d, persist-before-transition | **V** | P2 |
| 7 | Revocation / disable semantics (401 vs 403 split) | `with-auth.ts:234–301`, `agents/[id]/route.ts` | `DeviceTokenRejectedException` vs `DeviceDisabledException` + auto-repair re-pair | **V** | P2 |
| 8 | Agent JWT for socket (HS256, 900s, `type:access`) | `agents/token/route.ts` | re-exchange on `auth-error` (`SocketIoRealtimeClient.cs:107–123`) | **V** | P2 |
| 9 | Socket relay JWT strictness | relay checks signature+exp+type only (`mini-services/realtime-service/index.ts:60–81`); API requires iss/aud | client trusts relay | **P** (asymmetric verifier) | P16 |
| 10 | Heartbeat (15s) + 30s offline staleness + presence refresh on every authed call | `agents/heartbeat/route.ts`, `with-auth.ts:295` | heartbeat timer + circuit breaker | **V** | P3 |
| 11 | Heartbeat printerName fidelity | accepts `printerName` | falls back to machine **hostname** when no printer selected (`HttpPrintShopBackend.cs:563–566`) | **P** (Devices page shows computer name) | P8 |
| 12 | Job discovery — REST polling (pull ≤10, presign 900s, failedJobs classification) | `agents/jobs/pending/route.ts` + `pending-jobs-storage.test.ts` | `HttpFallbackPoller` 2s/15s | **V** | P4 |
| 13 | Poll interval consistency | n/a | hardcoded 2s/15s (`SocketIoRealtimeClient.cs:444–445`) vs config `PollFallbackInterval` 3s used elsewhere — 3 divergent cadences | **P** | P11 |
| 14 | Job discovery — Socket.IO `job.dispatch` push | relay + `job.dispatch` publishers | subscription + shop validator | **B/U**: field report says production proxy answers Engine.IO handshake with HTML (`SocketIoRealtimeClient.cs:240–256`); REST polling carries delivery today | P3 |
| 15 | Atomic claim (conditional update from `queued`, crash-vs-race skip reasons) | `agents/jobs/[id]/status/route.ts` + `atomic-claim.test.ts` + `printjob-concurrency-harness` | handles `skipped` reasons → `OutcomeUnknown`/`Cancelled` (`JobProcessor.cs:457–474`) | **V** | P4 |
| 16 | Report idempotency (`job:status:{id}:{attempt}:{status}`, 24h) | status route | sends `attempt = AttemptCount+1` | **V** | P4 |
| 17 | Durable receipt + checksum audit (+15-min cleanup grace) | `agents/jobs/[id]/received/route.ts` + `delivery-coordinator.test.ts` | `MarkJobReceivedAsync` (hex-stripped checksum) | **V** | P5 |
| 18 | Presigned download (900s TTL, no-auth URL, 100MB cap) + SHA-256 verify + atomic promote + temp cleanup | `pending/route.ts:104`, storage adapters | `DownloadPdfAsync:730–811` (`Jobs\incoming\*.tmp` → verify → `File.Move`) | **V** | P5 |
| 19 | **Task-aware PC payload** (task-level `copies/colorMode/paperSize/duplex/sheetCount`, imposed `taskPdfStorageKey`) | pending payload reads **file-level** fields (`pending/route.ts:80,113–117`); task-level truth written by `task-builder.ts:81–101` from `PrintSpec.sides`; only mobile claim returns `taskDetails` (`claim-service.ts:111–118`) | trusts payload verbatim | **X — CRITICAL**: studio orders print wrong (duplex→simplex, color→bw, copies→1); PC also presigns the **original** file, not the imposed task PDF | **P6** |
| 20 | Duplex wire format | `duplex: boolean` in payload; `duplexEdge` persisted `'long'`, never client-settable, never sent | bool → `"duplexlong"`/`"simplex"` (`WindowsPrinterService.cs:140`); GDI maps short-edge tokens but wire cannot express them | **P**: no short-edge end-to-end | P6 |
| 21 | colorMode mapping | enum `'bw'|'color'` on wire | `Color = dto.ColorMode == "color"` — exact-match collapse to bool (`HttpPrintShopBackend.cs:1245`); string never forwarded to renderers | **P** (compounds #19 for mixed-page orders) | P6 |
| 22 | Paper size mapping | lowercase ids (`"a4"`) | verbatim `paper=<raw>` into Sumatra `-print-settings` (`SumatraPdfPrinter.cs:137`); no case/name normalization | **U** (silently ignored token risk) | P6 |
| 23 | Print process safety (arg injection, shell) | n/a | `UseShellExecute=false`, single `-print-settings` string, page-range sanitized to digits/`-`,/ | **V** | P6 |
| 24 | Print process timeout | n/a | **none** — `WaitForExitAsync(ct)` only with app-lifetime token (`SumatraPdfPrinter.cs:74–79`); 5-min `PrintConfirmTimeout` starts only after submit returns | **P** (hung Sumatra blocks the single-slot processor) | P6/P11 |
| 25 | Spooler confirm tri-state (Printed / PurgedAfterSeen / never-seen) | n/a | `SpoolerOutcomeTracker` 2s polls, 5-min cap | **V** (CI) | P7 |
| 26 | Uncertain outcome states (`UncertainSpooled`/`OutcomeUnknown`/`needs_review`; never auto-reprint) | `needs_review` transitions + `jobs/[jobId]/resolve` (terminal, 409 guard) + tests | `JobProcessor` skip-lists + `ReplayInFlightAsync` exclusion + operator-only resolution | **V** | P7 |
| 27 | Promised heartbeat-driven reconciliation of uncertain jobs | **absent** | docs claim it (`IJobQueue.cs:64`, `PrintJobRecord.cs:42`); heartbeat timer only calls `HeartbeatAsync` (`App.xaml.cs:886–903`) | **P** (doc/code mismatch; uncertain jobs wait for human, Worker has no UI) | P7 |
| 28 | Stale `printing` recovery (5-min, → `needs_review`, never auto-requeue) | `durable-queue.ts` `recoverStaleJobs` at startup | — | **V** | P7 |
| 29 | Mobile lease lifecycle (claim 60s lease, renew, release, pullback command) | `claim-service.ts` + routes; **`checkLeaseExpiry()` dead code** (no caller) → expired mobile claims starve tasks (gate excludes `claimedByAgentId`) | handles `pullback_job` command | **P** | P4 |
| 30 | Dispatch ordering + gate (priority/position; AUTO mode, not held, unclaimed, live PC printer-path) | `dispatcher-gate.ts` + `queue-service.ts` | `PrinterSyncService` feeds paths (startup, spooler change, 5-min timer, `refresh_printers`) | **V** | P4 |
| 31 | Printer inventory sync (≤50, paper ids normalized, duplex/color caps) | `shop/printers/sync` + `Printer`/`PrinterPath` models | `PrinterSyncService` + `PrinterInventoryMapper` | **V** | P8 |
| 32 | Device commands (7 types, TTL 5-min, durable store, `outcome_unknown` terminal, idempotencyKey unique) | `companion/commands` + `shops/me/devices/[deviceId]/commands` + tests | `CommandPoller`/`CommandExecutor`/`DurableCommandStore` + crash recovery (`executing`→`outcome_unknown`) | **V** | P9 |
| 33 | Command surface parity in UI | devices page dropdown exposes 5 of 7 (`cancel_job`, `retry_job` API-allowed but hidden); no token-rotate action (device-initiated only) | implements all 7 | **P** | P8/P9 |
| 34 | Shop-scoped realtime rooms + JWT auth + emit relay (secret, 64KB cap, channel allowlist) | `mini-services/realtime-service/index.ts` | subscribes shop room after `auth-ok` | **V** (code) / **U** through production gateway | P3 |
| 35 | Event catalogue completeness | contract lists 14 server events; queue-v2 family (`queue.updated`, `task.*`, `agent.status`, `printer.status`) + relay client events (`auth:order`, `ping`) not in artifact | — | **X** minor (catalogue drift) | P1 |
| 36 | `order.paid` channel consistency | razorpay publishes to `shop:<id>:orders` (`razorpay-webhook.ts:124`) — room nobody joins; all others use `shop:<id>` | — | **P** | P3 |
| 37 | Customer sync (pull/push/status, cursor, LWW) | `sync/*` routes | `SyncEngine` 15s loop | **V** | — |
| 38 | Local queue DB (SQLCipher, DPAPI key, corruption quarantine, fail-closed, WAL evidence, 256MB disk guard) | n/a | `SqliteJobQueue.cs` + `DatabaseRecovery.cs` + CI `CorruptionRecoveryTests` | **V** | P12 |
| 39 | Local queue idempotency (upsert fresh-URL while `Pending`, job-level dedupe) | — | `EnqueueSql ON CONFLICT ... WHERE jobs.status = 0` | **V** | P12 |
| 40 | Auto-update (portable zip asset, digest verify, .bat swap with backup + rollback sentinels) | n/a | `GitHubUpdateService.cs` | **V** CI / **U** real machine; digest-less assets accepted with warning | P11 |
| 41 | Payment gating of dispatch (webhook idempotency → `buildTasksForOrder` idempotencyKey; partial unique index; dispatcher gate assumes paid upstream) | `order-flow.ts`, `task-builder.ts`, migration `20251119000000`, `print-job-idempotency.test.ts` | — | **V** | P13 |
| 42 | Logging (structured, redaction, correlation) | JSON logger + PII scan tests | Serilog + `DeviceTokenRedactor` + `Job {JobId} attempt {Attempt}` scopes | **V** | P14 |
| 43 | Tenant isolation on device surface | cross-tenant tests (`cross-tenant-tests.test.ts`, 404 not 403 on cross-device command) | shop validator on dispatch | **V** | P16 |
| 44 | Observability (device/job/download/lease metrics + trace) | `/api/v1/metrics` route exists; no dispatch-metric aggregation | diagnostics snapshot command | **P** | P14 |

## 4. Top cross-repo risks (ranked)

1. **CRITICAL — file-level PC payload** (#19): studio orders print with defaults. Fix = v1.2 additive task-aware payload + task-PDF presign, both repos same commit. SaaS: `pending/route.ts:80,104,113–117`; truth: `task-builder.ts:81–101`; EXE: `HttpPrintShopBackend.cs:1245`.
2. **Sumatra argument safety** (#22/#24): unvalidated `paper=` token and no process timeout can produce wrong physical output or a hung pipeline with a success-shaped state.
3. **Production realtime path** (#14): delivery currently rests on the 2s REST poll; socket handshake reportedly answered with HTML by the gateway. Investigate gateway config; keep polling-primary posture; never mark devices online from socket history alone.
4. **Dead `checkLeaseExpiry()`** (#29): expired mobile claims permanently starve tasks; wire it into a cron/startup pass.
5. **Uncertain-job reconciliation promised but absent** (#27): heartbeat does not re-fetch; headless Worker has no resolution UI.
6. **Heartbeat hostname fallback** (#11): devices page misleads shopkeepers about printers.
7. **Contract catalogue drift** (#2/#35): regenerate artifact with truthful `failedJobs`/`pdfSha256`/queue-v2 events; byte-copy to PrintEXE + C# tests in the same commit.
8. **Verifier asymmetry** (#9) and **razorpay channel** (#36): small security/UX holes.
9. **Divergent poll cadences** (#13): three different intervals in one client.
10. **P1-14 migration chain** (§2): still blocks `test:postgres` tier and fresh-DB `migrate deploy`; production continues on `db push`-synced schema.

## 5. Known blockers (external)

- **B-1 Physical validation**: no Windows machine / physical printer in this environment. PrintEXE is validated by its Windows CI (real WPF startup smoke, UIA probe, MSI matrix) and source review; anything requiring physical printing is reported unverified, never simulated.
- **B-2 Production gateway**: no access to production Caddy/Vercel config from here; realtime path fix may require deployment-side change (reported, not bypassed).
- **B-3 Payment sandbox**: provider sandboxes unavailable; payment flows verified via unit/contract tests + simulate endpoints only.
- **B-4 P1-14**: migration-chain repair must not touch already-applied production history (surgical, forward-compatible fix required).

## 6. Environment reproducibility (fixed this phase)

`docs/STAGING_TESTS.md` §A recipe failed on a fresh sandbox because `/var/run/postgresql` does not exist — `initdb`+start now sets `unix_socket_directories = '/tmp'`. Databases needed for the green unit baseline: `printshop_staging`, `printshop_test`, `printshop_ci` (schema via `prisma db push --skip-generate`, NOT `migrate deploy` — P1-14).

## 7. Phase 0 verdict

Both repositories are healthy, CI-green, contract v1.1-aligned, and safe to build upon. The dominant defect is the **task-aware PC payload** (risk #1) — it is the program's first implementation priority after the contract phase. No production data, code, or infrastructure was modified during this audit (SaaS docs only).
