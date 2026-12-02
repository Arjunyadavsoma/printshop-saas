# Architecture Decision Records — Unified Multi-Device Control

**Program:** Printelyx Unified Multi-Device Control · **Phase:** 2 · **Date:** 2026-12-02
**Inputs:** `BASELINE-AUDIT.md` (Phase 0, verified) · `OPEN-SOURCE-RESEARCH.md` (Phase 1, source-verified) · prior program ADRs (`docs/device-linking/ADR-001-DEVICE-IDENTITY.md`, implemented & merged)
**Status legend:** KEEP = existing implementation retained (verified adequate) · EXTEND = existing implementation extended · NEW = new capability to build

Each ADR states: context, decision, rationale (with research citation), rejected alternatives, and consequences.

---

## ADR-1 — Device identity — KEEP, extend metadata

**Context:** One Windows installation = one device identity. Prior ADR-001 (2026-12-01) selected 256-bit CSPRNG bearer tokens + v2 peppered-HMAC hash at rest + DPAPI (CurrentUser) client storage, after rejecting file-based keypairs, certificates, mTLS, and challenge-response. That decision is implemented, merged, and production-proven through the 2026-12-01 incident and its fixes.

**Decision:** Keep the token model unchanged as the sole device credential. Extend `PrintAgent` metadata additively (displayName, platform, appVersion already exist; add reporting of OS version, config version, sync state via existing heartbeat fields). The `machineId` GUID remains a non-secret dedupe/re-link hint — never a credential.

**Rationale:** Phase 1 re-verified the prior program's threat-by-threat analysis (Syncthing study): file-based keypairs gain nothing over token+HMAC+DPAPI for every realistic threat (remote sniffing, local theft, DB leak, exfiltration), while costing rotation and migration. Only TPM/non-exportable CNG keys change the threat math — that remains the documented future trigger (prior ADR-001 §6), with preconditions: verified TPM availability across shop hardware, non-bricking fallback, additive enrollment, fleet migration plan.

**Rejected:** asymmetric keypairs now (no gain, real cost — research §6.5); machine-GUID binding (breaks on clone/reinstall — RustDesk study); cert-hash identity (no revocation — Syncthing).

**Consequences:** installed base (v0.0.318+) keeps authenticating unchanged; no new crypto surface; TPM upgrade path stays open.

## ADR-2 — Device enrollment — KEEP dual-path, add wake-vs-enroll rule

**Context:** Two enrollment paths exist and match the Headscale pre-auth-key pattern: (a) interactive — account login inside PrintEXE + explicit "Link this device" -> `POST /agents/register` (account JWT); (b) non-interactive — dashboard-issued `PairingTicket` (32-byte, 5-min TTL, single-use, hash-stored, atomic first-wins consume).

**Decision:** Keep both. Add one explicit rule (from Headscale): **an existing unexpired credential "wakes" and never re-enrolls** — restarts, Windows updates, and reconnects must never touch the enrollment path; only explicit user-confirmed re-link (or revoked/absent credential) enrolls. Keep `machineId` dedupe (409 DEVICE_ALREADY_LINKED) and entitlement enforcement (pre-check + TOCTOU backstop).

**Rationale:** Research §4.4: both paths already implement the Headscale pattern's security properties (atomic consumption, hash-only storage, single-use, expiry). The wake-vs-enroll rule prevents the transient-failure->re-enrollment class of bugs (program brief: "a transient network failure must not trigger repeated re-enrollment").

**Rejected:** browser AuthURL ceremony (friction — account login inside PrintEXE is the stronger human authorization); silent auto-re-enrollment on rejection (prior program R4; Tailscale kill-switch semantics).

## ADR-3 — Device authentication — KEEP, add revocation verdicts on poll paths

**Context:** `withDeviceAuth`: v2-then-legacy hash lookup, 10-min previous-token overlap (read-only allowlist), stable error codes (DEVICE_TOKEN_MISSING/INVALID/DISABLED/TOKEN_OVERLAP_READ_ONLY), per-agent-per-path rate limits (150/min), presence refresh on every call.

**Decision:** Keep all of it. Add: 401/403 on ANY device-authenticated poll endpoint (commands, jobs/pending, heartbeat) is a terminal auth verdict that trips the client kill-switch (stop command execution AND cloud job acquisition AND remote command execution — not just heartbeat). Network errors and 5xx are never verdicts (existing rule R5, reaffirmed).

**Rationale:** Tailscale dual-path revocation (research §4.5): push (socket kick) + poll self-discovery. Printelyx's poll path already returns 401 on deleted rows; the client must treat it as authoritative for ALL cloud work, closing Incident C's residual leak (PrinterSync/SyncEngine un-gated retries).

**Rejected:** MeshCentral's delete-without-credential-revocation (silent re-enroll gap — research §2 row "Revocation"); long-lived device JWTs as sole credential (renewal outage unlinks healthy PCs — prior ADR-001).

## ADR-4 — Account authentication — KEEP, document localStorage residual risk

**Context:** Email+password (PBKDF2 600k) -> HS256 JWT (15 min) + single-use rotating refresh (30 d, DB-backed `RefreshToken` store — the RC1 incident fix). Client: localStorage with auto-refresh-on-401.

**Decision:** Keep. The DB-backed rotation store is mandatory in production (fail-fast env validation already enforces config). Document the accepted residual risk: localStorage tokens are exfiltratable by XSS; mitigation is CSP + no token material in logs + short access TTL.

**Rationale:** The 2026-12-01 incident proved per-instance state breaks refresh on serverless; the DB store is the fix and is shipped.

**Rejected:** httpOnly cookies (would break the PrintEXE client's Bearer-based HttpClient flow and the Capacitor shell's webview token handling; migration cost exceeds benefit now); extending access-token TTL (weakens revocation).

## ADR-5 — Shop and device ownership — KEEP scoping, keep entitlement as commercial gate

**Context:** Shop-scoped everything: shop resolved server-side from session (register) or from token-hash->row (device calls); cross-shop access tested-rejected; `multi_device` entitlement gates >1 enabled device.

**Decision:** Keep tenant isolation exactly as is (server-side shop resolution, per-shop queries, machineId scoped `(shopId, machineId)`). Keep the entitlement gate as a commercial policy — the technical architecture supports unlimited devices per shop; the gate is a plan limit, surfaced with a machine-readable ENTITLEMENT_REQUIRED code and a dashboard upgrade path. The program's multi-device requirements are satisfied architecturally; enabling them for a given shop is a billing decision, not a code change.

**Rationale:** MeshCentral pattern: device caps are server-side gates — enforced, visible, not baked into the protocol. Printelyx's implementation already matches.

**Rejected:** removing the entitlement gate unilaterally (commercial decision, requires owner authorization); trusting client-supplied shopId anywhere (already rejected, prior program R1).

## ADR-6 — Real-time communication — KEEP relay-as-acceleration, fix production config gap

**Context:** The Socket.IO relay mini-service (ports 3003/3004, JWT-verified rooms, kick/reinstate) exists and is tested, but production Vercel runs `REALTIME_PROVIDER=memory` — all publishes are no-ops; dashboards poll; command delivery is poll-only.

**Decision:** Architecture principle (unchanged, now explicit): **realtime is acceleration, never authority.** Every realtime event must have a REST-poll recovery path; no correctness may depend on the relay. Within that principle: (a) keep the relay as the self-hosted topology's accelerator; (b) treat production Vercel's memory provider as a documented degraded mode (poll-only, 2-3s command latency, 30s dashboard polling) — acceptable for current scale; (c) the production relay deployment decision (moving to the render/Caddy topology or a Vercel-compatible relay host) is an OPERATIONAL task, not an architectural one, and is listed in the rollout plan.

**Rationale:** Research §4.1-4.2: command durability must not depend on the socket (MeshCentral drops offline commands); presence must not be socket-death (flapping). The existing poll-first design is the correct spine; the relay only reduces latency. Serverless constraints make an always-on relay a deployment-topology question.

**Rejected:** making Socket.IO delivery authoritative for commands (violates durability); deploying NATS/a broker (research §6.8 — PostgreSQL semantics suffice); blocking this program on the relay deployment (poll-only is correct, just slower).

## ADR-7 — Durable commands — KEEP queue, EXTEND allowlist + semantics

**Context:** `DeviceCommand`: persisted, idempotency-key unique, 5-min TTL, 7-type shopkeeper allowlist (refresh_printers, pause, resume, cancel_job, retry_job, test_print, diagnostics), terminal-state protection, `outcome_unknown` never auto-retried; agent-side `DurableCommandStore` crash-safe state machine; delivery = poll (2-3s) + optional socket nudge.

**Decision:** Keep the substrate. Extend: (1) allowlist to the full command set of the program brief §9.5, grouped: read-only (GetDeviceStatus, GetPrinterInventory, GetPrinterStatus, GetQueueSummary, GetDiagnostics, GetApplicationVersion), configuration (RenameDevice, RenamePrinter, SetDefaultPrinter, EnablePrinterForPrintelyx, DisablePrinterForPrintelyx, ApplyPrinterConfiguration, RefreshConfiguration, RefreshPrinterDiscovery), processing (PauseNewJobAcceptance, ResumeNewJobAcceptance, RestartCloudConnection, RequestSafeSync, RequestApplicationRestart), queue (CancelEligibleWaitingJob, RequestQueueRefresh), testing (RequestPrinterTestPrint with authorizedBy confirmation — existing). (2) Per-type zod payload validation SERVER-SIDE (not agent-delegated). (3) Add `deliveries` counter + backoff ladder for re-poll intervals (NATS pattern). (4) Add command cancellation route (shopkeeper can cancel non-terminal commands). (5) Desired-state commands preferred; toggle commands rejected at the schema level. (6) Every command documents: retryability, offline-queuability, confirmation requirement, reconnection safety, uncertain-result behavior.

**Rationale:** Research §4.1 (durability is the differentiator — MeshCentral's ephemeral routing is the anti-pattern), §4.7 (NATS delivery-count backoff ladder). Program brief §9 (envelope, lifecycle, idempotency, allowlist, prohibitions).

**Rejected:** ad-hoc Socket.IO command handlers (program brief §9 opening prohibition); arbitrary command types (PowerShell, shell, file access, remote desktop, registry — program brief §9.6, permanently out of scope without separate security review).

## ADR-8 — Offline presence — KEEP tiers, EXTEND grace + freshness API

**Context:** Heartbeat 30s (server-recommended; client default 15s), presence tiers fresh<45s/stale<5min/offline (server clock), stale-device sweep at 90s, persisted lastSeenAt.

**Decision:** Keep. Extend: (1) reconnect-grace window (Headscale pattern — don't flap offline/online on transient drops; grace ~= 1.5x heartbeat interval); (2) expose `connectedToControl` boolean (live socket session OR poll within grace) alongside lastSeen in dashboard APIs; (3) last-known-data pattern: printer/queue data always timestamped — the UI must never present stale printer state as current (program brief §12.2); (4) bitmask batch presence query for dashboards (RustDesk pattern) — deferred until the relay is deployed in production.

**Rationale:** Research §4.2 — Printelyx's heartbeat model is already the strongest of the studied systems for a polled agent; the additions close flapping and freshness-labeling gaps.

**Rejected:** socket-death presence (MeshCentral — flapping); in-memory-only presence (RustDesk hbbs — no history); electrical-power-loss inference (impossible — UI language must say "offline or not responding", per program brief §12.2).

## ADR-9 — Printer identity — KEEP model, EXTEND to CUPS vocabulary

**Context:** `Printer` (shop-scoped, `@@unique([shopId, systemName])`, printerUuid for cross-route merge) + `PrinterPath` (per-agent routes: WINDOWS_QUEUE/LAN_IPP/RAW9100). Discovery via System.Printing; inventory pushed by agent.

**Decision:** Keep the identity model: a printer record is scoped to its owning agent (device-scoped identity — program brief §8.4's tree structure), merged by printerUuid then (shopId, systemName). Extend the schema additively toward the CUPS vocabulary (research §4.6): `stateReasons` (keyword array; `paused`, `offline`, `media-empty`, `error`...), supported-values-plus-defaults pairs for color mode / duplex / paper sizes (aligned to IPP keywords: `monochrome|color`, `one-sided|two-sided-long-edge|two-sided-short-edge`, media names), coarse state stays (ONLINE/OFFLINE/PAUSED/ERROR maps to idle/processing/stopped + reasons). Desired-vs-applied configuration (ADR-10) is separate from reported state.

**Rationale:** CUPS is the industry vocabulary for printer capabilities (research §4.6); Windows System.Printing maps onto it (Duplexing->sides, OutputColor->print-color-mode, PageMediaSize->media). Keeping current columns preserves backward compatibility; the extensions are additive.

**Rejected:** printer name as unique identity (program brief §8.2); auto-deleting stale printer records that jobs may reference (brief §8.2 — keep history, mark stale); per-shop global printer identity (must be per-device — brief §8.4).

## ADR-10 — Printer synchronization — KEEP agent push, ADD desired-state + versioning

**Context:** Agent pushes inventory via `POST /shop/printers/sync` (upsert + path reconciliation + status aggregation); dispatcher gate routes jobs to printers with live PC paths. No desired-state model exists.

**Decision:** Keep the push/reconciliation flow. Add the desired-vs-reported split (program brief §13.1): desired state (default printer selection, per-printer enablement, supported print settings, processing preferences — authored on the dashboard, versioned per shop+device scope, ack-tracked) vs reported state (discovery results, applied config version, current status — pushed by agent). Config updates carry: version, scope, creation time, author, validated payload, application state, agent ack, failure reason. The agent rejects stale config (version already applied). Commands (`ApplyPrinterConfiguration`, `SetDefaultPrinter`...) are the delivery mechanism; the desired-state record is the durable source of truth the agent reconciles toward on reconnect.

**Rationale:** Program brief §13 (versioned synchronization, desired vs reported, stale rejection). MeshCentral's device-metadata diffing (research §2) validates the change-event approach; Syncthing's IndexID/MaxSequence resume (research §4.8) validates the cursor discipline for the sync spine.

**Rejected:** toggle commands without desired-state backing (ambiguous after reconnect — brief §9.4); agent-authoritative config (the cloud is the coordination point for website+Android).

## ADR-11 — Job execution — KEEP lease model, EXTEND retry ladder

**Context:** Optimistic-concurrency claims, 60s leases with renew, `claimVersion` stale-report rejection, lease expiry->uncertain (never auto-requeue), operator resolution, idempotency keys, SHA-256 pre-print verify, client-side duplicate/uncertain tri-state.

**Decision:** Keep the entire safety model (it is the strongest part of the existing system). Extend: (1) attempts backoff ladder indexed by delivery count (NATS: AckWait, 2m, 5m... capped; replaces flat retry); (2) per-device in-flight cap on claims (MaxAckPending analog — dispatcher gate approximates this; make it explicit); (3) keep uncertain-outcome preservation as inviolable (never blind-reprint; operator resolves). All program brief §11 invariants are already implemented or reaffirmed: five separate state machines (command, cloud job, local queue entry, spooler job, physical outcome) remain separate.

**Rationale:** Research §4.7 — NATS semantics map cleanly onto the existing PostgreSQL lease implementation; CUPS retry discipline (cap->terminal-with-reason) is already the shape; CUPS's stop-printer-on-failure default is explicitly rejected.

**Rejected:** auto-requeue of uncertain jobs (physical duplication risk — the founding constraint); promise of exactly-once physical printing (impossible — brief §11.3's honest position stands).

## ADR-12 — Credential rotation — KEEP overlap model

**Context:** Device-initiated `POST /companion/token/rotate` (optimistic-lock, 409 ROTATION_CONFLICT on race) + dashboard-initiated rotate; 10-min previous-token overlap (read-only allowlist: rotate, heartbeat, jobs/pending, commands:GET, sync/pull, sync/status); audit device.token_rotated; client single-flight + 30-day rotation check.

**Decision:** Keep unchanged. The overlap window and read-only allowlist are the correct balance (in-flight requests survive; the old credential cannot mutate state).

**Rationale:** Verified in production through the incident fixes; Tailscale's old-key-continuity pattern (OldNodeKey in rotation) is the same shape.

**Rejected:** rotation without overlap (drops in-flight requests); longer overlap (extends exfiltration window).

## ADR-13 — Device revocation — KEEP, complete the kill-switch

**Context:** Dashboard DELETE: requeues jobs, deletes commands (FK), deletes row (kills token hash), audits, publishes agent.revoked (relay kick). Disable (isEnabled=false): 403 DEVICE_DISABLED, recoverable. Client: 401/403 breakers on heartbeat/poller/socket.

**Decision:** Keep. Complete the kill-switch (Incident C closure): on revocation/rejection the client stops ALL cloud work — command execution, job claims, PrinterSync pushes, SyncEngine cloud pulls — while preserving local queue, identity data, uncertain outcomes, and diagnostics. Local-only printing remains available by design (the local queue is the local authority). Re-enable after disable resumes automatically (existing 60s watch).

**Rationale:** Tailscale kill-switch (research §2/§4.5): removal blocks the engine, not just the session. Program brief §7 and §26 rules 13-15.

**Rejected:** auto-uninstall on revocation (destructive; local data preserved by policy); wiping local queue on revoke (brief §26 rule 15).

## ADR-14 — Windows installer and updates — EXTEND: MSI as release artifact, tag-guard, signature roadmap

**Context:** WiX v5 MSI exists with CI install-matrix validation (A-J) but releases ship an unsigned portable zip; the updater verifies SHA-256 against the GitHub asset digest; Incident D: non-tag CI builds produce 0.0.N versions.

**Decision:** (1) Ship the MSI (with the .NET 10 runtime bundle) as the release artifact; keep the portable zip as a secondary artifact. (2) Version guard: packaging/release steps fail unless the ref is a `v*` tag (closes Incident D — run-numbered builds can never ship). (3) Update verification stays digest-based until signing credentials exist; when they do, adopt the Tailscale shape (Ed25519 root -> signing key -> artifact manifest, plus Authenticode) — the manifest format gains an additive `signature` field now so the rollout is non-breaking. (4) Update guards: never apply mid-print-job; remote-triggered updates require the agent's capability opt-in; updater keeps backup-rollback. (5) Signing: when credentials are available, sign binaries + MSI and validate in CI; until then releases are explicitly labeled unsigned test builds (program brief §18.5 — do not claim trusted signed releases).

**Rationale:** Research §4.3 (Tailscale updater is the gold standard; MeshCentral's hash-only is inadequate); Incident D mechanism (Phase 0 §9).

**Rejected:** shipping run-numbered builds (Incident D); auto-updating customer devices silently (brief §22.3 gate); multiple competing installer formats (brief §18.1).

## ADR-15 — Backward compatibility — additive protocol evolution + capability negotiation

**Context:** Installed base: v0.0.318+ agents with bearer tokens; SaaS and agent update at different times. `capabilities` array already exists on PrintAgent; heartbeat/agents/me responses are already additive.

**Decision:** (1) All schema changes additive (nullable columns, new optional fields, new command types) — the prior program's pattern, continued. (2) Capability negotiation via the existing `capabilities` array: agents advertise feature support; the server gates command types it issues to what the agent advertised (an old agent never receives a command it cannot execute — it stays pollable and simply never sees new types). (3) Minimum-supported-version policy: the server supports the current agent major and one prior; older agents keep authenticating (token model is stable) but may not receive new command types. (4) Upgrade sequencing documented: SaaS first (additive), then agent releases; never requires synchronized deployment. (5) The two coexisting sync systems (ISO-cursor /sync/pull vs rev-cursor shop-snapshot) are consolidated on the rev-cursor path; the ISO path is frozen (no new features) and deprecated on a documented schedule after agent adoption is verified.

**Rationale:** Program brief §19.3 (capability negotiation, min versions, upgrade sequencing). Prior program's additive pattern is production-proven. Research §4.8 (single cursor discipline — Syncthing's IndexID resume analog).

**Rejected:** breaking schema changes (never — brief §19.1); requiring agent upgrades to deploy SaaS features (decouples release trains); keeping both sync systems active indefinitely (complexity risk).

---

## Review gate (program brief §4.5)

Implementation does not proceed until these ADRs and the threat model (`SECURITY-THREAT-MODEL.md`, next document) are reviewed against the Phase 0/1 findings. The ADRs above are written to be directly implementable: 8 KEEP (existing verified implementations), 4 EXTEND (additive changes), 0 rip-and-replace.
