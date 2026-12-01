# Open-Source Sync Research — Phase 1 Reverse Engineering

**Date:** 2026-12-01 · **Program:** Printelyx device synchronization redesign
**Method:** Deep source-code inspection (depth-1 clones; cited file:line) of four proven open-source systems, answering fixed question sets per project, with every applicability claim mapped to the verified gaps from `DEVICE_SYNC_BASELINE.md` (G-1..G-10). No code was copied; all adoption is at the architectural/pattern level.

**Projects inspected:** MeshCentral, Syncthing, OpenPrinting CUPS, NATS JetStream. A prior, complementary audit of 14 print-domain projects (printshopcrm, TapQueue, PrintHub, printlatch, erpnext, odoo, medusa, saleor, …) exists in the working research directory and is referenced where relevant; this document covers the four projects mandated by the program.

---

## Executive summary of verdicts

| Project | License (verified) | Central question | Verdict |
|---|---|---|---|
| MeshCentral | Apache-2.0 | What makes an agent↔server relationship robust across rejection, flapping, and updates? | **Adopt patterns**: classified rejections that hold-don't-storm, retryability triage (5xx/429 only), hash-pinned downloads, staleness-tier presence, server-as-coordinator. **Reject**: static-group-token enrollment (Printelyx tickets are stronger), cert PKI, in-memory presence, remote-code push. |
| Syncthing | MPL-2.0 | Should PrintEXE add a device-bound cryptographic keypair? | **DO NOT ADOPT** (file-based keypairs gain nothing over the current DPAPI token + HMAC-hash + HTTPS model; rotation gets harder). **ADOPT LATER** only for TPM/non-exportable keys or per-message signatures outside TLS. Adopt its connection lessons: activity-derived keepalives, 3× timeout margin, cooldown-then-resume reconnect, per-endpoint error telemetry. |
| CUPS | Apache-2.0 (+NOTICE) | What is the correct job state machine, retry policy, and exclusivity model for physical printing? | **Adopt**: single transition chokepoint, closed exit-code taxonomy, bounded retry (5 × 300 s) with dead-letter, two-tier watchdogs, queue-stop-on-device-failure, restart-state persistence. **Do NOT copy**: its blind PROCESSING→PENDING requeue on restart (Printelyx's UncertainSpooled rule is safer for physical media). |
| NATS JetStream | Apache-2.0 | Can PostgreSQL provide JetStream's durable-delivery semantics? | **YES — DO NOT adopt NATS.** Every semantic (durable storage, pull, explicit ack, AckWait redelivery, visibility timeout, in-progress ack, MaxDeliver/DLQ, backoff, durable consumer position, at-least-once) has a sufficient — sometimes stricter — PostgreSQL equivalent, provided conditions C-1..C-6 are met (chiefly: extend lease claims to PC agents, G-3/G-6). |

**Architecture decision (feeds Phase 2):** retain and harden the existing **PostgreSQL-backed durable synchronization + REST pull + Socket.IO wake-up + persistent local queue** architecture. No new infrastructure. No NATS, no Redis, no device keypair PKI.

---

## 1. MeshCentral — agent lifecycle, rejection handling, presence

Repository: https://github.com/Ylianst/MeshCentral · Apache-2.0 (LICENSE at HEAD `0befd04`, 2026-11-30). Server modules at repo root (`meshagent.js`, `webserver.js`, `meshcentral.js`, `db.js`); readable agent code in `agents/` (meshcore.js, recoverycore.js). Honest limitation: the agent's main reconnect loop is in the closed-source MeshAgent binary; server-side protocol + agent core were analyzed.

### Key mechanisms (with evidence)

- **Enrollment** = installer-embedded static group token (`.msh` with MeshID + ServerID + WS URL, `webserver.js:6897`) + agent self-mints a certificate (`agents/meshcore.js:762`) + server auto-creates the node record on first connect (`meshagent.js:890-940`). Gated by per-IP enrollment rate limiting with auto-block (`webserver.js:37-199`), optional agent key, device caps.
- **Identity** = SHA-384 public-key fingerprint of the agent cert (`meshagent.js:548`); mutual nonce-signature handshake; the agent pins the server's TLS cert hash. For known nodes the **server's mesh assignment overrides the agent's claim** (`meshagent.js:818-822`).
- **Rejection ≠ connectivity** (the standout pattern): auth failures are *classified codes* recorded via `setAgentIssue` (`webserver.js:592-607`) and the server **holds the socket open instead of disconnecting** — "If we disconnect, the agent will just reconnect" (`meshagent.js:770`) — while connectivity failures are WS close events feeding 2-minute flap counters (>4 "in trouble" → clear core; >6 "big trouble", `webserver.js:8462`).
- **Presence** = connection liveness only (in-memory bitmask, `meshcentral.js:2851/2951`); `conn`/`pwr` deliberately never persisted (`meshuser.js:812-817`); idle watchdog 2.5 min vs 2-min agent pings.
- **Updates** = full-content SHA-384 declared by the server (`agents/hashagents.json`), streamed hash verification before binary replacement, download URL TLS-pinned to the control-channel cert (`recoverycore.js:604-700`); retry triage: **only ≥500 or 429 are retryable — "a server error or rate limiting can clear up by itself"** (`recoverycore.js:641`).
- Readable retry loops (self-update only): fixed-interval, 4-attempt caps — **no jitter, no exponential backoff anywhere readable**; storm protection is server-side. MeshCentral's own fixed-interval retry is its weakest point; PrintEXE should exceed it.

### Printelyx adoptions (pattern-level, zero infra)

| Mechanism | Maps to | Action |
|---|---|---|
| Classified rejection taxonomy + per-cause counters | withDeviceAuth codes (already shipped, `ffefeb5`) + PrintEXE `DeviceTokenRejectedException.ErrorCode` (shipped, `e47b843`) | Keep + mirror per-cause server-side counters for triage |
| Hold-don't-storm (server never answers auth failure with a reset) | SaaS 401/403-with-body (already correct) | Keep; document as contract |
| Retryability triage: retry only network/5xx/429; never 4xx | PrintEXE breaker (401/403 only) + generic retries | **Codify** in the new sync coordinator: backoff on network/5xx/429; permanent on 4xx |
| Enrollment rate limiting + auto-block | `/companion/pair` has per-IP 10/min (shipped) | Keep; consider adding to ticket minting |
| Graded staleness tiers instead of a 30 s cliff | presence (`isOnline` flag + lastSeenAt) | **Adapt in Phase 5**: derive fresh (<45 s) / stale (<5 min) / dead (>5 min) from `lastSeenAt`; never persist an "online" flag as truth |
| Reconnect reconciliation via state-hash handshake | G-10 (no socket-reconnect reconciliation) | **Adapt in Phase 8**: on first heartbeat after a gap, agent reports its cursor; server responds with delta-or-full-sync hint |
| Server = single coordinator; agent reports cursor each cycle | G-2 (no unified coordinator) | **Adopt in Phase 9**: one coordinator owning heartbeat cadence, backoff, pull cursor, idempotency keys |
| Hash-pin before execute | SHA-256 verify (already gates print) | Keep; bind expected URL+hash into the signed job payload so a leaked presign cannot redirect content |

### Rejections (do not copy)
Remote desktop/KVM/terminal/tunnels/relay multiplexing; Intel AMT stack; multi-server federation; MQTT broker; self-minted cert PKI (Printelyx's HMAC-hash-at-rest is simpler and shipped); in-memory presence (fatal on Vercel); **agent-side hot-swappable "core" pushed by the server — a remote-code-execution feature; explicitly rejected as an attack surface**; static shared-secret enrollment (Printelyx's single-use ticket is strictly stronger).

---

## 2. Syncthing — device identity & connection management

Repository: https://github.com/syncthing/syncthing · MPL-2.0 (LICENSE at HEAD `76540b6`, 2026-11-30).

### Key mechanisms (with evidence)

- **Identity**: self-signed X.509 cert with **Ed25519** keypair generated at first start (`cmd/syncthing/main.go:450` → `lib/tlsutil/tlsutil.go:111`); Device ID = `SHA-256(raw DER cert)` (`lib/protocol/deviceid.go:46-48`) — binds the whole cert, so cert renewal = new identity = re-approval everywhere.
- **Persistence**: plain unencrypted PEM at 0600 (`cert.pem`/`key.pem`) — **weaker than PrintEXE's DPAPI-protected token file**. No rotation, ever.
- **Verification**: `InsecureSkipVerify=true` TLS + manual pinning: dialer pins expected ID (`lib/connections/service.go:1167`), acceptor checks the allowlist (`lib/model/model.go:2272`). No CA, no CRL.
- **Reconnect**: 1 s → 60 s exponential ramp then event-driven; per-address 20 s redial; forced-redial cooldown with penalty; dial queue demotes flappers (<5 s connections) and shuffles stale entries.
- **Revocation**: config removal closes all live connections immediately (`lib/model/model.go:3099-3106`); a *stolen key remains valid forever* — no cryptographic revocation.

### The device-keypair cost-benefit (decision required by the program)

Threat-by-threat (full table in the detailed report): a file-based keypair adds **~nothing** over the current model — remote attackers are already blocked by TLS + HMAC-hash-at-rest; local malware stealing the DPAPI token file steals the DPAPI key file just as easily (Syncthing itself accepts this tradeoff with weaker at-rest protection than Printelyx has); DB leaks are harmless under both; and **key rotation is strictly harder** than the existing token rotation (new key = new identity, needing two-trusted-keys logic, i.e. rebuilding token rotation on top of keys). The only genuine security delta is **TPM/non-exportable CngKey** attestation — a materially bigger project (fleet TPM availability, key recovery on motherboard replacement) with no current requirement.

**Verdict: DO NOT ADOPT** device keypairs. Revisit (**ADOPT LATER**) triggers: (1) enterprise attestation requirement → design as TPM non-exportable keys + challenge-response, never file-based; (2) authenticated requests ever leave the TLS session (queue-based delivery, agent-to-agent links) → per-message signatures; (3) mTLS termination becomes cheap AND fleet audit demands it. If ever adopted: **additive**, never a rip-and-replace.

### Connection lessons adopted regardless (→ G-5, G-2)
- Activity-derived keepalives instead of a fixed 15 s metronome.
- **3× timeout margin**: Syncthing pings at 45-90 s against a 300 s receive timeout; PrintEXE's current 15 s heartbeat vs 30 s offline cliff is a 2× margin that flips devices offline on one lost packet — widen to 3× in Phase 5.
- Cooldown-then-resume reconnect state machine (penalty box for flapping endpoints).
- Per-endpoint error telemetry `{When, Error}` and event-driven status transitions.

---

## 3. CUPS — scheduler, job lifecycle, physical-print safety

Repository: https://github.com/OpenPrinting/cups · Apache-2.0 + NOTICE (LICENSE at HEAD `cb30cf8`, 2026-12-01).

### Key mechanisms (with evidence)

- **Single chokepoint**: every job-state change funnels through `cupsdSetJobState()` (`scheduler/job.c:2556`); `finalize_job()` (`job.c:3282-3605`) is the *only* interpreter of backend exit codes; the scheduler is a single-threaded select() loop (`scheduler/main.c:690`) woken by the earliest timer.
- **Exclusivity**: a job starts only if `!job->printer && printer->state==IDLE && !printer->job`, then binds `job->printer ↔ printer->job` (`job.c:353-418`) — one job slot per printer; the SQL analog for G-3 is a **conditional UPDATE claim**.
- **Exit-code contract** (`cups/backend.h:24-34` → `finalize_job`): 0=OK; 1 FAILED→error-policy (default: printer STOPPED + job PENDING); 2 AUTH→HELD; 3 HOLD→HELD indefinite; 4 STOP→queue stopped; 5 CANCEL→CANCELED; 6 RETRY→`tries++`, HELD 300 s, **ABORTED after 5 tries**; 7 RETRY_CURRENT→immediate PENDING with **no counter (the one behavior not to copy — infinite loop)**.
- **Completion evidence** = backend exit 0 (`job->status==0`, `job.c:3220`); page counts are accounting (`PAGE:` lines, `update_job()` `job.c:5239`), not the trigger. No physical confirmation beyond the backend's own report — PrintEXE's spooler-correlation (HasPrintedAsync) is already richer.
- **Watchdogs**: `cancel_time` (MaxJobTime 3 h stuck-job), `kill_time` (SIGTERM→SIGKILL escalation after JobKillDelay 300 s), hold/pending timeouts — all deadlines stored on the job, the loop wakes for the earliest.
- **Crash recovery**: startup scans the spool (`load_request_root`); **PROCESSING → PENDING demotion on reload** (`job.c:1928-1932`) — CUPS requeues blindly. Safe for office printing where "never reached the device" is the common case; **unsafe for Printelyx** (a marketplace cannot double-print paper) — PrintEXE's existing `UncertainSpooled` rule must win. Adopt the *shape* (persist every transition; scan nonterminal jobs at startup) but route uncertain dispositions to review, not the queue.
- **Queue-stop on device failure** (`CUPS_BACKEND_STOP` → printer STOPPED + job PENDING): later jobs are not attempted against a broken printer — protects every job's attempt budget.

### Printelyx adoptions (→ G-3, G-6, Phase 7/10)
1. **One server-side transition function** with terminal-sink validation (CUPS even rejects cancel-on-terminal, `ipp.c:3673`) — extends the existing claim-service pattern to a full state machine.
2. **Closed receipt-outcome enum** from PrintEXE (ok / failed-retryable / failed-terminal / auth-needed / device-stopped / uncertain / canceled-at-device) with a single server-side classifier.
3. **Bounded retry**: `attempt_count`, max 5, 300 s backoff, then terminal dead-letter `failed` with reason — *every* requeue increments the counter (the RETRY_CURRENT lesson).
4. **Two-tier watchdogs on leases**: soft expiry (no renew → reclaim, 90-300 s) + hard max in-flight time (30-60 min for large PDFs), deadlines stored server-side.
5. **Restart recovery**: startup scan of nonterminal local jobs → reconcile with server state; uncertain physical outcomes → review, never auto-requeue.
6. **Reasons taxonomy** (job-state-reasons keywords) on jobs and printers for observability.

### Mapping (CUPS → Printelyx)
PENDING→dispatcher-visible pending; HELD→retry_wait (new state with `available_at`); PROCESSING→claimed/in-flight (lease); STOPPED→paused (manual restart); CANCELED/ABORTED/COMPLETED→canceled/failed-terminal/completed; **no CUPS analog→`UncertainSpooled` (Printelyx novel, keep)**; IPP printer states→PrintEXE printer health with structured reasons arrays.

---

## 4. NATS JetStream — durable delivery semantics vs PostgreSQL

Repository: https://github.com/nats-io/nats-server · Apache-2.0 (LICENSE at HEAD `eb880ab`, 2026-12-01).

### Key mechanisms (with evidence)

- Persistence: `stream.go:7459` → `fileStore.StoreMsg`; fsync only in SyncAlways mode, default sync interval 2 min (`filestore.go:345`) — **less durable per-commit than PostgreSQL WAL**. Restart redelivery proven by persisted `ConsumerState{Delivered, AckFloor, Pending, Redelivered}` (`store.go:470-549`, `consumer.go:3564`).
- Pull consumers deliver nothing until a request waits (`consumer.go:5615`) — **pull is poll-shaped**; REST polling + Socket.IO wake is the same pattern.
- Ack protocol (`processAck`, `consumer.go:2889-2937`): `+ACK` / `-NAK [delay]` / `+WPI` (in-progress; resets the pending timestamp `progressUpdate:2940` — note: the documented `%!WORKING(pct)` token does not exist server-side) / `+NXT` / `+TERM`; floors advance contiguously only (`moveAckFloor:4038`).
- AckWait redelivery: single `checkPending` timer (`consumer.go:6301`); visibility enforced structurally by the in-memory pending map under one mutex — **cannot exist on serverless**.
- MaxDeliver: stops delivery, **advisory-only, no DLQ** (`jetstream_api.go:286`) — a PostgreSQL `dead` state is strictly better.
- At-least-once: duplicates by design (`TestJetStreamConsumerMaxDeliveries` expects 5 deliveries of one message; `TestJetStreamRedeliverAndLateAck` pins the late-ack race). **Idempotency is mandatory under either architecture.**

### PostgreSQL-equivalence verdict (the architecture decision)

Every JetStream semantic maps to a sufficient PostgreSQL equivalent: job rows (durable storage, stronger per-commit), pending polling (pull), `/received` + status (ack — improved by lease-token conditioning that *rejects stale acks*, which JetStream does not), lease expiry (AckWait), `UPDATE … WHERE lease_expires_at < now()` / `FOR UPDATE SKIP LOCKED` (visibility timeout — race-safe across serverless instances), lease-renew (in-progress), attempts+`next_attempt_at` columns (MaxDeliver/backoff), per-device cursor (durable consumer position), job-id dedup (at-least-once idempotency).

**Conditions (C-1..C-6) carried into Phase 7:** C-1 extend lease claim/renew/release/pullback to PC agents (closes G-3/G-6 — the one place the semantics are *absent today*, not impossible); C-2 single-statement atomic claims (no read-then-write across requests); C-3 expiry predicates against DB `now()` only, never instance clocks; C-4 status reports carry the claim/lease token and are applied conditionally (idempotent, stale-rejecting); C-5 `max_attempts` + dead-letter state + backoff constant table; C-6 keep agent-side idempotency (local-queue job-id dedup, print-idempotent execution).

**Do NOT adopt NATS.** It would add a 3-node cluster and a dual-write problem without removing any requirement. Revisit only for a genuinely different workload (massive pub/sub fan-out, cross-region messaging) — not durable job delivery.

---

## 5. Consolidated adoption register (feeds Phase 2 architecture)

| # | Pattern | Source | Closes gap | Phase |
|---|---|---|---|---|
| A1 | Classified, code-carrying rejections; server holds (never storms) | MeshCentral | (already shipped both sides) | keep |
| A2 | Retryability triage: network/5xx/429 → backoff; 4xx → permanent | MeshCentral | G-5 | 5/9 |
| A3 | Heartbeat backoff: exponential + full jitter (15 s → cap 5 min), fast recovery on success | MeshCentral (exceed it) + Syncthing ramp | G-5 | 5 |
| A4 | 3× timeout margin (heartbeat vs offline detection) | Syncthing | G-5 | 5 |
| A5 | Graded presence tiers (fresh/stale/dead) derived from lastSeenAt; no stored online flag | MeshCentral | — | 5 |
| A6 | Unauthenticated reachability probe distinct from authenticated check | (shipped `e47b843`) | — | keep |
| A7 | Sync coordinator: single owner of heartbeat/backoff/cursor/idempotency | MeshCentral | G-2 | 9 |
| A8 | Reconnect reconciliation: cursor handshake on first contact after a gap | MeshCentral | G-10 | 8 |
| A9 | Snapshot cursor/revision for incremental sync (stable tie-breaker, not timestamps alone) | program requirement (JetStream consumer position analog) | G-4 | 6 |
| A10 | Lease claims for PC agents (atomic conditional UPDATE, SKIP LOCKED) | CUPS slot + JetStream visibility | G-3 | 7 |
| A11 | In-progress lease renewal (printing extends); refuse renewal after takeover | JetStream +WPI (stricter) | G-6 | 7 |
| A12 | Bounded retry: attempts max 5, 300 s backoff, dead-letter terminal state; every requeue counts | CUPS | G-6 | 7 |
| A13 | Two-tier watchdogs: soft lease expiry + hard max in-flight; deadlines server-side | CUPS | G-6 | 7 |
| A14 | Single server-side transition chokepoint + closed receipt-outcome enum classifier | CUPS | G-6 | 7/11 |
| A15 | Startup scan of nonterminal jobs → uncertain → review, never auto-requeue | CUPS (shape) + Printelyx rule (disposition) | — | 9/10 |
| A16 | Queue-stop on printer failure (claims gated by printer health) | CUPS | — | 7 |
| A17 | Reasons taxonomy on jobs/printers for observability | CUPS | — | 12 |
| A18 | Transactional outbox for event publication (business state + event row in one transaction) | program requirement (JetStream stream analog) | — | 15 |
| D1 | **Decision: no device keypair** (TPM-only trigger documented) | Syncthing | — | — |
| D2 | **Decision: no NATS** (PostgreSQL + conditions C-1..C-6) | JetStream | — | — |

## 6. License compliance

All four projects are permissive/copyleft-open (Apache-2.0 ×3, MPL-2.0 ×1) — but **no source code has been or will be copied**: every adoption above is a pattern-level reimplementation, independently expressed in TypeScript (SaaS) and C# (PrintEXE). This avoids all attribution/notice obligations for copied code while keeping the architectural lessons. If any future change copies source (not recommended), the copying commit must preserve copyright notices, follow the source license, document the copied files and modifications, and pass a license compatibility review — a deliberate legal decision, not an engineering convenience.

## 7. Detailed reports

The four full reports with complete question-by-question evidence (file:line citations, state diagrams, exit-code tables, the threat-by-threat keypair analysis, and the per-semantic PostgreSQL equivalence table) are preserved alongside this document:

- `docs/engineering/research/meshcentral.md`
- `docs/engineering/research/syncthing.md`
- `docs/engineering/research/cups.md`
- `docs/engineering/research/nats-jetstream.md`
