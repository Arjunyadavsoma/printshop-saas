# Command Reference — The 23-Type Durable Command Registry

**Program:** Printelyx Unified Multi-Device Control · **Phase:** 6 (ADR-7)
**Canonical source of truth:** `src/lib/commands/command-types.ts` (SaaS) · `CommandType` in `PrintShopCompanion.Core/Models/CommandModels.cs` (agent) — the two are kept in lockstep by drift-guard tests on both sides.

---

## 1. Substrate (unchanged, ADR-7 KEEP)

- **Model:** `DeviceCommand` — persisted row per command; `payload` ≤16 KB JSON; `idempotencyKey @unique`; `expiresAt` TTL; `deliveries` counter (ADR-7.3 observability); status `requested → delivered → accepted → executing → succeeded|failed|outcome_unknown` plus terminal `expired|cancelled|rejected`.
- **Issue:** `POST /shops/me/devices/:id/commands` (account JWT, owner/staff). Disabled device refused. Realtime nudge `device.command.issued` is advisory — delivery is poll-based (ADR-6).
- **Agent pull/report:** `GET /companion/commands` (device token; flips `requested→delivered`, first-wins conditional update; capability-filters v2 types), `POST /companion/commands` (idempotent on terminal states; `outcome_unknown` never re-executed).
- **Cancel:** `POST /shops/me/devices/:id/commands/:commandId/cancel` (non-terminal only).
- **Agent execution:** `CommandPoller` (2–3 s) + `DurableCommandStore` (crash-safe: `executing` at crash → `outcome_unknown`) + `CommandExecutor` (allowlist, expiry, 64 KiB cap, `authorizedBy` required for `test_print`).

## 2. Server-side validation (ADR-7.2)

Every type carries a zod schema validated AT ISSUE TIME — malformed payloads are rejected before they ever reach a device (the agent's own checks remain as defense-in-depth). Entity-referencing payloads (`printerId`, `jobId`) are resolved tenant-scoped by the issue route: a cross-shop or cross-device reference is rejected with 404/validation error, never forwarded.

## 3. Capability gating (ADR-15)

The 16 new types require the `commands.v2` capability, advertised by the agent at register + heartbeat. The issue route rejects up-front with an actionable "update the app" error when the target agent did not advertise it; the poll route filters as defense-in-depth. **The legacy 7 stay ungated forever** — installed agents (v0.0.318+) keep working unchanged and simply never receive new types.

## 4. The registry

### Read-only (group `readonly`) — TTL 120 s, no side effects, retryable

| Type | Cap | Payload | Notes |
|---|---|---|---|
| `diagnostics` | — | `{}` | Redacted diagnostics bundle (pre-existing). |
| `get_device_status` | v2 | `{}` | Machine/OS/app version + link state summary. |
| `get_printer_inventory` | v2 | `{}` | Full discovered inventory (same mapper as sync push). |
| `get_printer_status` | v2 | `{ printerId, systemName }` | One printer's live status; missing systemName → honest failure. |
| `get_queue_summary` | v2 | `{}` | Local queue counts by state. |
| `get_application_version` | v2 | `{}` | Running version (update-surface evidence). |

### Configuration (group `configuration`) — desired-state where marked (idempotent, converges)

| Type | Cap | Payload | Notes |
|---|---|---|---|
| `refresh_printers` | — | `{}` | Re-enumerate + push inventory (pre-existing). |
| `rename_device` | v2 | `{ deviceId, name }` | **Server-owned state** — agent acks; the SaaS row is authoritative (ADR-10). |
| `rename_printer` | v2 | `{ printerId, systemName, displayName }` | Server-owned state — agent acks. |
| `set_default_printer` | v2 | `{ printerId, systemName }` | Resolved by systemName on the agent; sets the Windows default. |
| `enable_printer` / `disable_printer` | v2 | `{ printerId, systemName }` | Server-owned Printelyx-enablement — agent acks; dispatcher gate honors it. |
| `apply_printer_configuration` | v2 | `{ printerId, systemName, config }` | Applies local print defaults (color/duplex/paper policy). |
| `refresh_configuration` | v2 | `{}` | Pull + apply the latest `DeviceConfigState` desired version. |

### Processing (group `processing`)

| Type | Cap | Payload | Confirmation | Notes |
|---|---|---|---|---|
| `pause` / `resume` | — | `{}` | no | Desired-state job acceptance toggles (pre-existing). |
| `restart_cloud_connection` | v2 | `{}` | **yes** | Agent forces socket reconnect (wired for real to `ForceReconnectAsync`). |
| `request_safe_sync` | v2 | `{}` | no | Agent performs an immediate out-of-band sync tick. |
| `request_application_restart` | v2 | `{}` | **yes** | ADR-14.4 safe restart: **never mid-print** — the agent's in-flight guard defers with an honest reason; the restart relaunches via a detached `Wait-Process` helper after clean shutdown. |

### Queue (group `queue`)

| Type | Cap | Payload | Notes |
|---|---|---|---|
| `cancel_job` | — | `{ jobId }` | Server-side safety: cancellable ONLY pre-spooler (`queued|dispatched`); never `printing` (paper may have come out), never uncertain. |
| `retry_job` | — | `{ jobId }` | Server-side safety: only `failed` jobs; uncertain/needs_review requires operator resolution. |
| `request_queue_refresh` | v2 | `{}` | Agent re-enumerates the local queue and reports a summary. |

### Testing (group `testing`)

| Type | Cap | Payload | Confirmation | Notes |
|---|---|---|---|---|
| `test_print` | — | `{ printerId, authorizedBy }` | **yes** | `authorizedBy` (operator name) REQUIRED — never silently prints paper. Uncertain outcome → needs_review, never auto-repeated. |

## 5. Retry-safety classification (program brief §9.4)

| Class | Types | Rule |
|---|---|---|
| Desired-state (re-issue safe) | pause, resume, rename_*, set_default_printer, enable/disable_printer, apply_printer_configuration | Converges to the desired state; the desired-state record is the durable source of truth (ADR-10). |
| Read-only | diagnostics, get_* | No side effect; retry freely. |
| Verify-before-retry | cancel_job, retry_job | Server-side state checks at issue time; agent verifies current state before acting. |
| Confirmation-gated | test_print, restart_cloud_connection, request_application_restart | Explicit UI confirmation; authorizedBy recorded for test_print. |
| Uncertain-result | any command whose execution ends in `outcome_unknown` | NEVER auto-retried (DurableCommandStore crash semantics); operator resolution only. |

## 6. Prohibited forever (program brief §9.6)

Arbitrary shell / PowerShell execution, file-system access, remote desktop, driver installation, registry access, executable download-and-run, OS shutdown/restart. These are **not commands and never will be** without a separate security review — the allowlist architecture makes them unrepresentable: the issue route validates against the registry, the agent rejects non-allowlisted types, and neither side has any code path that could execute them.

## 7. Delivery-loop observability & pacing

- `deliveries` counter per command (how many poll hand-offs occurred).
- Job claims are **deliveries** in the NATS sense (ADR-11.1): released jobs re-enter claimability through a capped backoff ladder (30 s / 2 m / 5 m / 15 m; 5 deliveries → terminal `failed` with reason — never an infinite re-offer loop; uncertain states are never ladder-parked).
- Per-device in-flight cap (ADR-11.2): at most 5 active claims per device across both claim paths (mobile lease claims + PC status-claims); the pending offer and both claim routes enforce it.
