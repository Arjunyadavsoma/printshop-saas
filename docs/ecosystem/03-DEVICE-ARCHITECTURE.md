# Deliverable 4 — Device Architecture

**Posture.** The target device architecture is **already ~80% built and production-deployed** (ADR-001, the device-linking program, the 2026-12-01 incident remediation). This document states the target, marks what exists (VERIFIED), and specifies the remaining gaps. Nothing here proposes replacing shipped components — the industry research (Deliverable 3 §1) and ADR-001 settled the identity model.

---

## 1. Ownership boundaries (target = current, restated as contract)

| Domain | Authority | Current status |
|---|---|---|
| Accounts, shop membership, roles, device registry, device authorization, credential lifecycle, printer inventory *records*, desired config, command records, cloud job lifecycle, subscription status, entitlements, audit | **SaaS (PostgreSQL)** | ✅ Shipped |
| Local printer discovery/config, physical availability observations, local print queue, print execution, spooler results, local diagnostics, device health, **local encrypted queue** | **PrintEXE (Windows)** | ✅ Shipped (SQLCipher queue, SpoolerOutcomeTracker, DiagnosticsService) |
| Website & Android | Management/monitoring/subscription/remote-command-request interfaces only; never bypass SaaS authorization to control Windows | ✅ Web shipped; Android shopkeeper app future (current android-app is consumer-only) |

## 2. Login + device registration sequence (target vs shipped)

**Target (Master Prompt §4.2):** PrintEXE login → SaaS account auth → shop membership validation → installation recognized/registered → credentials created/persisted → cloud connect → state reconcile → services start → Online.

**Shipped (VERIFIED):** identical, with one deliberate nuance — registration is an **explicit "Link this device" action after login**, not automatic. This nuance is a security decision (rule R4 "nothing auto-mints devices"; Tailscale-style human approval compressed into "the human is already authenticated in-app"), it satisfies the Master Prompt's UX bar (no token copy, no pairing code, no manual IDs/ports), and it is **retained**. Recommended refinement (not regression): make Link **one click on first run** with the device name pre-filled from the machine name (editable), so the normal journey is: install → sign in → name device → Link → done.

Edge cases — all handled today (VERIFIED): repeated login (bundle merge preserves device token), reinstall (machineId persistence softens dedupe; explicit re-link), lost/corrupted credentials (`.bak` restore, DeviceRejected → explicit re-link), expired credentials (single-flight refresh + confirmed-401 revocation), revoked devices (dual-path: socket kick + heartbeat 401 self-discovery), account logout (session cleared, device credential preserved), account switching (session replace; device token survives — shop changes on the *account* are resolved server-side at register), disabled/suspended shops (device disabled → 403 `DEVICE_DISABLED`, credential kept, 60 s recovery probe).

**OAuth Authorization Code + PKCE evaluation:** the existing architecture's account-authorized registration over TLS with a one-time token return is functionally equivalent in threat coverage for a first-party app (the account JWT proves human authorization; TLS protects issuance). PKCE's advantage applies to third-party clients on shared browsers. Verdict: **do not add** — it would restructure both codebases for zero marginal security in this trust model. Device Authorization Grant: **rejected** (recreates manual pairing).

## 3. Device identity & credential lifecycle — shipped, plus targeted upgrades

Shipped (VERIFIED): 256-bit CSPRNG token, `v2:` peppered-HMAC at rest, DPAPI CurrentUser on client, never logged (redactors both sides), never re-exposed after issuance, rotation endpoint with optimistic lock + 10-min read-only overlap, revocation (row delete) + disable (soft), recovery states (T1–T22 state machine), machineId dedupe hint, per-PID atomic writes + round-trip verify + `.bak`.

Targeted upgrades (Stage 2):
1. **Close the dual-format credential-file collision** (Audit §14.2) — separate the JSON bundle (`credentials.dat`) from the v1-contract raw-token path, or teach `RestoreAsync` to parse the bundle. Runtime-verify before v1.0.3.
2. **Register-body null serialization** (Audit §14 / §13) — use the null-omitting serializer on `agents/register`; add a null-strict assertion to the CI fake.
3. **Rotation recovery after interrupted rotation:** the 10-min overlap + single-flight client covers the practical window; add a startup "rotation completion" probe (client already rotates stale credentials >30 days at startup — keep).
4. **Replay protection:** tokens are bearer over TLS; server-side per-agent rate limit + revocation lists bound abuse. No nonce protocol added (ADR-001 O5 rejected).

## 4. Multiple installations per shop — shipped + one printer-identity refinement

Shipped: per-installation `PrintAgent` rows; `Printer` (logical) + `PrinterPath` (per-agent route: WINDOWS_QUEUE | LAN_IPP | RAW9100, merged by `printerUuid`); device-count entitlement gating at register/pair with TOCTOU backstop; rename/remove/replace handled through printer sync (`POST /shop/printers/sync`, 5-min periodic + spooler-watch + command-triggered).

Refinements (Stage 2):
- **Never identify printers by display name** — already enforced by `@@unique([shopId, systemName])` + `printerUuid` merging. Add: when a Windows queue name changes, match by `printerUuid`/driver+port fingerprint before creating a new row; surface "renamed vs replaced" in the printer sync diff.
- **Desired vs reported state (§7)** is the missing half of printer configuration management.

## 5. Presence & connection monitoring — normalize what exists

Current (VERIFIED): boolean `isOnline` + `lastSeenAt` refreshed on every authenticated call; 15 s client heartbeat (server recommends 30 s); 90 s stale sweep (startup + daily cron); read-side tiers fresh(<45 s)/stale(<5 min)/offline; device-health labels for dashboards; socket-level ping/pong (25 s/60 s).

Target (adopting the Master Prompt's proposed states, mapped onto the existing read model — **no schema change needed for the core**):

| Target state | Derivation (server, read-side) | Notes |
|---|---|---|
| Online | lastSeen < 45 s | heartbeat/call within freshness |
| Delayed | 45 s – 90 s | sweep not yet flipped |
| Offline | > 90 s (flag flipped) | display: "Device offline or not responding." — never claim powered-off |
| Reconnecting | client-reported via heartbeat field `connectionState` (additive) | PrintEXE knows its socket state |
| AuthenticationRejected / Revoked / Disabled | 401/403 class + row state | already distinct codes client-side; surface in dashboards |
| Updating | heartbeat `updateState` field (additive) | updater is client-side today; report its state |
| Unknown | never seen / data missing | existing honest default |

Changes: (a) single source of constants (`presence.ts`) replacing the drifted 15/30/45/90 s values — propose **heartbeat 15 s (client, unchanged), recommended 30 s (server hint), fresh < 45 s, stale < 90 s, offline ≥ 90 s**, sweep interval tightened to every 5 min via the existing cleanup cron (not just daily) — the cron already runs */5 via GitHub Actions; (b) additive heartbeat fields (connectionState, updateState); (c) presence records already carry lastHeartbeat/version/deviceID/lastError — extend DiagnosticsService snapshot to include them (already largely present).

## 6. Synchronization architecture — consolidate onto the outbox

Keep: PostgreSQL authoritative; REST snapshots + reconciliation; Socket.IO realtime notification; durable server-side commands; revision-based sync; idempotent updates; reconnection recovery. No broker (settled).

**Consolidation decision:** Gen-1 timestamp-cursor sync (`sync/pull|push|status` over `DeviceSyncState`) and Gen-2 outbox (`Shop.syncRev`/`SyncEvent` via `companion/shop-snapshot`) coexist. Target: **Gen-2 becomes the only pull path**; `sync/push` (Customer bidirectional, last-write-wins) remains the only push path (it is orthogonal — client-originated writes). Concretely:
1. Extend `SyncEvent` kinds additively for anything PrintEXE must react to (e.g. `subscription.updated`, `printer.desired_config`).
2. `companion/shop-snapshot` gains a `subscription` block (entitlement snapshot + plan status) so Windows renders the same server-computed commercial state as the web (Master Prompt §9.4).
3. Deprecate `sync/pull` for PrintEXE (keep for legacy agents until telemetry shows zero usage; then remove) and fold `sync/status` fields into heartbeat/`agents/me`.
4. `DeviceSyncState` repurposed as the per-device outbox cursor (integer rev, replacing the ISO timestamp) — one cursor per device, one system.

## 7. Desired vs reported configuration — new (the genuine gap)

New capability, built on existing tables: add `desiredConfig Json?` + `configRev Int` + `configAckRev Int?` to `Printer` (or a `PrinterConfigRevision` child table if history is needed); PrintEXE acknowledges applied revisions via a new `POST /api/v1/agents/config/ack { printerId, configRev, appliedAt, error? }`; failures retain the error and report actual state — **a server-accepted command never implies applied configuration** (matches Master Prompt §4.7). The command catalogue's printer-settings commands (§8) write desired config and let sync/ack reconcile — this is safer than fire-and-forget commands for stateful changes.

## 8. Remote command architecture — shipped core, expanded catalogue

Shipped (VERIFIED): durable `DeviceCommand` rows (allowlist, payload-validated per type, full lifecycle `requested→delivered→accepted→executing→succeeded|failed|outcome_unknown|expired|cancelled|rejected`, idempotency keys, terminal-state protection, expiry 10 min, initiatedBy audit, per-device fetch + report endpoints, Socket.IO `device.command.issued` wake-up + 3 s poll fallback).

Command catalogue vs Master Prompt target:

| Command | Status | Notes |
|---|---|---|
| refresh_printers, diagnostics, pause, resume | ✅ shipped (both console + dashboard allowlists) | |
| cancel_job, retry_job, test_print | ✅ in schema allowlist; verify dashboard wiring | console allowlist is the 4-type subset — deliberate |
| get_printer_inventory, get_printer_status | ✅ effectively via printers/sync + diagnostics | formalize as command types for on-demand freshness |
| rename_device | ➖ add | trivial: PATCH agent name exists; add command for remote rename from web |
| rename_printer, set_default_printer, enable/disable_printer | ➕ add (desired-config style, §7) | |
| apply_printer_settings | ➕ add (§7) | scoped, validated settings schema |
| pause/resume cloud-job acceptance | ✅ `pause`/`resume` exist | confirm semantics = job acceptance pause |
| restart_sync, refresh_cloud_connection | ➕ add | safe self-healing commands |
| restart_application | ➕ add with confirmation UX | Windows app self-restart; never OS restart |
| **Forbidden set** (arbitrary shell/PowerShell, remote desktop, unrestricted file access, driver installs, silent queue deletion, hidden printing, OS config) | ✅ excluded by allowlist design | keep allowlist-only, per-type zod payload validation |

Every new command must define: payload schema + version, idempotency key rule, expiry, authorization (owner/operator vs staff), audit action, and terminal-state semantics.

## 9. Printing safety — shipped, unchanged

Physical printing is an external side effect; uncertain outcomes (`outcome_unknown`, lease-expired, spooler-ambiguity → `needs_review`) are **preserved, never auto-retried, displayed honestly, and resolved by operators**; local queue records are kept; cloud files delete only after verified receipts + grace. This discipline matches Master Prompt §4.9 exactly — **no changes proposed**.

## 10. Failure & reconnection matrix (all VERIFIED shipped)

Network interruption → backoff (quadratic-jitter, 429/Retry-After honored, 4xx-auth never retried) + REST polling keeps working; socket drops → client reconnect (500 ms→30 s) + Windows resume forces reconnect; missed events → outbox delta or full snapshot (delta-safety rules); server restart → startup reconciliation (`recoverStaleJobsOnStartup`, `reconcileQueue`); relay restart → revocation-list exposure bounded by 15-min agent JWT TTL (documented residual); Vercel memory-realtime → REST polling is the designed fallback (fix: enable the socketio provider when a persistent host exists — Open Decision).

## 11. Security model summary

See Deliverable 8 for the full threat model. Device-layer headline: four separated identity spaces (R1–R5 contract-tested); no enumeration oracles; constant-time comparisons; fail-closed entitlements; per-agent rate limits; audited lifecycle; DPAPI at rest; token redaction in logs; revocation dual-path. Residual (accepted, documented): compromised Windows user can extract the DPAPI blob and impersonate until revocation (identical for any file-based credential; only TPM keys change this — ADR-001 future trigger); compromised account can link a rogue device (inherent to account authority; mitigated by device visibility + revoke + audit).
