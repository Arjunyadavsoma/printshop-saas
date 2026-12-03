# API Contracts — Unified Multi-Device Control

**Program:** Printelyx Unified Multi-Device Control · **Phases:** 5–11
Every change is ADDITIVE (ADR-15.1): new optional fields, new routes, new command types. The installed agent base (v0.0.318+) keeps working unchanged.

---

## 1. Shopkeeper (account-JWT) surface — new routes

### `GET /api/v1/shops/me/printers` (ADR-9)
Shop-wide printer inventory grouped by owning device. Each printer: identity (`printerId`, `systemName`, `displayName`), CUPS-vocabulary state (`state`, `stateReasons[]`), capability pairs (`supportedColorModes[]+defaultColorMode`, `supportedDuplex[]+defaultDuplex`, `supportedMedia[]+defaultMedia`), enablement, freshness (`lastReportedAt`), and the desired-vs-applied config state (`desiredVersion`, `appliedVersion`, `pendingConfig` flag). The owning device carries presence (`connectedToControl`, `lastSeenAt`, `isOnline`) and `stateReasons` from the device tier.

### `PATCH /api/v1/shops/me/printers/:id` (ADR-9/10)
Renames a printer (server-owned display name — `rename_printer` agent commands ack it). Validation: tenant-scoped; displayName ≤ 200 chars.

### `PUT /api/v1/shops/me/devices/:deviceId/config` (ADR-10)
Authors the device's desired configuration: `acceptNewJobs`, `defaultPrinterId`, `processingPrefs`. **Versioned + monotonic**: the server bumps `DeviceConfigState.version`; the agent rejects stale versions. Response carries the new version. Tenant-scoped: the device must belong to the caller's shop.

### `POST /api/v1/shops/me/devices/:deviceId/commands/:commandId/cancel` (ADR-7.4)
Cancels a non-terminal command (requested/delivered/accepted/executing → `cancelled`). Terminal states and mid-flight `executing` commands with physical side effects are refused — the agent's own terminal-state protection remains the second gate.

## 2. Shopkeeper surface — changed routes

| Route | Change |
|---|---|
| `POST /shops/me/devices/:id/commands` | Registry-driven: 23 types; per-type server-side zod validation at issue time; capability gate (16 v2 types require `commands.v2` — actionable error when absent); `printerId`/`jobId` payloads resolved tenant-scoped AND cross-device (a printer command must target a printer owned by THAT device); `deliveries` starts at 0. |
| `GET /shops/me/devices` | Each device now carries `connectedToControl` (live socket OR poll within the 45 s grace — ADR-8). |
| `GET /shops/me/jobs` · `POST /shops/me/jobs/:jobId/resolve` | Auth-surface consistency (baseline defect #5): migrated from inline JWT checks to the standard `withAuth` middleware (owner/operator/staff) — same principal resolution, user-existence + stale-shop-scope defenses. No behavior change for valid callers. |
| `GET /sync/pull` · `POST /sync/push` · `GET /sync/status` | **FROZEN** (ADR-15.5) — functional for the installed base, no new features; the canonical sync spine is the rev-cursor `shop-snapshot`. |

## 3. Device (device-token) surface — new routes

### `GET /api/v1/companion/device-config` (ADR-10)
The agent pulls its desired config: `{ version, desired, issuedAt, author }`. `version` is monotonic per device; the agent applies only newer versions. 401/403 classification identical to every other device route.

### `POST /api/v1/companion/device-config/ack` (ADR-10)
The agent reports the applied version: `{ appliedVersion, applyError? }`. **Monotonic acks only** — an ack for a version older than the recorded applied version is absorbed (idempotent convergence).

## 4. Device surface — changed routes

| Route | Change |
|---|---|
| `GET /companion/commands` | Capability filter (v2 types are only delivered to agents that advertised `commands.v2`) + `deliveries` counter increment. |
| `GET /agents/jobs/pending` | ADR-11: excludes jobs in delivery backoff; offer sliced to the device's remaining in-flight capacity (max 5 active claims). Response shape unchanged. |
| `POST /agents/jobs/:id/status` (claim path `status:'printing'`) | ADR-11: backoff guard (`skipped:true` with reason when the job is in its ladder window), in-flight cap guard (same skip semantics), claim counts the delivery (`attempts+1`) and clears `nextClaimAt`. |
| `POST /agents/jobs/:id/release` | ADR-11.1: release paces re-claim (`nextClaimAt` = now + ladder rung by delivery count); a job at the ladder cap (5 deliveries) parks TERMINAL `failed` with machine-readable reason — never requeued. Uncertain states remain unreleasable (unchanged guard). |
| `GET /companion/shop-snapshot` | Unchanged on the wire (cursor mode pre-existed); the agent NOW uses it (see §5). |

## 5. Schema changes (additive only)

| Migration | Change |
|---|---|
| `20261202120000_devicecommand_deliveries` | `DeviceCommand.deliveries Int @default(0)` + index. |
| `20261202130000_printer_desired_state` | Printer CUPS-vocabulary columns (`stateReasons`, capability pairs) + `DeviceConfigState` model (`agentId @unique`, `version`, `desired` JSON, `appliedVersion`, `appliedAt`, `applyError`). |
| `20261203100000_printjob_delivery_ladder` | `PrintJob.nextClaimAt DateTime?` + `@@index([status, nextClaimAt])`. |

Each ships with an idempotent `scripts/ensure-*.sql` deploy guard (safe to run on any schema state).

## 6. Agent-side wire contracts (PrintEXE)

| Contract | Direction | Notes |
|---|---|---|
| `CommandType` (23 types) | server → agent | Mirrors the SaaS registry exactly; lockstep drift-guard tests both sides. `commands.v2` advertised at register + heartbeat. |
| `GetShopSnapshotDeltaAsync(cursor)` | agent → server | `GET /companion/shop-snapshot?cursor=R`. Full mode replaces state wholesale (`full:true` + orders + analytics + cursor); delta mode applies `changes[]` (`order.updated` carries the full order; `order.deleted`/`job.*` carry entity ids; `shop.updated` informational). Agent resets its cursor on any delta failure — next tick self-heals with a full pull. |
| `GetDeviceConfigRawAsync` / `AckDeviceConfigAsync` | agent → server | Desired-config pull/ack (ADR-10). Default interface methods — test fakes keep compiling. |
| Credential bundle | local | **Single format** (JSON bundle, DPAPI CurrentUser): `StoredCredentials { session?, deviceToken?, machineId? }`. Legacy raw-token plaintext migrates transparently on read; a session-only bundle restores as unpaired (decided locally, zero network). |
