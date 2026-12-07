# Print Queue & Job Sync — Research Summary

> How Printelyx's print-queue and device-sync architecture compares to
> open-source and industry systems (CUPS, PrintNode, PaperCut, offline-first
> SaaS), what is already best-in-class, and where the remaining gaps are.
>
> Status: 2026-12-07. Written for the "research job sync/queue from open
> source projects" request. Companion docs: `SYNC_PROTOCOL.md` (design),
> `DESKTOP_INTEGRATION.md` (PrintEXE protocol alignment).

## 1. What the industry does

| System | Queue pattern | Sync pattern | Notable |
|---|---|---|---|
| **CUPS** (Linux/Mac printing) | Central spooler: `pending → processing → completed` job states; per-printer queues with filtering pipelines | n/a (local daemon) | Job states + `job-state-reasons` are the vocabulary every print system copies |
| **PrintNode** (cloud print SaaS) | Server holds jobs; desktop agent LONG-POLLS `/printjobs`, claims by ID, reports back | Client pull only | Agent auth via per-device API keys; content fetched by signed URL |
| **PaperCut** (print management) | Release stations: jobs queue until a human releases at the device | Server authoritative | "Secure release" — verify content + identity before it prints |
| **OctoPrint** (3D print, gold standard OSS remote agent) | Job queue with claim + lease; agent heartbeats; web UI shows live agent state | Server-authoritative + event socket | The claim/lease/heartbeat triad Printelyx implements |
| **Offline-first SaaS (Stripe/Square POS pattern)** | Transactional outbox → client cursor pull | Monotonic revision per scope; full snapshot when cursor too old | Exactly the `SyncEvent` + `Shop.syncRev` design |

## 2. Where Printelyx already matches or beats them

All of these are LIVE in this repo (endpoints under `/api/v1/agents/*`,
`/api/v1/sync/*`, `/api/v1/companion/*`):

1. **Claim + lease + renew + pullback** (`jobs/[id]/claim`, `lease/renew`,
   `release`, `pullback`) — the OctoPrint triad. A claimed job has a lease
   that expires; a crashed agent's job returns to the queue automatically.
2. **Heartbeat presence** (`agents/heartbeat` + every authed call refreshes
   `lastSeenAt`) — the dashboard's online/offline printer badges are real.
3. **Transactional outbox** (`src/lib/sync/outbox.ts`): every mutation
   appends a `SyncEvent` row IN THE SAME DB TRANSACTION as the change, with
   a per-shop monotonic `rev` counter (UNIQUE-constraint-backed). This is
   Stripe's outbox pattern — "a successful write can never be invisible to
   devices." (Adopted from earlier open-source sync research; see the
   outbox header comment.)
4. **Cursor pull with snapshot fallback** (`sync/pull`): devices pull
   `WHERE rev > cursor`; a cursor older than the retained event window gets
   `deltaSafe: false` → full snapshot instead of a silently-incomplete
   delta.
5. **Content verification before print**: `sha256` computed server-side at
   confirm time, delivered in the pending-jobs payload, verified by the
   agent against the downloaded bytes BEFORE printing (PaperCut's
   "secure release" idea, applied to integrity).
6. **Device auth hardening** (v2 HMAC + pepper, legacy fallback, rotation
   with 10-min read-only grace window, disable-revocation) — stronger than
   PrintNode's static API keys.
7. **Command queue** (`companion/commands`) — remote pause/resume/diagnostic
   commands to agents, polled with backoff.
8. **Realtime push** (socket.io mini-service on :3003, JWT-authed
   shop rooms) — order events reach the dashboard without polling.

## 3. Honest gaps (ranked)

1. **Webhook/push to the agent** — job dispatch is still agent-poll
   (2s cadence). CUPS/OctoPrint can push. The socket.io infra exists; wiring
   `job:new` pushes to paired agents would cut print latency from
   ~2s to ~200ms. LOW effort, visible win.
2. **No per-job retry policy surface** — a failed print currently relies on
   the agent's local SQLite crash-replay (PrintEXE) or operator reroute.
   A server-side `attempts` counter + max-retry + dead-letter state would
   match CUPS' `job-state-reasons` observability. MEDIUM effort.
3. **Queue depth is derived, not indexed** — the shop landing's wait
   estimate sums queued sheets on demand. A materialised `queueDepth` on
   Shop (updated by the outbox appender) would make it O(1) at render.
   LOW effort.
4. **PrintEXE protocol alignment** — the .NET client still speaks its own
   auth header/pairing (see DESKTOP_INTEGRATION.md §2). The Bun print-agent
   (`mini-services/print-agent/`) is the protocol source of truth;
   PrintEXE must adopt `Authorization: Bearer` + ticket pairing.

## 4. Recommendation

The queue/sync CORE is already at/above industry standard — do not rebuild
it. The next premium win is gap #1 (socket.io push for `job:new` to
agents), which reuses the existing realtime service and turns the
"premium design" ask into a latency improvement the shopkeeper can feel.
