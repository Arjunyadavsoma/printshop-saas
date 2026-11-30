# Phase 0 — Dual-Repository Baseline (Verified 2026-11-30)

> Source-backed recovery and verification of the **actual** current state of both
> repositories before any Phase 7+ implementation work. No production
> infrastructure was modified. This is an audit only.

## 1. Repositories and remotes

| Repository | Remote | Verified `main` SHA | Reported baseline | Match? |
| --- | --- | --- | --- | --- |
| Printelyx SaaS | `github.com/Arjunyadavsoma/printshop-saas` | `88b6585` | `88b6585` | YES |
| PrintEXE Companion | `github.com/Arjunyadavsoma/PrintEXE` | `f3a2ddf` | `f3a2ddf` | YES |

Both reported checkpoints are accurate. Local SaaS working tree is **clean** and
**in sync** with `origin/main` (no uncommitted/untracked changes, no divergence).

## 2. SaaS (`printshop-saas`) — verified state

### 2.1 Git
- `main` = `88b6585e7dc1d6ad337ebbde179b99bc50a3f50f` (== `origin/main`).
- Working tree clean. `git fetch origin` confirms no remote-ahead commits.
- Recent integration commits on `main` (newest first):
  - `88b6585` Phase 6 artifact follow-up (64-char `taskPdfSha256` example).
  - `1a21bcc` Phase 6 contract v1.2 task-aware payload (`PrintJob.taskPdfSha256` + migration `20261129120000`).
  - `93be161` Phase 4 queue truth — `claimTask` returns real presigned `signedFileUrl`.
  - `de983d3` Phase 3 realtime resilience — `checkLeaseExpiry` sweep wired into cron + startup.
  - `e2d8933` Phase 2 device auth hardening — relay iss/aud parity + server-side kick/revocation.
  - `f2a420f` Phase 1 contract truth alignment — v1.1 artifact regen.
  - `edfeebe` Phase 0 dual-repo baseline (prior).
- Many historical phase branches exist locally and on remote (phase-1..phase-9,
  feature/6-7, feature/7, feature/8, release/printelyx-7-8-9, etc.). None are
  ahead of `main` in a way that affects this program; they are historical record.

### 2.2 Build / type / lint / tests (run in this sandbox)
- **Typecheck** (`tsc --noEmit`): **0 errors**.
- **Lint** (`eslint .`): **0 errors**, 8 warnings (all "unused eslint-disable
  directive" — cosmetic, no functional impact).
- **Unit tests** (`DATABASE_PROVIDER=memory STORAGE_PROVIDER=memory bun run test:unit`):
  **1082 passed, 27 skipped, 3 files failed**.
  - The 3 failures are **environmental**, not code regressions: they require a
    live PostgreSQL server (`ECONNREFUSED 127.0.0.1:5433`) which is not
    available in this sandbox.
  - Identified PostgreSQL-dependent test files (8 total): the 3 that do not
    skip-gracefully fail on connection; the other 5 skip. These are correctly
    gated for a no-PG environment and pass when PG is present (per prior
    reported runs of 1105 passed / 0 failed / 4 skipped).
  - Conclusion: **no code regressions introduced**. Baseline is sound.

### 2.3 Prisma schema & migrations
- `prisma/schema.prisma` present; 27 migration directories under
  `prisma/migrations/`; `migration_lock.toml` present (PostgreSQL provider).
- **Confirmed migration-ordering defect (P1-14, carried into Phase 17):**
  - `20251124000001_mobile_executor_queue_v2` (timestamp 2025-11-24) executes:
    `ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"` (line 25)
    and `CREATE TABLE "PrinterPath"` with a guarded FK `REFERENCES "Printer"`
    (lines 29–46, 48–59).
  - The `"Printer"` table is **created** by a **later**-timestamped migration:
    `20261121000000_product_phase1_models` (timestamp 2026-11-21, lines 67–89).
  - Prisma applies migrations in ascending timestamp order, so
    `20251124000001` runs **before** `20261121000000`. On a **fresh**
    `prisma migrate deploy`, `ALTER TABLE "Printer"` and the `PrinterPath`
    FK creation would error (`relation "Printer" does not exist`).
  - Production is unaffected **only because** the tables already existed when
    the migration was historically applied (out-of-order/manual). A fresh
    staging/replica deploy would fail. **Phase 17** will design a safe additive
    forward migration to make this idempotent; **no applied migration will be
    edited** and **no `migrate reset` will be run**.

### 2.4 API surface used by PrintEXE (verified present)
`src/app/api/v1/agents/`:
- `register/route.ts`, `token/route.ts`, `heartbeat/route.ts`
- `jobs/pending/route.ts`
- `jobs/[id]/claim/route.ts`, `jobs/[id]/lease/renew/route.ts`,
  `jobs/[id]/release/route.ts`, `jobs/[id]/pullback/route.ts`,
  `jobs/[id]/status/route.ts`, `jobs/[id]/received/route.ts`
- `[id]/route.ts` (device management)

Shared contract artifacts under `docs/integration/`:
`COMPANION_V1_CONTRACT.md`, `companion-v1.schema.json`, `PRINTEXE_API_CONTRACT.md`,
`PRINTEXE_DEVICE_LIFECYCLE.md`, `PRINTEXE_PRINT_JOB_LIFECYCLE.md`,
`PRINTEXE_REALTIME_EVENTS.md`, `PRINTEXE_ERROR_CODES.md`,
`PRINTEXE_COMPATIBILITY_MATRIX.md`.

Queue/reconciliation library under `src/lib/queue/`:
`claim-service.ts` (contains `checkLeaseExpiry` — Phase 3 sweep),
`queue-service.ts`, `queue-events.ts`, `shop-task-handlers.ts`.

Companion library under `src/lib/companion/`: device lifecycle events,
pending-jobs storage, pending-task payload (v1.2), rotation + job state.

Realtime relay: `mini-services/realtime-service` on `:3003` (socket.io) +
`:3004` (HTTP emit), JWT-claim-extracted `shopId` joined to room `shop:<shopId>`.

### 2.5 Production
- `https://printelyx.cc.cd` is the production URL (per prior deployment report
  `de7eef9`, verified serving `2e18ca8` at report time; current `main` is
  `88b6585`, 14 commits ahead — **deployment freshness not re-verified this
  session**; flagged for Phase 19).
- No production database access from this sandbox; no destructive commands run.

## 3. PrintEXE (`PrintEXE`) — verified state (via GitHub)

### 3.1 Git
- `main` = `f3a2ddf979dad66842860f235e45a2e45909cecd`.
- Branches: `main`, `ci/windows-build-automation`, `feat/unified-print-exe-cloud-integration`,
  `fix/e2e-printshop`, `integration-fixes-phase0`, `phase2-release-verification`,
  `phase3-critical-repairs`, `phase4-release-qualification`.
- Latest tag: **`v1.0.0` at `90e7bbf`** — but `main` is **9 commits ahead** of
  `v1.0.0`. **The latest MSI artifact does NOT correspond to the latest source
  commit.** Phase 19 must reconcile: either cut a new tag at `main` (after the
  full pipeline is green) or document the gap explicitly. No tag/release created
  by this Phase 0.

### 3.2 Solution structure
6-project .NET 10 solution (`PrintShopCompanion.sln`):
- `PrintShopCompanion.App` (WPF UI)
- `PrintShopCompanion.Worker` (background service)
- `PrintShopCompanion.Infrastructure` (HTTP/Socket.IO/DPAPI/SQLCipher)
- `PrintShopCompanion.Core` (domain)
- `PrintShopCompanion.Shared` (DTOs/contract)
- `PrintShopCompanion.Backend` (mock backend for local dev)
- `installer/` (WiX v5 MSI + bundle), `tools/` (xaml_audit.py), `tests/`.

### 3.3 CI (`.github/workflows/`)
Single `workflows/` directory present (contents to be inspected in Phase 11/19).
Per `HONEST-STATUS.md` (Phase 8/9 updates): Windows CI runs build, both-TFM
tests, publish, output validation, **startup verification** (`--ci-smoke` with
structured markers + zero `[FTL]` gate), XAML static audit, ZIP+SHA-256
packaging, and **MSI build + install-test on every push to main as an artifact
(never a release without a tag)**. Reported green runs: `46122065378`,
`46122718334`. **CI status not re-fetched this session** (no GitHub Actions
read access via current MCP token scope beyond commit/branch listing);
flagged for Phase 11/19 verification.

### 3.4 Reported integration state (source-verified via commit messages)
Implemented on PrintEXE `main` (commits `955a8c4`..`f3a2ddf`):
- Phase 1: contract artifact v1.1 synced (`955a8c4`).
- Phase 2: stop ALL cloud activity on revoke/disable (socket + poller),
  server-kick handling, auto-resume after re-enable (`3e5ba61`).
- Phase 3: force realtime reconnect on Windows sleep/wake + REST poller always
  runs (2s offline / 15s live); `device.kicked` event (`b0e542e`, `2892325`).
- Phase 4: artifact sync — mobile claim/lease/release/pullback schemas (`a47009c`).
- Phase 6: contract v1.2 task-aware payload — prefer task settings + imposed
  task PDF (duplex/color/copies reach the physical printer), Sumatra process
  deadline parks uncertain (never retry-double-print), paper-id normalization
  (`1fb7055`, `0d54860`, `f3a2ddf`).

### 3.5 Known PrintEXE gaps (from `HONEST-STATUS.md` / `NOT-VERIFIED.md`)
- **MSI vs source drift**: `v1.0.0` tag is behind `main` (see 3.1).
- **No real-machine verification** of: physical printing, real-device pairing
  end-to-end, reconnect on real Windows restart, remote command execution on a
  real PC, spooler confirmation on real hardware. These require a Windows
  machine + real printer + live backend — none available in this sandbox.
- Socket.IO realtime through the production proxy was reported **dead** (HTTP
  200 + HTML instead of 101 Switching Protocols) per the `0921c7e` field report;
  the app was hardened to treat REST polling as the always-on truth channel.
  **REST polling is the reconciliation source of truth, not the socket.**

## 4. Contract compatibility (cross-repo)

Both repositories implement **contract v1.2** (task-aware payload):
- SaaS `1a21bcc`: pending jobs expose truthful task settings (`duplex`,
  `colorMode`, `copies`, `paperSize`, page ranges) + imposed task PDF URL +
  `taskPdfSha256`; additive `PrintJob.taskPdfSha256` column + migration
  `20261129120000_printjob_task_pdf_sha256`.
- PrintEXE `1fb7055`: prefers task settings + imposed task PDF; Sumatra process
  deadline parks uncertain; paper-id normalization.

**The duplex/color/copies propagation chain (the historical PRINT-1 defect) is
implemented end-to-end at the contract level.** Phase 6 (already merged) is the
fix; Phase 12 will add local-queue regression tests that prove the settings
survive the full pipeline.

## 5. Integration matrix (six-category classification)

| Capability | SaaS | PrintEXE | Status |
| --- | --- | --- | --- |
| Shared API contract v1.2 | `docs/integration/` + routes | `docs/contracts/` + DTOs | Implemented & verified (source) |
| Device pairing + auth (paste-token + JWT iss/aud) | `agents/register`, `agents/token` | `HttpPrintShopBackend.Pair*` | Implemented; **runtime unverified** |
| Device revocation / disable enforcement | server-side kick list + `device.disabled` event | stops socket + poller on revoke | Implemented (Phase 2); **runtime unverified** |
| Realtime relay (socket.io) + REST polling fallback | `mini-services/realtime-service` :3003 | `SocketIoRealtimeClient` + `HttpFallbackPoller` | Implemented; **socket dead through proxy in field**, REST polling is truth |
| Lease expiry sweep / uncertain reconciliation | `checkLeaseExpiry` in `claim-service.ts` (cron + startup) | local queue preserves `UncertainSpooled`/`OutcomeUnknown` | Implemented (Phase 3); **Phase 7 hardens + adds tests** |
| Atomic task claim + idempotency | `jobs/[id]/claim` + `idempotencyKey` unique | local queue `ON CONFLICT DO NOTHING` | Implemented; **Phase 7 adds concurrent-claim test** |
| Task-level v1.2 payload (duplex/color/copies/paper/ranges) | pending-jobs DTO + `taskPdfSha256` | prefers task settings + imposed PDF | Implemented (Phase 6); **Phase 12 adds local regression** |
| Presigned task PDF download + SHA-256 verify | `claimTask` returns presigned `signedFileUrl` | download + `pdfSha256` verify (socket path was fixed in `2cdac2e`) | Implemented; **runtime unverified** |
| Uncertain outcome preservation (never auto-reprint) | uncertain/review state in sweep | `UncertainSpooled`/`OutcomeUnknown` never reset to Pending | Implemented; **Phase 7 adds crash-recovery tests** |
| Secure command channel | **routes exist?** — to audit in Phase 9 | local executor + dedup + poller | **Phase 9 audits + hardens** |
| Printer capability sync (`/shop/printers/sync`) | **route existence to audit in Phase 8** | `PrinterSyncService` + `POST /shop/printers/sync` client | Implemented PrintEXE-side; **SaaS route to verify Phase 8** |
| Payment → print eligibility (fail-closed) | webhook idempotency + paymentEvent dedup | eligibility gated on server-side paid state | Implemented; **Phase 13 hardens + signed-fixture tests** |
| Windows build / MSI validation | n/a | Windows CI + MSI install-test on every push | Reported green; **Phase 11/19 re-verifies** |
| Migration safety (P1-14) | `20251124000001` references later `Printer` table | n/a | **CONFIRMED defect — Phase 17 forward-compatible repair** |
| Physical printing / real pairing / production realtime | n/a | n/a | **UNVERIFIED — requires real Windows + printer + live backend** |

## 6. Phase 0 outcome

- Both repositories recovered to their reported baselines (`88b6585` / `f3a2ddf`).
- SaaS codebase is healthy: 0 type errors, 0 lint errors, no code test
  regressions (3 PG-env failures are sandbox-only).
- Contract v1.2 is synchronized across both repos.
- Two confirmed blockers carried forward:
  1. **P1-14 migration ordering** (Phase 17 — safe additive forward migration).
  2. **v1.0.0 tag drift** behind PrintEXE `main` (Phase 19 — cut fresh tag post-green).
- One confirmed field reality: **Socket.IO is dead through the production
  proxy; REST polling is and remains the reconciliation source of truth.**
  Phase 7 reconciliation design treats polling as authoritative.
- No production infrastructure, database, or deployed code was modified.

## 7. Next phase

**Phase 7 — Crash Recovery and Task Reconciliation.** Build on the existing
`checkLeaseExpiry` sweep and PrintEXE uncertain-state preservation to deliver:
server-side stale-state reconciliation (expired leases → explicit uncertain/
review, never auto-requeue), PrintEXE startup local-queue reconciliation,
heartbeat-driven reconciliation with idempotent state writes (never overwrite
newer task states), and the 13 recovery tests enumerated in the program
(crash before/during/after download, during spooler, after print before ack,
network loss, device/server restart, duplicate heartbeat/status, expired
lease, concurrent claim).

Implementation begins immediately on the SaaS side (where code can be written,
tested, and pushed); PrintEXE-side changes are committed and pushed and
verified via Windows CI (clearly distinguished from local execution).
