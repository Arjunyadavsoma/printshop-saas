# Open-Source Research — Unified Multi-Device Control

**Date:** 2026-12-02 · **Program:** Printelyx Unified Multi-Device Control (Phase 1)
**Question answered:** how should Printelyx implement multi-device management, remote command control, printer management, offline presence, agent updates, and synchronization — studied against six established open-source systems at source level.

> **Method:** every project was inspected at actual source level (blobless clones / raw source at pinned commits, file/function citations), not from READMEs. This program **re-verified** the prior program's claims (`docs/device-linking/OPEN-SOURCE-RESEARCH.md`, 2026-12-01) and **extended** the research into the new dimensions (remote commands, updates, presence, printer management, multi-device). Prior-claim verification results are recorded inline.

## 1. Projects studied

| Project | License (verified from LICENSE files) | Commit inspected | Focus taken |
|---|---|---|---|
| MeshCentral | Apache-2.0 (Intel) | `0befd04` (still master HEAD at study time) | Remote command model, agent updates, presence, permissions, audit |
| Tailscale | BSD-3-Clause | `7edc089` | Key expiry, presence, self-update, kill-switch, backoff |
| Headscale | BSD-3-Clause | `7f083342` | Pre-auth-key enrollment, credential storage, session presence |
| RustDesk (+ server, + hbb_common) | **AGPL-3.0 (all three)** | `8c6f1e2a` / `a04cdde0` | Registration cadence, offline detection, command authorization, anti-abuse |
| Syncthing | MPL-2.0 | `76540b6` | Folder/device modeling, change detection, keepalives, flapper demotion |
| NATS JetStream | Apache-2.0 | `eb880ab` | Durable command semantics: ack-wait, ack-floor, max-pending, backoff ladder |
| CUPS | Apache-2.0 | `cb30cf8` | Printer capability vocabulary, queue management, job model, retry policy |

## 2. Comparison matrix (16 dimensions, source-verified)

| Dimension | MeshCentral | Tailscale/Headscale | RustDesk | Syncthing | NATS JetStream | CUPS |
|---|---|---|---|---|---|---|
| **Device identity** | Node cert (SHA-384 pubkey fingerprint) | Two-tier: non-expiring machine key + expiring node key (`types/key/machine.go`, `node.go`) | Ed25519 keypair + machine GUID binding (rejected for us: GUID breaks on clone/reinstall) | Cert hash = DeviceID, no rotation possible | n/a (client creds) | n/a |
| **Enrollment** | Installer-embedded MeshID + auto-register after gates (IP allowlist, device caps, per-IP limiter) — VERIFIED | Interactive AuthURL (browser) or pre-auth-key (`db/preauth_keys.go`): server-generated, single-use/reusable/expiring/tagged | RegisterPeer + provisioning gate (NOT_DEPLOYED — Pro only; OSS hbbs never sends it) | TOFU: unknown devices surface for manual add | n/a | n/a |
| **Device approval** | None (gates only); mesh must exist | Pending-approval first-class (`NeedsMachineAuth` state) | None in OSS (Pro gate) | Manual add | n/a | n/a |
| **Multi-device** | domain -> mesh (device group) -> node; per-device/group/user rights bitmasks | tailnet -> user -> nodes; per-node tags | flat ID space (no grouping) | Folder<->Device share edges with `introducedBy` provenance + RO/RW type enum | consumers per stream | classes/groups of printers |
| **Agent connection** | Single live TLS WebSocket per agent | Streaming map-poll (long-lived) + Noise | UDP + TCP/WS hybrid, NAT traversal | Persistent BEP over TCP/QUIC/TLS | Pull or push consumers | IPP over local socket |
| **Offline detection** | **Socket death, immediate, no grace** (no default heartbeat) | **Session-based**: online = live map-poll; `LastSeen` persisted; refcounted sessions + reconnect grace | `REG_TIMEOUT=30s` since last register (registers ARE heartbeats, 15s cadence); in-memory only | Activity-suppressed pings (skip after traffic); 3.3x timeout margin | consumer idle heartbeat (push only) | printer-state polling |
| **Reconnection** | Native agent reconnect; >6 flaps in 120s -> held; >4 -> core self-heal | Quadratic-jitter backoff, cap 30s, jitter 0.5-1.5x | 3s->30s ramp on no response | Cooldown 2m/5m; flapper demotion (>3 forced redials in 2min -> 5min cooldown) | client redial | n/a |
| **Remote commands** | **Ephemeral** — routed to in-memory live socket only; offline = dropped ("Unable to route", `meshuser.js:1032`); AMT/WoL are the only offline-capable paths | c2n `/update` over peerapi; config pushes via map deltas | E2E-authorized interactive streams (not durable commands) | n/a (protocol messages) | **Durable** pull consumers | IPP operations |
| **Command durability** | **None** — nothing survives server restart | n/a (control-plane state is config, not commands) | None | n/a | **The reference model**: stream persists, consumer state (ack floor, pending, redelivery) survives restart | job history persisted per queue |
| **Authorization** | Rights bitmask (24+ bits incl. deny flags), OR-ed across node/mesh/user-group; **agent re-checks rights itself** (`meshcore.js:1391-1395`) | ACL policy engine (packet filters) | Two credential classes + 2FA + IP/ID whitelists + approve-by-click + per-feature permission flags | Per-folder share type (RO/RW) | Per-subject permissions | Per-queue policy + operator auth |
| **Revocation** | Device delete does NOT revoke credential — agent silently re-enrolls (GAP — reject) | **Dual-path**: pushed PeerChange delta + 404-on-poll -> client kill-switch (blocks engine, tears down, `local.go:7216-7227`); expiry breaks peer pubkey | ID churn on GUID mismatch (rejected); password rotation on brute-force | None (no revocation mechanism exists) | Consumer delete; stream purge | Queue delete |
| **Updates** | Two-tier: hot-swappable meshcore (hash-verified) + binary (hash-verified, recovery-core fallback); task-limited waves; **no signature** | **Dual signature scheme**: compile-time Ed25519 root -> signing keys -> artifacts (distsign) **plus Authenticode on Windows MSI** (`clientupdate_windows.go:92-96`); remote-trigger gated by `AllowsUpdate` opt-in; urgent-security-update flag; active-session guard | Manual / packaged | Manual (OS packages) | n/a | n/a |
| **Printer support** | n/a | n/a | Remote printer feature flag only | n/a | n/a | **The domain model**: capability vocabulary (`print-color-mode`, `sides`, `media-col`, `printer-resolution`, `marker-*`), coarse state + keyword reasons, exit-code contract, retry policies |
| **Security** | Hold-don't-disconnect; server-side group re-binding ("ignore client-claimed meshid", `meshagent.js:818-822`); classified rejection counters + issue ring; per-IP enrollment limiter with persistent auto-block | Noise channel; key continuity (OldNodeKey in rotation); fail-closed expiry enforcement client-side with clock-skew delta (`expiry.go`) | Signed pk exchange; brute-force -> credential rotation (not just lockout); per-scope failure budgets | TOFU + Luhn-checked IDs | n/a | n/a |
| **Licensing** | Apache-2.0 — safe | BSD-3 — safe | **AGPL-3.0 — zero code copy, architectural inspiration only** | MPL-2.0 — file-level copyleft if code copied (we copy none) | Apache-2.0 — safe | Apache-2.0 — safe |
| **Operational complexity** | Single Node.js process, in-memory presence (peer-sync layer to scale) | Control plane + DERP relays | ID/relay servers + NAT traversal machinery | Fully P2P (no server) | Broker cluster | Print server daemon |

## 3. Prior-program claim verification record

All six projects' prior claims were re-verified. Results: **13 verified as stated, 4 verified with corrections, 1 unverified, 0 refuted.** Notable corrections:

1. MeshCentral "BAD_TOKEN/AGENT_REVOKED/RATE_LIMITED" counter names from the prior study: **wrong names, right concept** — the actual counters are `agentBadSignature1Count`, `invalidMeshTypeCount`, `agentRegistrationBlockCount`, etc. (~27 counters in `webserver.js:521-548` + `setAgentIssue` 50-entry ring).
2. NATS "DLQ semantics": **imprecise** — MaxDeliver exhaustion publishes an advisory and terminally skips; a DLQ must be built client-side off the advisory.
3. MeshCentral "4xx-never-retry triage": **unverifiable in MeshCentral itself** — retry logic lives in the native agent repo (external); the principle remains sound and is already implemented Printelyx-side.
4. RustDesk provisioning gate: verified in client+protocol; **OSS server never sends it** (Pro-only gate).

## 4. Findings that change Printelyx decisions (new dimensions)

### 4.1 Remote commands: durability is the differentiator
MeshCentral — the closest analog to Printelyx's agent fleet — routes commands **only to live in-memory sockets**; offline devices drop commands entirely. Printelyx's existing PostgreSQL-backed `DeviceCommand` queue with poll-based delivery is **strictly better** for a print shop (commands must survive server restarts and agent offline periods). **Decision reinforced: keep the durable command queue; do not adopt MeshCentral's ephemeral routing.** What TO adopt from MeshCentral: the rights-bitmask + deny-flags permission model (mapped to per-command-type authorization), agent-side re-verification of rights, and the hold-don't-disconnect discipline for 4xx handling.

### 4.2 Presence: heartbeat + session + grace, not socket-death
MeshCentral (socket death, immediate, flapping risk), RustDesk (in-memory 30s register timeout, no history), Tailscale/Headscale (refcounted sessions + reconnect grace + persisted lastSeen). Printelyx's model (30s heartbeat + 45s/5min tiers + 90s sweep, persisted `lastSeenAt`) is already the strongest for a polled agent. **Adopt from Headscale: a short reconnect-grace window to avoid flapping on transient drops, and expose a `connectedToControl`-style boolean distinct from `lastSeen`.** Adopt from RustDesk: the bitmask batch presence query for dashboards (O(n/8) over Socket.IO).

### 4.3 Updates: signature-verified, opt-in, guarded
Tailscale's updater is the gold standard: compile-time root key -> rotating signing keys -> per-artifact signatures, PLUS Authenticode on Windows, PLUS opt-in (`AllowsUpdate` advertisement) before remote-triggering, PLUS active-session guards, PLUS urgent-security-update flagging. MeshCentral's hash-only verification (with an `ignoreagenthashcheck` escape hatch) is **inadequate** for an agent that can trigger physical printing. **Adopt the Tailscale shape: Printelyx update manifests should carry a signature chain (at minimum: SHA-256 digest today, Ed25519 signature when release signing is introduced), the agent should verify before applying, remote-triggered updates require per-device opt-in capability, and updates must be refused mid-print-job.**

### 4.4 Enrollment: pre-auth-key for non-interactive installs (capability decision)
Headscale's pre-auth-key model (server-generated key, optionally single-use/expiring/tagged, atomic consumption, SHA-256 secret storage, "PAK only authorizes a NEW key — an existing unexpired key just wakes") is directly applicable to Printelyx's existing `PairingTicket` — which already implements exactly these properties (32-byte, 5-min TTL, single-use, hash-stored, atomic first-wins consume). **Decision: keep PairingTicket as the non-interactive enrollment path and the account-authorized `/agents/register` as the interactive path — both already match the Headscale pattern. Adopt the "existing credential just wakes, never re-enrolls" rule explicitly.**

### 4.5 Revocation: dual-path + kill-switch + no silent re-enroll
Tailscale: pushed delta + 404-on-poll -> client self-parks. MeshCentral's gap (delete does not revoke the credential; agent re-enrolls silently into the same group) is exactly the failure class Printelyx must avoid — and Printelyx already avoids it (delete removes the token hash; 401 DEVICE_TOKEN_INVALID on next heartbeat; row deletion makes re-enrollment explicit via 409 machineId dedupe). **Adopt from Tailscale: treat 404/401 on the polled command endpoint as revoked-verdict (already partially true via withDeviceAuth); ensure the client kill-switch stops command execution, not just heartbeat.**

### 4.6 Printer capability vocabulary: CUPS is the schema reference
CUPS's IPP attribute vocabulary — `print-color-mode-supported` (+`-default`), `sides-supported`, `media-col-database`, `printer-resolution-supported`, `marker-*` supply levels, and the **coarse state (idle/processing/stopped) + keyword reasons array (`paused`, `media-empty`, `cups-filter-crashed`)** split — is the industry-standard way to express printer capabilities. Printelyx's current `Printer` model (supportsColor, supportsDuplex, paperSizes, status, statusDetail) is a subset. **Adopt the CUPS vocabulary as the target schema: keep current columns for backward compatibility, extend with `stateReasons[]`, defaults alongside supported values, and per-path capability reporting. Windows's System.Printing maps onto this vocabulary (Duplexing->sides, OutputColor->print-color-mode, PageMediaSize->media).**

### 4.7 Job/command retry semantics: NATS ack-floor + CUPS retry discipline
NATS JetStream's consumer semantics map to Printelyx's lease model: `AckWait` (30s default) = Printelyx's 60s claim lease (already shipped); **to adopt: a backoff ladder indexed by delivery count** (Printelyx currently has attempts+lastError but no ladder), **per-device in-flight cap** (MaxAckPending analog — Printelyx's dispatcher gate approximates this), and **ack-floor-style contiguity** (only advance sync watermarks over unbroken sequences — the SyncEvent outbox cursor is already monotonic). CUPS's retry discipline reinforces existing rules: cap attempts -> terminal abort with machine-readable reason (never silently drop); kill-vs-fail distinction (already in Printelyx's SpoolerOutcomeTracker); default policy must NOT stop the whole queue on one job's failure (CUPS stops the printer — rejected for Printelyx; failures isolate per-task).

### 4.8 Change detection: push + delta-resume (efficiency, not correctness)
Syncthing's Index/IndexUpdate + `IndexID/MaxSequence` delta-resume and activity-suppressed keepalives: Printelyx's server outbox already supports delta sync, but the PrintEXE client pulls full snapshots every 15s. **Adopt: PrintEXE should use the rev-cursor delta path (server support verified shipped) and suppress redundant probes when recent traffic proves liveness.**

### 4.9 Anti-abuse: credential rotation on brute-force
RustDesk rotates the temporary password after 10 consecutive failures (not just lockout). **Adopt conceptually: sustained device-auth failures from one source should escalate (rate-limit -> block), and dashboard-visible security events should surface them.** Printelyx already rate-limits (150 req/min per agent-path, 10/h register per IP); add MeshCentral's persistent auto-block pattern for registration storms.

## 5. Licensing review (this program)

| Project | License | Code reuse in Printelyx | Verdict |
|---|---|---|---|
| MeshCentral | Apache-2.0 | None taken | Patterns reimplemented; safe |
| Tailscale | BSD-3-Clause | None taken | Patterns reimplemented; safe |
| Headscale | BSD-3-Clause | None taken | Patterns reimplemented; safe |
| RustDesk / rustdesk-server / hbb_common | **AGPL-3.0** | **ZERO — prohibited** | Architectural inspiration only; clean-room reimplementation from descriptions |
| Syncthing | MPL-2.0 | None taken | Patterns only; safe |
| NATS | Apache-2.0 | None taken | Semantics only (SQL); safe |
| CUPS | Apache-2.0 | None taken | Vocabulary/semantics only; safe |

**No code, configuration, or substantive snippets from any studied project enter Printelyx repositories.** All adoption is at the architecture/semantics level.

## 6. Rejected alternatives (with reasons, for the ADRs)

1. **MeshCentral-style ephemeral command routing** — commands must survive offline periods and server restarts.
2. **MeshCentral-style in-memory presence** — single-process only; Printelyx is serverless (Vercel); presence must live in PostgreSQL.
3. **MeshCentral-style device-delete-without-credential-revocation** — the silent re-enroll gap.
4. **RustDesk machine-GUID identity binding** — GUID changes on clone/reinstall brick identity; AGPL contamination risk.
5. **Syncthing TOFU cert-hash identity** — unrecoverable on compromise; no revocation; rejected except as documented TPM future-trigger.
6. **Tailscale interactive AuthURL enrollment** — unnecessary friction; account login inside PrintEXE is the stronger human authorization.
7. **CUPS default error policy (stop printer on job failure)** — one bad job must not starve the queue.
8. **NATS broker adoption** — reaffirmed rejection: the semantic core is expressible in PostgreSQL conditional updates, already implemented.
9. **Introducer-transitive trust (Syncthing)** — one hop too far for multi-tenant SaaS.
10. **Hash-only update verification (MeshCentral)** — inadequate for an agent with physical side effects.

## 7. Assumptions (not yet verified — tracked)

1. Windows `System.Printing` exposes enough capability metadata to fill the CUPS-derived vocabulary on common shop drivers (partially verified by existing `WindowsPrinterService`; full-driver-matrix verification requires real hardware — Phase 18).
2. The Socket.IO relay can carry a bitmask batch-presence query efficiently at Printelyx's fleet scale (untested above hundreds of devices).
3. Ed25519 release signing can be introduced without breaking the existing GitHub-digest updater (additive manifest field).

## 8. Full per-project findings

Source-cited detail lives in the three Phase-1 research reports (this program's research workspace) and the prior program's `docs/device-linking/OPEN-SOURCE-RESEARCH.md` + `docs/engineering/OPEN_SOURCE_SYNC_RESEARCH.md` (re-verified above, section 3). Key new-dimension citations are inline in section 4.
