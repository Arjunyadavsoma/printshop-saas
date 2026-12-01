# Device Sync Architecture — Phase 2 Design

**Date:** 2026-12-01 · **Program:** Printelyx device synchronization redesign
**Status:** DESIGN (target state). Sections marked **[CURRENT]** describe verified existing behavior (see `DEVICE_SYNC_BASELINE.md` for evidence); sections marked **[TARGET]** describe what this program implements, each tagged with its implementation phase. Nothing aspirational is presented as shipped.

**Architecture decision (from `OPEN_SOURCE_SYNC_RESEARCH.md`):** retain and harden — **PostgreSQL-backed durable synchronization + REST pull + Socket.IO wake-up + persistent local queue**. No NATS, no Redis, no device keypair PKI, no new infrastructure. PostgreSQL is authoritative; REST is the source of truth for sync; Socket.IO is acceleration; the PrintEXE SQLCipher queue is the durable local execution state.

---

## 1. System responsibilities

| Concern | Authoritative side | Notes |
|---|---|---|
| Shop identity, device registration & authorization, orders, payments, print jobs, job assignment, leases, server-side status, audit history | **SaaS (PostgreSQL)** | Never trust client-supplied shop/device ids — identity derives from the credential (`withDeviceAuth` resolves the PrintAgent row) |
| Local device runtime, local queue persistence, local printer configuration & execution, local execution diagnostics, locally observed print outcomes | **PrintEXE (SQLCipher + DPAPI)** | Uncertain physical outcomes are a *local* observation first; server records them as reported |

Neither side silently overwrites the other: SaaS never fabricates a print outcome; PrintEXE never fabricates registration state (a device is registered only when the server confirmed it).

## 2. Communication channels

| Channel | Purpose | Failure mode |
|---|---|---|
| **REST** (authoritative) | pairing, heartbeat, token exchange/rotation, snapshots (cursor), pending jobs, claim/renew/release, receipts, status reports, diagnostics | Independent of everything else; must work alone |
| **Socket.IO** (acceleration) | wake-up on new job / shop data change / device status notifications / operational alerts | Loss changes latency, never correctness; reconnect triggers reconciliation |
| **Local persistent queue** | accepted jobs, execution progress, retry state, restart recovery | Survives app + Windows restarts; prevents duplicate execution |

## 3. System context

```mermaid
flowchart LR
    subgraph Customer
        C[Customer web/app]
    end
    subgraph SaaS[Vercel serverless + Supabase PostgreSQL]
        API[REST API /api/v1]
        RT[Socket.IO relay]
        DB[(PostgreSQL: shops, orders, jobs,\nPrintAgents, leases, SyncEvents)]
    end
    subgraph Windows["Shop PC (PrintEXE .NET 10 WPF)"]
        SC[Sync Coordinator\n(heartbeat / snapshot / poll / claim)]
        LQ[(SQLCipher local queue)]
        PR[Print pipeline\nSumatraPDF / GDI / spooler]
        DIAG[Diagnostics\nthree independent facts]
    end
    C -->|order + payment| API
    API --> DB
    DB --> RT
    RT -->|wake-up (acceleration only)| SC
    SC -->|REST: heartbeat, snapshot?cursor, pending, claim, receipt, status| API
    SC --> LQ
    LQ --> PR
    PR -->|outcome / uncertain| SC
    SC --> DIAG
```

## 4. Device enrollment (pairing) — [CURRENT, hardened in Phase 4]

```mermaid
sequenceDiagram
    participant SK as Shopkeeper (web, session JWT)
    participant SaaS as SaaS
    participant EXE as PrintEXE
    SK->>SaaS: POST /companion/pairing/begin (mint ticket)
    SaaS-->>SK: ticket (64-hex, short TTL, SHA-256 at rest)
    SK->>EXE: transcribes/pastes ticket
    EXE->>SaaS: POST /companion/pair {ticket, deviceName, version, os}
    SaaS->>SaaS: lookup by hash; expiry check; atomic first-wins consume (status='active'→'consumed', 0 rows=409)
    SaaS->>SaaS: entitlement re-check (consume-time + post-insert)
    SaaS->>SaaS: mint 64-hex device token; store versioned HMAC hash; insert PrintAgent
    SaaS->>SaaS: link ticket, resolve shop, audit — on failure: COMPENSATION (delete agent row; ticket stays consumed)
    SaaS-->>EXE: {agentId, deviceToken (once), shopId, shopName, protocolVersion}
    EXE->>EXE: DPAPI-protect token; atomic persist (.tmp/.bak/verify); pairing metadata (non-secret ids)
    EXE->>SaaS: POST /agents/heartbeat (first authenticated beat)
    SaaS-->>EXE: 200 {agentId, online:true, ts}
    Note over EXE: Device state: Connected
```

**[TARGET Phase 4] additions:** protocol version negotiation in the pair response (`minProtocol`, `protocolVersion`); pairing metadata already persisted client-side (`e47b843`); ticket minting gains the same per-IP rate limiting class as consumption (MeshCentral enrollment-gate pattern, A-register A1). All existing guarantees retained: single-use, expiry, atomicity, compensation, no half-registered device, re-pairing never deletes local queue/history.

## 5. Token & session management — [CURRENT]

Two independent credential domains, never conflated:

- **Device credential** (long-lived 64-hex token): HMAC-hash at rest (`hashDeviceToken` v2 + legacy fallback); rotation via `/companion/token/rotate` keeps `prevTokenHash` valid read-only for a 10-minute grace window (allowlist: heartbeat, read-only polling, rotation recovery); server-side distinguishable rejection codes (`DEVICE_TOKEN_MISSING/INVALID`, `DEVICE_DISABLED`, `TOKEN_OVERLAP_READ_ONLY`, `AUTH_CONFIGURATION_ERROR`).
- **Shopkeeper session** (15-min JWT + single-use refresh): DB-backed rotation (`RefreshToken` table, atomic winner-take-all consume); refresh errors distinguish `DEVICE_REFRESH_INVALID / DEVICE_REFRESH_REPLAYED / DEVICE_REFRESH_EXPIRED`; client single-flight refresh (`e4c3456`/`aa66118`) with in-flight registration before lock release; confirmed-401 revokes the session (memory + disk), network/5xx never do.

**[TARGET Phase 3] hardening:** the lost-refresh-response case (server rotated to B, client still holds A) is handled by the *existing* grace semantics at the device layer and by `DEVICE_REFRESH_REPLAYED`-aware client UX: a replayed-code 401 triggers ONE immediate re-login attempt via stored credentials rather than a blind retry of A (design note — shopkeeper sessions are interactive, so the failure surface is a sign-in prompt, not a device outage).

## 6. Heartbeat & connection management — [CURRENT → TARGET Phase 5]

**[CURRENT]:** fixed 15 s timer; server marks offline after 30 s (2× margin — flips on one lost packet); presence = stored `isOnline` flag + `lastSeenAt`; breaker on 401/403; disabled-recovery watch probes 1/min.

**[TARGET Phase 5] — heartbeat protocol v2:**

```mermaid
sequenceDiagram
    participant EXE as PrintEXE Sync Coordinator
    participant SaaS as SaaS /agents/heartbeat
    loop every base=30s ± full jitter (success)
        EXE->>SaaS: POST heartbeat {appVersion, platform, printerName, printersOnline, localQueueCount, lastSyncCursor}
        SaaS->>SaaS: withDeviceAuth (hash→agent, disabled check, rate limit); lastSeenAt=now()
        SaaS-->>EXE: 200 {agentId, serverTime, heartbeatIntervalHint?, syncHint{cursor, dirty}}
        Note over EXE: onSyncHint.dirty → trigger snapshot delta immediately
    end
```

- **Cadence:** base 30 s (halves current Vercel invocations; 3× margin against the 90 s staleness threshold — Syncthing A4), full jitter ±20%; on consecutive failures exponential backoff 30 s → 60 s → 120 s → 300 s cap (A3); **first success after failures resets to base** (fast recovery, MeshCentral lesson inverted — exceed it).
- **Retryability triage (A2):** network/timeout/5xx/429 → backoff and retry; 401/403 with a classified body → circuit breaker (existing); **never** hammer on 4xx.
- **Presence tiers (A5):** SaaS derives from `lastSeenAt` only — `fresh` (< 90 s), `stale` (< 5 min), `dead` (≥ 5 min); the stored `isOnline` flag becomes a cache of `fresh` (updated on write, never authoritative for reads in v2 consumers); dashboards + dispatcher use tiers (`fresh` only for job eligibility — replaces the current 30 s hard cutoff in `findEligibleAgents`).
- **Heartbeat is idempotent, shop-scoped, and cheap:** one UPDATE + optional realtime event (already the case); no server-side timers (serverless — eligibility is evaluated lazily via `WHERE last_seen_at > now() - interval`).
- **Connection state machine (client):** `Unpaired → Pairing → Paired(registered) → Connecting → Connected`, with terminal side-states `Rejected(401)`, `Disabled(403)`, `BackendMisconfigured(500 AUTH_CONFIGURATION_ERROR)`; cloud connectivity is tracked SEPARATELY from printer health (already true; enforced in diagnostics).

## 7. Order synchronization — [CURRENT → TARGET Phase 6]

**[CURRENT]:** `SyncEngine` 15 s loop; session path (signed-in) pulls shop/orders/analytics/devices; device path (paired, not signed-in) pulls `GET /companion/shop-snapshot`; failed section = null (preserve), authoritative empty = `[]` (clear); no cursor — full pull every tick (G-4).

**[TARGET Phase 6] — versioned, cursor-based incremental snapshots:**

```mermaid
sequenceDiagram
    participant EXE as Sync Coordinator
    participant SaaS as SaaS
    Note over EXE: first sync (no cursor)
    EXE->>SaaS: GET /companion/shop-snapshot
    SaaS-->>EXE: {snapshotId, shopId, serverTs, cursor: R0, orders[], pagination, protocolVersion}
    Note over EXE: steady state
    EXE->>SaaS: GET /companion/shop-snapshot?cursor=R0
    SaaS->>SaaS: read SyncEvents where rev > R0 (shop-scoped)
    SaaS-->>EXE: {cursor: R1, changes:{orders:{upserted[], deleted[]}} | full:true, orders[]}
    Note over SaaS: no events → {cursor: R0, changes: empty} (authoritative no-change)
```

- **Cursor mechanism (A9):** a per-shop **monotonic revision** from a `SyncEvent` outbox table. Every transaction that mutates order/job/shop state appends a `SyncEvent (shopId, rev, kind, payload)` row **in the same transaction** (transactional outbox, A18) — this is the durable event publication; a sweeper (piggy-backed on existing crons + lazy reads) publishes Socket.IO notifications from the outbox. Publishing failures never lose events (they're in the DB).
- **Snapshot semantics (unchanged, verified):** successful empty = authoritative clear; failed = preserve; partial = missing pages never mean deletion; stale snapshot (cursor regression) rejected client-side.
- **Client rules:** cursor persisted with the local snapshot (transactional local write); full snapshot replaces when `full:true` or on cursor-too-old (server returns full when the event window is trimmed); every response validated against the shop identity from the credential.
- **UI:** on success — refresh visible lists, counts, last-sync ts, clear resolved errors; on failure — preserve data, show stale banner + error category + manual retry (existing Sync Center behavior, kept).

## 8. Print-job delivery — [CURRENT → TARGET Phase 7]

**[CURRENT]:** PC agents receive dispatcher-gated pending lists (AUTO executorMode, not held, not claimed, printer has WINDOWS_QUEUE path from an online PC agent); no exclusive claim for PC (G-3); idempotent `/received` receipt; `/status` reports; lease claim/renew/release/pullback exists for MOBILE only.

**[TARGET Phase 7] — lease-based claims for ALL executors (C-1..C-6):**

```mermaid
sequenceDiagram
    participant EXE as Sync Coordinator
    participant SaaS as SaaS
    EXE->>SaaS: GET /agents/jobs/pending
    SaaS-->>EXE: eligible jobs (metadata + presigned URLs 900s + SHA-256; claim REQUIRED marker)
    EXE->>SaaS: POST /agents/jobs/:id/claim
    SaaS->>SaaS: UPDATE jobs SET status='claimed', claim_token=gen, lease_owner=$agent,\n  lease_expires_at=now()+interval '180 seconds', attempts=attempts+1\n  WHERE id=$1 AND status IN ('pending','retry_wait') AND (lease_expired OR unclaimed)
    SaaS-->>EXE: {claimId(leaseToken), leaseExpiresAt, jobVersion, document metadata, print settings}
    EXE->>EXE: download presigned PDF (bounded retries, temp file)
    EXE->>EXE: SHA-256 verify → atomic rename into local queue (SQLCipher, idempotent by jobId)
    EXE->>SaaS: POST /agents/jobs/:id/received {claimToken, checksum, fileSize}
    Note over EXE: printing (long-running)
    loop lease renew every 60s while in-flight (in-progress ack, C-4)
        EXE->>SaaS: POST /agents/jobs/:id/lease/renew {claimToken, progress}
        SaaS->>SaaS: conditional UPDATE … WHERE claim_token=$token AND status='claimed' (refuse after takeover)
    end
    EXE->>SaaS: POST /agents/jobs/:id/status {claimToken, status: completed|failed|uncertain, …}
    SaaS->>SaaS: single transition chokepoint validates state + claim token (stale → 409 job-state-conflict, idempotent re-report → 200)
```

- **Atomicity (C-2):** one conditional UPDATE per claim (no read-then-write); `FOR UPDATE SKIP LOCKED` for batch eligibility scans. Two concurrent agents can never both hold an active claim — the second UPDATE matches zero rows.
- **Clocks (C-3):** every lease/expiry predicate uses PostgreSQL `now()` only.
- **Lease expiry = review, never auto-reprint (corrected to match the shipped, stricter semantic):** an expired lease moves the job to `uncertain` (needs_review, visible in the shop dashboard) — exactly the existing `claim-service` behavior (`checkLeaseExpiry`). At-least-once receipts mean "no receipt" cannot prove "never spooled", so the server NEVER auto-requeues an expired claim (a lost receipt after a spool submission would double-print). Fast recovery for the common transient case instead happens through **client-initiated release**: an agent that knows it failed BEFORE spooling (download error, hash mismatch, queue-full, user-cancel) calls `/release` with an explicit reason — that requeues safely with `attempts+1` (bounded by max-attempts → dead-letter). Crash-without-release → uncertain → operator reviews and requeues. This satisfies both program rules: "lease expiry makes the job recoverable" (explicit, visible, one-click) and "uncertain physical outcomes never auto-reprint".
- **In-progress renewal (C-4/A11):** active printing extends the lease; renewal is refused after takeover (stricter than JetStream).
- **Bounded retry + dead-letter (C-5/A12):** `attempts` increments on every claim; max 5; backoff `next_attempt_at` = now + 60s×2^(attempts-2) clamped [60s, 900s] (CUPS 300 s fixed → capped exponential per JetStream backoff arrays); exceeding max → terminal `failed` (dead-letter) with reason + attempt history preserved.
- **Two-tier watchdogs (A13):** soft = lease expiry (180 s initial, renew 60 s); hard = `max_in_flight_deadline` (45 min) stored on the job — the first scan past it moves the job to `uncertain` with `watchdog_expired` reason (same review path as lease expiry — a job stuck in-flight for 45 min may be spooled and hung, so it gets review, never auto-requeue).
- **Eligibility gate additions (A16):** a printer-health `stopped` state gates claims for that shop's printers (queue-stop-on-device-failure) — jobs stay pending instead of burning attempts against a broken printer.
- **Receipt-outcome enum (A14):** `ok | failed_retryable | failed_terminal | auth_needed | device_stopped | uncertain | canceled_at_device` — one server-side classifier maps them to transitions (CUPS `finalize_job` pattern); `uncertain` → server marks `needs_review` (visible in shop dashboard), never auto-requeue.

## 9. Job execution & physical print safety — [CURRENT, extended Phase 10]

**[CURRENT]:** local statuses include `UncertainSpooled`; `SpoolerOutcomeUncertainException` parks jobs; crash recovery quarantines uncertain jobs; spooler correlation via `HasPrintedAsync(spoolerJobId)`; print-idempotent execution (stable execution identity prevents duplicate submission).

**[TARGET Phase 10] additions:** the local state model gains explicit stages mirroring the SaaS receipt enum (`Ready → Downloading → Verified → Queued → Spooling → SpoolerAccepted → Printed(evidence) | Failed | UncertainSpooled | NeedsReview`); on startup the recovery scan reconciles every nonterminal local job against server state via `GET /agents/jobs/:id/status`-shaped queries (job version + server state) and routes: server-completed → mark local complete; server-recovered/reassigned → local → `NeedsReview` (never auto-requeue); lease still valid → resume. Printer health surfaces structured reasons (`paused`, `offline`, `paper`, `queue-stopped`) consumed by the claim gate (A16).

## 10. Socket.IO + REST fallback — [CURRENT → TARGET Phase 8]

**[CURRENT]:** Socket.IO client with REST-polling fallback; `job.dispatch` wake-ups; reconnect resumes polling.

**[TARGET Phase 8]:**
- Events (documented actual protocol): `job.available`, `shop.data.changed` (carrying the new outbox cursor), `device.status`, `server.alert`. Authenticated, shop-scoped rooms from the server-resolved agent identity — never client-supplied shop ids.
- **Reconnect reconciliation (A8/G-10):** on reconnect (or first heartbeat after a gap), the coordinator sends its stored cursor and requests a delta — the server answers from the outbox; missed events are thereby recovered; duplicates impossible by construction (client applies upserts keyed by entity id + cursor monotonicity).
- Polling continues independently at its own cadence with backoff when idle (pending-jobs poll backs off 30 s → 5 min when empty, resets on any wake-up event or job activity — Vercel-cost aware).

## 11. Recovery sequences — [TARGET Phase 9]

```mermaid
flowchart TD
    Start[PrintEXE startup] --> LoadCred{DPAPI token present?}
    LoadCred -- no --> Unpaired[Unpaired state → pairing UX]
    LoadCred -- yes --> LoadQueue[Load SQLCipher queue;\nscan nonterminal jobs]
    LoadQueue --> Probe[IsReachableAsync probe + first heartbeat]
    Probe -- transport fail --> OfflineQueued[Offline mode:\nlocal queue prints,\ncloud retry with backoff]
    Probe -- 401/403 --> Breaker[Breaker: rejected/disabled state;\nlast-known pairing identity shown]
    Probe -- 200 --> Reconcile[Reconcile:\nsnapshot cursor delta +\nnonterminal job states vs server]
    Reconcile --> Run[Connected:\ncoordinator loops with jitter]
    Run -- network loss --> OfflineQueued
    OfflineQueued -- reachability restored --> Probe
```

Recovery guarantees (from the program's success definition): Windows restart, app crash mid-print, network loss, API downtime, Socket.IO disconnection, expired access tokens, rotated refresh tokens, revoked devices, DB interruption, duplicate events/polls, partial downloads, spooler failure — each lands in a defined state with no silent data loss and no automatic reprint of uncertain jobs (A15).

## 12. Revocation — [CURRENT]

`DELETE /shops/me/devices/:deviceId` (dashboard) revokes + requeues; the agent's next heartbeat gets 401 `DEVICE_TOKEN_INVALID` → breaker → clean unpaired state; last-known pairing identity remains visible for support (`e47b843`); re-pairing preserves local queue + history; disable (`isEnabled=false`) → 403 `DEVICE_DISABLED` → disabled-watch probes 1/min, resumes automatically on re-enable (credential preserved). Shop transfer never happens implicitly — devices are revoked and re-paired (explicit authorization only).

## 13. Failure-handling matrix

| Failure | Detection | Client behavior | Server behavior | Data outcome |
|---|---|---|---|---|
| DNS/network/TLS/timeout | transport exception | offline state; local queue keeps printing; retry backoff; reachability=unreachable | n/a (nothing arrives) | no data loss; last-known snapshot labeled stale |
| HTTP 401 (device) | classified body | breaker; clear credential; re-pair UX; last-known identity shown | per-cause counter logged (no token material) | local queue preserved |
| HTTP 403 DEVICE_DISABLED | classified body | disabled state; probe 1/min | presence decays | resume on re-enable |
| HTTP 500 AUTH_CONFIGURATION_ERROR | classified body | operator-error state; no retry, no re-pair prompt | logged as configuration failure | n/a |
| HTTP 429/5xx | status | backoff (retryable class) | rate-limit headers honored | preserve everything |
| Socket.IO drop | disconnect event | REST continues; reconnect backoff; delta reconciliation on reconnect | outbox keeps events | no loss (cursor catch-up) |
| Partial download | size/SHA-256 mismatch | bounded retry; temp file; never print unverified | presign re-issue on next poll | no partial job enters queue |
| Lease expiry (agent died) | lazy eligibility scan | (replacement agent claims) | job re-eligible; attempt++ ; history records expiry | no silent loss; no auto-reprint (uncertainty surfaced) |
| Claim race (two agents) | zero-row conditional UPDATE | loser gets 409 → skips job | exactly one winner | exclusivity held |
| App crash mid-spool | startup scan | nonterminal → reconcile vs server; uncertain if spooled | server state + lease decide | uncertain → needs_review, never auto-requeue |
| Duplicate event/poll | idempotent keys | local queue dedup by jobId; upserts by id + cursor monotonicity | idempotent receipts; stale-token rejection | no duplicate prints |

## 14. Diagnostics contract — [CURRENT (`e47b843`) + Phase 12]

Three independent facts with timestamps (reachability via unauthenticated probe; authentication via backend verdict + stable code; registration = server-confirmed identity only), plus sync observability (pairing state, heartbeat result, snapshot count, last successful sync, realtime/poll state, error category), plus printer health with structured reasons. Phase 12 extends the Sync Center with: lease/claim visibility (active claim, lease expiry, attempt count), per-device sync cursor, outbox lag (server-side), and the example matrices from the program contract (401 = reachable+unauthenticated; timeout = unknown; success = healthy).

## 15. Security properties (carried from Part N requirements)

Hashed token storage + pepper (server), DPAPI at rest (client), high-entropy tokens (32-byte), single-use tickets (atomic), rotation with grace + read-only overlap, per-device rate limits, shop isolation by construction (identity-derived scoping), presigned URLs (900 s) + SHA-256 verify-before-execute, no secrets in logs/diagnostics ever, replay protection in the DB (not instance memory), constant-time comparisons where applicable, audit events on every security-relevant transition. No custom cryptography; platform primitives only.

## 16. Implementation mapping

| Phase (program) | Deliverable | Gaps closed |
|---|---|---|
| 3 | Token/identity hardening (replayed-refresh UX; protocol version surface) | G-9 |
| 4 | Pairing protocol v2 (rate-limit parity, version negotiation) | — |
| 5 | Heartbeat v2 (30 s base, jitter, backoff, tiers, sync hints) | G-5, G-1 |
| 6 | Outbox + cursor snapshots | G-4, A18 |
| 7 | PC lease claims, renewal, bounded retry, dead-letter, watchdogs | G-3, G-6 |
| 8 | Socket.IO reconciliation + poll backoff | G-10 |
| 9 | PrintEXE sync coordinator (single owner, no overlap) | G-2 |
| 10 | Print-state model + startup reconciliation + printer-health gating | A15, A16 |
| 11 | Contract governance (shared fixtures, compatibility matrix) | G-9 |
| 12 | Sync Center v2 (lease visibility, outbox lag, cursor) | G-8 |
| 13 | Security review (both repos) | — |
| 14 | Tests (unit, PostgreSQL integration, contract, failure-injection, E2E) | — |
| 15 | Production compatibility (pooling, cron, outbox sweeper) | — |

Side-quest OS-1 (cleanup-cron failures) is tracked separately and does not gate this program.
