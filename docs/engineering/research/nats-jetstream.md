# NATS JetStream — Durable Delivery Semantics Research (Task 1-d)
- Repository: https://github.com/nats-io/nats-server
- License: Apache-2.0 (verified at HEAD eb880ab)
- Inspected: depth-1 clone
- Central question: **can PostgreSQL-backed durable job delivery provide equivalent reliability semantics WITHOUT installing NATS?**
- Method: reading actual source (`server/`), not docs. All citations are `file:line` at HEAD `eb880abba51145ece4d16c140a1d6f443e90a41b` (2026-12-01).

---

## 1. Source files inspected (table)

| File | Lines | Role | What was inspected |
|---|---|---|---|
| `server/consumer.go` | 7,529 | Consumer engine: pull requests, pending tracking, ack processing, redelivery timer, backoff, max-deliver, recovery | `ConsumerConfig` (91–146), ack tokens (400–423), defaults (602–615), config defaults (618–735), config checks (738–880), consumer add (1055+), `hasMaxDeliveries` (2453–2480), inactive threshold (1525–1545), `processAck` (2889–2937), `progressUpdate` (2940–2949), `processNak` (3370–3444), `processTerm` (3453–3485), `ackWait` (3489–3496), `applyState` (3564–3588), `processAckMsgLocked` (3868–3983), `moveAckFloor` (4038–4051), `nextReqFromMsg` (4140–4175), `waitingRequest` (4178–4194), `processNextMsgRequest` (4791–4900+), `incDeliveryCount` (5001–5029), `notifyDeliveryExceeded` (5032–5047), `getNextMsg` (5118–5228), `processWaiting` (5232–5322), `loopAndGatherMsgs` (5528–5702+), `ackReply` (5839–5844), `deliverMsg` (5972–6029), `needFlowControl` (6052–6070), `trackPending` (6157–6187), `checkPending` (6301–6416), `isDurableConsumer` (6677–6692) |
| `server/store.go` | 920 | Consumer state persistence contracts | `ConsumerStore` interface (450–451), `ConsumerState` (470–479), `encodeConsumerState` (482–542), `Pending` struct (544–549) |
| `server/stream.go` | 9,886 | Stream storage, publish path, dedup window | `StreamConfig.Duplicates` (67), `JSMsgId` header (749), `setStreamConfigDefaults` dedup window (2044–2070), `StreamDefaultDuplicatesWindow = 2 * time.Minute` (1941–1942), publish path `processJetStreamMsg` → `store.StoreMsg` (6578+, 7457–7514), PubAck response (7582–7589) |
| `server/filestore.go` | 15,372 | File-backed message store | `FileStoreConfig` sync modes (72–75), `defaultSyncInterval = 2 * time.Minute` (345), `StoreMsg` (5794–5814), `flushPendingMsgsLocked` (9056–9141) incl. conditional `mfd.Sync()` at 9131–9140 |
| `server/jetstream_api.go` | 6,053 | API + advisory subjects | Advisory subjects `$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES` / `MSG_NAKED` / `MSG_TERMINATED` (285–292) |
| `server/jetstream.go` | 3,108 | JetStream enable/config surface | account limits (MaxAckPending etc., 70–73) |
| `server/jetstream_test.go` | 29,908 | Behavioral evidence | `TestJetStreamRedeliveryAfterServerRestart` (3581), `TestJetStreamWorkQueueAckWaitRedelivery` (2341), `TestJetStreamRedeliverCount` (5574), `TestJetStreamRedeliverAndLateAck` (5643) |
| `server/jetstream_consumer_test.go` | 15,269 | Behavioral evidence | `TestJetStreamConsumerBackOff` (996), `TestJetStreamConsumerMaxDeliveries` (3582), `TestJetStreamConsumerAckFloorFill` (3721), `TestJetStreamConsumerMaxDeliveryAndServerRestart` (4200), `TestJetStreamConsumerNotInactiveDuringAckWait` (10911), `TestJetStreamConsumerPullMaxWaitingOfOneWithHeartbeatInterval` (9339) |
| `server/jetstream_cluster_2_test.go` | — | Clustered backoff behavior | `TestJetStreamClusterRedeliverBackoffs` (4635) |
| `server/memstore.go` | — | Memory storage variant (for contrast) | consumer state Update (2788+) |

---

## 2. Answers to the 10 questions

### Q1 — Durable messages / streams: how are messages persisted, and what guarantees redelivery after restart?

**Storage.** A publish into a stream goes through `stream.processJetStreamMsg` → `store.StoreMsg(subject, hdr, msg, ttl)` (`stream.go:7459`). Two store implementations: `fileStore` (disk, default for `FileStorage`) and `memStore` (RAM, `MemoryStorage` — volatile, no restart guarantee).

In the file store, `StoreMsg` (`filestore.go:5794`) appends to an in-memory block cache and kicks an async flusher; `flushPendingMsgsLocked` (`filestore.go:9056`) appends to a `.msgs` block file, and **fsyncs only conditionally**:

```go
// filestore.go:9131-9140 (flushPendingMsgsLocked)
// Check if we are in sync always mode.
if mb.fs.syncAlways.Load() {
    if err = mb.mfd.Sync(); err != nil { ... }
```

`defaultSyncInterval = 2 * time.Minute` (`filestore.go:345`). So an R1 (single-replica) file stream can lose the tail of recent messages on an OS crash; full durability comes from RAFT replication (R≥3) where the PubAck is only issued after quorum commit (deliveries/acks are proposed to the RAFT group via `o.propose(...)` — `consumer.go:3181-3195`, `3243-3260`).

**Restart redelivery.** Two things are persisted and reloaded:
1. Messages (from msg-block files on disk).
2. **Consumer state**: `ConsumerState{Delivered, AckFloor, Pending map[uint64]*Pending, Redelivered map[uint64]uint64}` (`store.go:470-479`), where `Pending{Sequence uint64; Timestamp int64}` (`store.go:546-549`). On startup: `state, err := o.store.State(); o.applyState(state)` (`consumer.go:3552-3558`).

```go
// consumer.go:3564-3587 (applyState) — abbreviated
o.sseq = state.Delivered.Stream + 1
o.dseq = state.Delivered.Consumer + 1
o.adflr = state.AckFloor.Consumer
o.pending = state.Pending
o.rdc = state.Redelivered
if o.isLeader() && len(o.pending) > 0 {
    delay := 500*time.Millisecond + time.Duration(rand.Int64N(1000))*time.Millisecond
    ...
    o.resetPtmr(delay)   // re-arm the ack-wait timer
}
```

Proof by test: `TestJetStreamRedeliveryAfterServerRestart` (`jetstream_test.go:3581`) publishes 25 messages to a `FileStorage` stream, delivers unacked to a durable consumer, restarts the server, and asserts all 25 are redelivered. Also `TestJetStreamConsumerMaxDeliveryAndServerRestart` (`jetstream_consumer_test.go:4200`) shows delivery counts (`rdc`) survive restart.

**Verdict on the semantic**: durability = "message bytes + delivery bookkeeping survive restart; unacked messages become redeliverable based on their persisted timestamps." Timestamps are even *downsampled to seconds* on encode (`store.go:523-526`) — restart redelivery is second-granular, not nanosecond.

### Q2 — Pull consumers: how does a fetch work, and how is a delivered-but-unacked message tracked?

A pull request is a message published to the consumer's request subject. `processNextMsgRequest` (`consumer.go:4791`) parses it with `nextReqFromMsg` (`consumer.go:4140`): `{batch, expires, no_wait, max_bytes, heartbeat, priority_group}` (JSON) or a bare integer batch. The request is parked in an in-memory **wait queue** as a `waitingRequest{reply, n (batch), d (delivered), b (bytes), expires, hb, hbt, noWait}` (`consumer.go:4178-4194`).

The delivery loop `loopAndGatherMsgs` (`consumer.go:5528`) **does nothing in pull mode until a request is waiting**:

```go
// consumer.go:5615-5617
} else if o.waiting.isEmpty() {
    // If we are in pull mode and no one is waiting already break and wait.
    goto waitForMsgs
```

It then calls `getNextMsg` (`consumer.go:5118`): (a) redeliveries are served **first** from the in-memory redeliver queue (`rdq`), incrementing the delivery count `rdc[sseq]` (`consumer.go:5128-5168`); (b) otherwise a new message is loaded from the store via `LoadNextMsg` (`consumer.go:5206-5213`). Delivery to the puller happens in `deliverMsg` (`consumer.go:5972`), which for any ack policy ≠ AckNone calls:

```go
// consumer.go:5994-6002 (deliverMsg)
// Update delivered first.
o.updateDelivered(dseq, seq, dc, ts)
if ap == AckNone {
    o.adflr = dseq
    o.asflr = seq
} else {
    o.trackPending(seq, dseq)
}
```

**Tracking of delivered-but-unacked** is the in-memory map plus its persisted shadow:
- `o.pending map[uint64]*Pending` — stream-seq → {original consumer dseq, delivery timestamp} (`consumer.go:491`),
- `o.rdc map[uint64]uint64` — delivery counts (`consumer.go:496`),
- `o.rdq` / `rdqi` — redeliver queue (`consumer.go:494-495`),
- all mirrored to the consumer store via `updateDelivered → o.store.UpdateDelivered(...)` (`consumer.go:3181-3198`) so they survive restart (Q1).

`trackPending` (`consumer.go:6157-6187`) records/refreshes `pending[sseq] = &Pending{dseq, now.UnixNano()}` and arms the pending timer `ptmr` at the minimum relevant deadline.

### Q3 — Explicit acknowledgement: how are acks processed, what states exist?

Ack messages are sent by the consumer application to the reply subject carried on each delivered message; `ackReply` embeds `{delivery-count, stream-seq, consumer-seq, timestamp, num-pending}` (`consumer.go:5839-5844`, `ackReplyInfo` at 6450). The server parses them in `processAck` (`consumer.go:2889-2937`):

```go
// consumer.go:2903-2931 (processAck) — abbreviated
switch {
case len(msg) == 0, bytes.Equal(msg, AckAck), bytes.Equal(msg, AckOK):
        o.processAckMsg(sseq, dseq, dc, reply, true)          // ACK (final)
case bytes.HasPrefix(msg, AckNext):                            // +NXT: ack + pull next
        o.processAckMsg(sseq, dseq, dc, _EMPTY_, true)
        o.processNextMsgRequest(reply, msg[len(AckNext):], rci)
case bytes.HasPrefix(msg, AckNak):                             // -NAK: retry now/after delay
        o.processNak(sseq, dseq, dc, msg)
case bytes.Equal(msg, AckProgress):                            // +WPI: still working
        o.progressUpdate(sseq)
case bytes.HasPrefix(msg, AckTerm):                            // +TERM: never redeliver
        o.processTerm(sseq, dseq, dc, reason, reply, false)
}
```

Ack payload tokens (`consumer.go:403-417`): `+ACK` (or empty, or deprecated `+OK`), `-NAK` (optionally with a delay: plain duration or `{"delay":...}` JSON, `consumer.go:3401-3435`), `+WPI` (working/in-progress), `+NXT` (ack + next batch), `+TERM` (terminate, with optional reason string).

Ack **policies** (`consumer.go:355-366`): `AckNone` (no tracking), `AckAll` (acking seq N implicitly acks everything below — used with in-order push consumers), `AckExplicit` (per-message), `AckFlowControl` (AckAll gated on flow-control responses).

On a final ACK, `processAckMsgLocked` (`consumer.go:3868`) under `AckExplicit` deletes `pending[sseq]`, deletes `rdc[sseq]`, removes from `rdq`, and advances the ack floor via `moveAckFloor` (`consumer.go:4038-4051`) — which only advances **contiguously** (it skips to the next still-pending seq with `nextPending`), i.e. the floor is "highest seq such that everything below is acked". Duplicate/out-of-range acks are ignored (`dseq <= o.adflr` checks in `processNak:3375` and equivalent checks in `processAckMsgLocked`) — **ack processing is idempotent**.

### Q4 — Redelivery on ack timeout: where is the timer logic, and is redelivery count-limited?

One timer per consumer (`ptmr`) drives everything: `checkPending` (`consumer.go:6301-6416`). It scans **all** pending entries:

```go
// consumer.go:6349-6375 (checkPending) — abbreviated
elapsed, deadline := now-p.Timestamp, ttl   // ttl = cfg.AckWait
if len(o.cfg.BackOff) > 0 {
    dc := int(o.rdc[seq])                   // delivery count for THIS message
    ...
    deadline = int64(o.cfg.BackOff[dc])     // per-attempt deadline (Q8)
}
if elapsed >= deadline {
    if !o.onRedeliverQueue(seq) && !o.hasMaxDeliveries(seq) {
        expired = append(expired, seq)
    }
}
...
o.addToRedeliverQueue(expired...)
o.signalNewMessages()   // wake delivery loop; redelivered on next waiting pull/push
```

When `expired` is non-empty, timestamps are refreshed with an incrementing offset to preserve order (`consumer.go:6388-6393`), and `ackWait(next)` adds a 1 ms scheduling margin (`consumer.go:3489-3496`). Redelivered messages are served to **any** currently (or subsequently) waiting pull request — not necessarily the original recipient.

**Count limiting**: yes — `MaxDeliver` (default `-1` = unlimited, set at `consumer.go:619-625`). `hasMaxDeliveries` (`consumer.go:2453-2480`) and the second check in `getNextMsg` (`consumer.go:5132-5142`) stop redelivery when `rdc[seq]+1 >= maxdc`.

A NAK short-circuits the wait: plain `-NAK` queues immediate redelivery; `-NAK 5s` (or `-NAK {"delay":...}`) rewinds the pending timestamp so the message becomes eligible after the requested delay:

```go
// consumer.go:3421-3423
p.Timestamp = time.Now().Add(-o.cfg.AckWait).Add(d).UnixNano()
```

### Q5 — Visibility timeout semantics: during AckWait, can another consumer get the same message?

**No — for the AckWait window the message is exclusively "owned" by the pending entry.** Enforcement is structural, not lock-based: while `pending[sseq]` exists with a fresh timestamp, the message is (a) not reachable via the new-message path (`getNextMsg` only loads `o.sseq` onward, and `sseq` already moved past it, `consumer.go:5218-5226`), and (b) not on the `rdq`. Only `checkPending` expiry, an explicit NAK, or a TERM can requeue it. There is no per-message lock; the whole consumer state is guarded by one mutex (`consumer.mu`, `consumer.go:444`) — a single-writer design that only works because all state lives in one process (the consumer leader).

Two pull clients sharing a consumer therefore cannot both receive the same message inside the window; after expiry, **either** of them (or a third) may get the redelivery. The original holder may still be processing it → duplicate (Q10). Additionally `MaxAckPending` (default 1000, `consumer.go:611`, `704-713`) stalls all delivery when too many messages are unacked: `getNextMsg` returns `errMaxAckPending` (`consumer.go:5171-5175`) — a backpressure/visibility-fence mechanism.

### Q6 — In-progress (working) acks: how is the visibility window extended?

The client sends `+WPI` (`AckProgress`, `consumer.go:412`). Note: the "%!WORKING(pct)" syntax from the task description does **not** exist anywhere in the server source (verified: no `WORKING` match in the repo) — it is client-library/protocol-guide cosmetics; the server token is exactly `+WPI` with no argument (`bytes.Equal(msg, AckProgress)`, `consumer.go:2920`).

```go
// consumer.go:2939-2949 (progressUpdate)
// Used to process a working update to delay redelivery.
func (o *consumer) progressUpdate(seq uint64) {
    ...
    if p, ok := o.pending[seq]; ok {
        p.Timestamp = time.Now().UnixNano()          // reset the AckWait clock
        o.updateDelivered(p.Sequence, seq, 1, p.Timestamp)  // persist/replicate
    }
}
```

That is the entire mechanism: **reset the pending timestamp to now** (and persist it via `updateDelivered`, so clustered followers and a restarted server agree). The next `checkPending` pass computes `elapsed = now - p.Timestamp` from the refreshed timestamp — effectively a full AckWait extension, repeatable indefinitely. Delivery count is NOT incremented by `+WPI`.

### Q7 — Max delivery attempts: what happens when exceeded? DLQ or only advisories?

When `rdc[seq]+1 >= MaxDeliver`, `hasMaxDeliveries` (`consumer.go:2453-2480`): (1) sends an advisory **once**, (2) removes the message from `pending`, (3) advances the ack floor, (4) records the final `rdc` and stops. The advisory is `JSConsumerDeliveryExceededAdvisory` published on subject `$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.<stream>.<consumer>` (`notifyDeliveryExceeded`, `consumer.go:5032-5047`; subject constant at `jetstream_api.go:286`, wired at `consumer.go:1294`).

**There is no built-in DLQ.** No message is moved anywhere: it stays in the stream (under `LimitsPolicy` retention), and delivery simply stops. DLQ behavior is a userland pattern: subscribe to the advisories (or to the NAK advisory `$JS.EVENT.ADVISORY.CONSUMER.MSG_NAKED` / TERM advisory `$JS.EVENT.ADVISORY.CONSUMER.MSG_TERMINATED`, `jetstream_api.go:289-292`) and republish to a DLQ stream yourself. `+TERM` similarly acks-and-suppresses-redelivery and emits the terminated advisory with a reason string (`processTerm`, `consumer.go:3457-3485`).

Behavioral proof: `TestJetStreamConsumerMaxDeliveries` (`jetstream_consumer_test.go:3582`) asserts exactly `maxDeliver` deliveries arrive, then **silence** even after waiting 2×AckWait more.

### Q8 — Backoff: how is the retry schedule computed?

`ConsumerConfig.BackOff []time.Duration` (`consumer.go:101`). Config interplay (`setConsumerConfigDefaults`): `BackOff[0]` **becomes** the AckWait (`config.AckWait = config.BackOff[0]`, `consumer.go:684-690`, pedantic mode requires them equal), and validation requires `len(BackOff) <= MaxDeliver` unless MaxDeliver is unlimited (`consumer.go:812-815`).

Schedule computation in `checkPending` (`consumer.go:6350-6368`): the deadline for attempt *N* is `BackOff[rdc[seq]]` where `rdc[seq]` is the number of redeliveries already made; indices past the end clamp to the last element:

```go
// consumer.go:6357-6363 — abbreviated
nbi := dc + 1
if dc+1 >= len(o.cfg.BackOff) {
    dc = len(o.cfg.BackOff) - 1
    nbi = dc
}
deadline = int64(o.cfg.BackOff[dc])
if nextBackoff := int64(o.cfg.BackOff[nbi]); nextBackoff < next { next = nextBackoff }
```

The consumer-wide timer is set to the **minimum** next deadline across pending messages (`consumer.go:6319-6324` initializes to the largest backoff, then shrinks). `trackPending` (`consumer.go:6171-6186`) also arms the timer at the per-message backoff when a delivery is made. Tests: `TestJetStreamConsumerBackOff` (`jetstream_consumer_test.go:996`), `TestJetStreamClusterRedeliverBackoffs` (`jetstream_cluster_2_test.go:4635`).

### Q9 — Consumer recovery: ephemeral vs durable; how does a durable resume its position?

- Durable ⇔ `config.Durable != ""` (`isDurableConsumer`, `consumer.go:6677-6683`). Durables have a persistent `ConsumerStore` on disk; reconnecting/re-creating the same durable name **resumes** the stored state (create-with-same-config is idempotent, `consumer.go:1120-1136`).
- Ephemerals (no durable name) are cleaned up after inactivity: default `InactiveThreshold` for ephemerals is `JsDeleteWaitTimeDefault = 5s` **plus 100–1000 ms jitter** (`updateInactiveThreshold`, `consumer.go:1525-1541`, constant at `605-607`); activity during AckWait keeps them alive (`TestJetStreamConsumerNotInactiveDuringAckWait`, `jetstream_consumer_test.go:10911`).
- Position resume: on restart (or leader change) the consumer store state is loaded (`consumer.go:3552-3558`) and `applyState` (3564–3588) restores: next stream seq `sseq = Delivered.Stream+1`, next consumer seq `dseq = Delivered.Consumer+1`, ack floors, **the full pending map (with per-message delivery timestamps)** and the redelivery counts `rdc`. `checkRedelivered` (3521–3544) then prunes `rdc` entries below the stream's first sequence (purged/deleted messages). The pending timer is re-armed at a randomized 0.5–1.5 s (3577–3587), after which ordinary `checkPending` logic redelivers everything whose persisted timestamp has aged past AckWait. Nothing about "which client" had the message is persisted — redelivery after restart goes to whoever asks next.

### Q10 — At-least-once duplicates; flow control; idle heartbeats

**Duplicates are possible and consumers must be idempotent — this is inherent to the design, not a bug.** Evidence from source and tests:
- Redelivery is triggered purely by elapsed-time-vs-timestamp (`checkPending`) with no knowledge of consumer progress; if the holder is slow (processing longer than AckWait) or its ACK is in flight/lost, the message is requeued and delivered to another/any puller (`consumer.go:6369-6395`, redelivery to next waiting request at `5667`).
- `TestJetStreamConsumerMaxDeliveries` (`jetstream_consumer_test.go:3582`) *expects* the same message to arrive `maxDeliver` (5) times on one subscription — duplicate delivery is the tested norm.
- `TestJetStreamRedeliverAndLateAck` (`jetstream_test.go:5643`) pins the race: acking after AckWait elapsed is still honored *if* redelivery hasn't been dispatched yet ("Message should not be sent back"); the mirror case (redelivery dispatched, then late ack) leaves a duplicate in the other receiver. The delivery count `dc` embedded in every ack reply (`consumer.go:5839-5844`) and the `Nats-Pending-*` headers are the client-side signals for detecting redeliveries.
- Publish-side dedup is a *different* mechanism: `Nats-Msg-Id` header + `Duplicates` window (default 2 min, `stream.go:1941-1942`, `2044-2070`, ddmap handling at `7515-7530`) — it protects the stream from duplicate *publishes*, not consumers from duplicate *deliveries*.

**Flow control** (push/FC consumers): `needFlowControl` (`consumer.go:6052-6070`) sends an FC message when outstanding bytes exceed 50 % of the window (`o.pbytes > o.maxpb/2`); default pending bytes cap `JsFlowControlMaxPending = 32 MB` (`consumer.go:608-609`). `AckFlowControl` policy behaves like AckAll but floors advance on FC responses (`consumer.go:3939`, gating in `loopAndGatherMsgs:5563-5568`).

**Idle heartbeats for pull consumers**: each pull request may carry `heartbeat` (must satisfy `hb*2 <= expires`, `consumer.go:4157-4162`); `processWaiting` (`consumer.go:5302-5311`) sends an empty heartbeat message to the request's reply subject whenever `now > wr.hbt`. Pull requests also get terminal status messages: `404 No Messages` (noWait + nothing pending), `408 Request Timeout` with `Nats-Pending-Messages`/`Nats-Pending-Bytes` headers (`consumer.go:53-56`, `5258-5279`), `409 Batch Completed` (batch filled before byte limit).

---

## 3. The complete JetStream pull-consumer delivery/ack state machine (from source)

Per-message state (stream-seq keyed; in-memory `pending` map + persisted `ConsumerState`):

```
                        publish → StoreMsg (stream; disk/RAFT)
                                   │
                ┌──────────────────▼─────────────────────┐
                │  STORED (undelivered; sseq cursor)     │
                └──────────────────┬─────────────────────┘
      pull request waiting          │ getNextMsg (LoadNextMsg)
                ┌──────────────────▼─────────────────────┐
      ┌────────►│  PENDING/DELIVERED                     │  deliverMsg → trackPending
      │         │  pending[sseq]={dseq, ts}; rdc[sseq]=n │  (AckExplicit/AckAll)
      │         └──┬──────────┬──────────┬──────────┬────┘
      │            │ +ACK     │ -NAK     │ +WPI     │ AckWait/BackOff[n] elapsed
      │            ▼          ▼          ▼          │ (checkPending)
      │         ┌────────┐ ┌──┴──────┐ ┌─┴───────┐  │
      │         │ ACKED  │ │REQUEUE  │ │ ts=now  │  │ ts aged: hasMaxDeliveries?
      │         │ (final)│ │(now or  │ │(extend  │  │  no → rdq (redeliver,
      │         └───┬────┘ │ +delay) │ │ window, │  │       rdc++ ⇒ any waiter,
      │             │      │ rdc++   │ │ rdc same│  │       PENDING again)
      │             │      └───┬─────┘ └─────────┘  │
      │             │          └── re-enter PENDING ─┘
      │             │
      │      +TERM / hasMaxDeliveries / stream limits delete
      │             ▼
      │      ┌───────────────────────────┐
      │      │ TERMINATED / MAX-DELIVERED│  floor advanced, advisory emitted:
      │      │ (no further delivery)     │  $JS.EVENT.ADVISORY.CONSUMER.
      │      └───────────────────────────┘  {MAX_DELIVERIES|MSG_NAKED|MSG_TERMINATED}
      │
      └── moveAckFloor: contiguous-only advance; gaps keep lower seqs "pending"

Cross-cutting:
- ack floor: adflr/asflr = highest contiguous acked (moveAckFloor, consumer.go:4038)
- backpressure: MaxAckPending reached ⇒ getNextMsg returns errMaxAckPending (stall)
- persistence: every delivery/ack transition → o.store.UpdateDelivered/UpdateAcks
  (restart ⇒ ConsumerState reload ⇒ PENDING resumes with stored timestamps)
- pull statuses to requester: 404 No Messages / 408 Request Timeout (+Nats-Pending-*)
  / 409 Batch Completed; idle heartbeats per-request while waiting
```

---

## 4. PostgreSQL-equivalence table

| JetStream mechanism | PostgreSQL equivalent for Printelyx | Sufficient? | Evidence / reasoning |
|---|---|---|---|
| **Durable stream storage** (`StoreMsg` + msg-block files / RAFT; `ConsumerState` on disk) | Job rows in PostgreSQL tables (already exist); WAL + Supabase automated backups/replication | **Yes — arguably stronger** | JetStream single-replica file storage fsyncs lazily (default `syncInterval = 2 min`, fsync only in `SyncAlways` mode — `filestore.go:345, 9131-9140`); PostgreSQL commits are WAL-fsynced by default (`synchronous_commit=on`). A Postgres row that is committed is at least as durable as a JetStream R1 ack. Consumer-state persistence (Q1) maps to columns on the job row itself (`status`, `attempts`, `lease_expires_at`, `next_attempt_at`), i.e. message and delivery state share one atomic transaction — something JetStream cannot offer (two systems). |
| **Pull consumer** (request→wait-queue→deliver, `processNextMsgRequest`) | `GET /agents/jobs/pending` polling (exists, dispatcher-gated) + Socket.IO wake-up to cut latency | **Yes** | JetStream pull is *also* client-initiated: the server literally delivers nothing until `!o.waiting.isEmpty()` (`consumer.go:5615-5617`); "long-poll" = pull request with `expires`. A REST long-poll or poll+wake-up is the same pattern over HTTP. JetStream's `MaxWaiting`/`MaxRequestExpires` limits map to endpoint concurrency limits. Idle heartbeats (Q10) map to 202/empty responses on long-poll; not needed for plain polling. |
| **Explicit ack** (`+ACK` → `processAckMsg`, idempotent, floors) | `/received` receipt + status reports (exist) | **Yes, with one hardening** | JetStream ack = message to ack subject with embedded (sseq,dseq,dc); out-of-range/duplicate acks ignored (`consumer.go:3375`, `3894-3911`). Equivalent: `UPDATE jobs SET status='received' WHERE id=? AND status IN (...)` — same idempotency. Hardening: also gate on **lease token** (see visibility row) so a stale holder can't ack over a new claimant's work — JetStream accepts late acks unconditionally (TestJetStreamRedeliverAndLateAck), Printelyx can do better. |
| **AckWait redelivery** (`checkPending` timer, `elapsed >= AckWait`) | Lease expiry → row eligible again: `WHERE lease_expires_at < now()` evaluated at claim time (lease endpoints exist for mobile; **PC gap G-3/G-6**) | **Yes — if G-3/G-6 closed** | JetStream has *no external trigger* either: a timer re-marks eligibility, redelivery still requires a waiting puller. Postgres equivalent is **lazy evaluation**: a row whose `lease_expires_at < now()` is claimable — no timer process needed (important on Vercel serverless where in-memory timers don't survive). Same at-least-once consequence (see last row). |
| **Visibility timeout** (pending map + single-mutex ownership, Q5) | `UPDATE jobs SET claimed_by=?, lease_expires_at=now()+interval WHERE id = (SELECT id FROM jobs WHERE status='pending' OR lease_expires_at < now() ORDER BY ... FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *` — one atomic statement | **Yes — stronger isolation for the claim instant** | JetStream enforces exclusivity via one in-process mutex over the pending map; correctness holds only on the consumer-leader process. Postgres `FOR UPDATE SKIP LOCKED` gives the same mutual exclusion *transactionally across any number of stateless API instances* — this is the SQS-style pattern and it is exactly the semantic of Q5: before expiry nobody else can claim; after expiry anyone can. Row-level locks are released at commit; the lease columns ARE the durable "pending" record (vs JetStream's RAM map + periodic store flush). |
| **In-progress ack** (`+WPI` → `progressUpdate`: `p.Timestamp = now`, Q6) | Lease-renew endpoint: `UPDATE jobs SET lease_expires_at = now()+interval WHERE id=? AND claimed_by=? AND lease_expires_at > now()` (exists for mobile) | **Yes — identical** | `progressUpdate` is literally "reset the expiry timestamp, don't bump the delivery count" (`consumer.go:2940-2949`). Lease-renew with conditional `lease_expires_at > now()` even improves on it: JetStream `+WPI` can resurrect a message that checkPending *just* expired (it re-checks `pending[seq]` which is only deleted by ack/term/maxdeliver — after expiry-to-rdq the entry still exists until redelivered, so a `+WPI` racing redelivery is accepted); the conditional renew refuses renewal of an already-taken-over lease. Decide policy explicitly; recommend conditional (refuse) for Printelyx to avoid two live workers. |
| **MaxDeliver** (`hasMaxDeliveries` → stop + advisory, no DLQ, Q7) | `attempts` counter column + threshold on claim: `... AND attempts < max_attempts`, then `status='dead'` / dead-letter table + audit event | **Yes — better than JetStream** | JetStream's "DLQ" is an advisory event you must subscribe to and act on (`$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES`, `jetstream_api.go:286`); the message just stops moving. A Postgres `dead`/`failed` state (or dead-letter rows) is a real, queryable DLQ with the full job payload and attempt history in one place. Counting: JetStream counts *deliveries* (rdc); map to `attempts` incremented at claim. |
| **Backoff schedule** (`deadline = BackOff[rdc[seq]]`, clamped, Q8) | `next_attempt_at = now() + backoff(min(attempts, len-1))` computed at claim/failure time; claim requires `next_attempt_at <= now()` | **Yes** | Same array-with-clamp semantics; computed in the claim query or in the failure handler. Since eligibility is evaluated lazily at claim time, the "minimum next deadline" timer optimization (`checkPending`'s `next` bookkeeping) is unnecessary — Postgres queries skip ineligible rows by predicate. NAK-with-delay maps to failure-report endpoint optionally setting a custom `next_attempt_at`. |
| **Durable consumer position** (`ConsumerState{Delivered, AckFloor, Pending}`, Q9) | Job rows ARE the position (no cursor needed for jobs); for sync cursors a per-device `last_delivered_revision`/cursor table | **Yes** | JetStream's consumer-state exists because *messages live in the stream and delivery state lives elsewhere*; in Postgres the row carries its own state machine, collapsing stream+consumer state into one atomically-consistent record. Per-device cursor table covers the "resume where I left off" sync use-case (durable-consumer resume). Ephemeral-consumer auto-delete (5 s inactive threshold, `consumer.go:1525-1541`) has no Printelyx analogue needed — agents are stateless pollers. |
| **At-least-once (duplicates possible, Q10)** | Idempotent receipt (`/received`, exists) + claim idempotency keys + SHA-256 presigned-download verification (exists) | **Yes — required either way** | Duplicates are unavoidable in *any* redelivery-based system (source evidence Q10): slow worker + expired lease = second claimant. Printelyx's existing idempotent receipt + content hash is precisely the right defense; must extend to PC agent local queue dedup by job id, and work execution must be idempotent (print job id as idempotency key at the device). Choosing Postgres does not change this requirement; choosing NATS would not remove it. |

## 5. Transactional outbox vs JetStream streams (brief)

- **Transactional outbox in PostgreSQL**: job row (or outbox row) written in the *same transaction* as the business state change → zero dual-write risk; a poller/wake-up (or Supabase Realtime/LISTEN-NOTIFY via pgbouncer, or the existing Socket.IO layer) fans out. Cost: one extra table + relay step; on Vercel this runs as part of existing API routes — no new infrastructure. At Printelyx device-sync scale (jobs/minute, not msgs/second) the relay is trivial.
- **JetStream streams as the event backbone**: publishing to JetStream from a serverless function is a *cross-system* write — DB commit + NATS publish cannot be atomic, so a NATS architecture would itself need the transactional outbox pattern (write to outbox, relay to NATS) to avoid lost/dual events. I.e. **adopting NATS does not remove the outbox; it adds a second durable store that must be kept consistent with the first.**
- Operations: NATS JetStream with real durability = 3-node cluster (RAFT, R≥3 for the safety that beats Postgres), i.e. 3+ VMs to run, patch, monitor, back up — none of which runs on Vercel. PostgreSQL/Supabase is already operated.
- Conclusion: for durable *job delivery*, the outbox-on-existing-Postgres is strictly simpler and equally correct; JetStream only pays off if Printelyx later needs high-fanout event distribution (thousands of subscribers per event), subject hierarchies, or cross-region mesh features.

## 6. VERDICT: can PostgreSQL-backed delivery provide the required semantics?

**Yes. Every JetStream semantic relevant to Printelyx device sync has a direct, sufficient PostgreSQL equivalent. Recommendation: DO NOT adopt NATS.** Per-semantic verdicts:

1. **Durable storage** — sufficient (stronger per-commit durability than R1 JetStream; both need replication for machine loss, and Supabase already provides it).
2. **Pull delivery** — sufficient; JetStream pull is also poll-shaped; Socket.IO wake-up substitutes for long-held pull requests.
3. **Explicit ack** — sufficient; add lease-token conditioning for stale-ack rejection (improvement over JetStream, which accepts late acks).
4. **AckWait redelivery** — sufficient *provided lease/claim endpoints are extended to PC agents (gap G-3/G-6)*. Without a lease column and claim path for PC, PC delivery currently has no visibility timeout at all — that is the one place PostgreSQL semantics are *absent today*, not impossible.
5. **Visibility timeout** — sufficient and race-safe via single-statement conditional claim with `FOR UPDATE SKIP LOCKED`. Caveats:
   - **Lease expiry race** (agent A's lease expires, B claims, A finishes): inherent to both designs (JetStream identical); mitigate with lease token in status reports + idempotent side effects.
   - **Clock skew**: use the *database* clock only (`now()` in SQL predicates — never agent or API-instance clocks). JetStream likewise trusts a single server clock for `pending.Timestamp`; Postgres centralizes this correctly.
   - **Serverless instance isolation**: lazy eligibility (`WHERE lease_expires_at < now()`) replaces JetStream's in-process `ptmr` timer — this is *more* robust on Vercel, where timers/tick loops don't survive instance recycling. If push-style scheduling of retries is ever needed (e.g. dispatch on expiry without a poll), use pg_cron or an external scheduler flipping expired leases — still no NATS.
6. **In-progress extension** — sufficient (lease-renew == `progressUpdate`); recommend refusing renewal after takeover (conditional update), which is *stricter* than JetStream.
7. **MaxDeliver / DLQ** — sufficient and better: real `dead` state + queryable dead-letter rows vs JetStream advisory-only.
8. **Backoff** — sufficient (`next_attempt_at` + clamped schedule).
9. **Durable consumer position** — sufficient; jobs carry their own state; add per-device sync cursor table where resume semantics are needed.
10. **At-least-once + idempotency** — required under both; Printelyx already has the right primitives (`/received`, SHA-256); extend dedup to PC local queue.

**Explicit statement: do NOT adopt NATS**, with conditions:
- **C-1**: close gap G-3/G-6 — PC agents must use the same lease claim/renew/release/pullback protocol as mobile (`claim-service.ts` pattern), with `claimed_by`, `lease_expires_at`, `attempts`, `next_attempt_at` columns on job rows.
- **C-2**: claims must be single atomic conditional statements (no read-then-write across requests) with `FOR UPDATE SKIP LOCKED` for batch claims.
- **C-3**: all expiry/eligibility predicates evaluated against DB `now()` exclusively.
- **C-4**: status reports (`/received`, completion, failure) must carry the claim/lease token and be applied conditionally (idempotent, stale-rejecting).
- **C-5**: define `max_attempts` + dead-letter state and a backoff schedule constant table mirroring the clamped-array semantics.
- **C-6**: keep agent-side idempotency (job-id dedup in the persistent local queue; print-idempotent execution).
- Revisit NATS only if Printelyx adds a genuinely different workload (massive fan-out eventing, pub/sub subject spaces, cross-region messaging) — not for durable job delivery.

## 7. What should NOT be copied

- **The in-process timer + in-memory pending map architecture** (`ptmr`, `pending`, `rdq`): correct only under a single-process mutex; directly contradicted by serverless (Vercel) deployment. The *predicate* (elapsed ≥ deadline ⇒ eligible) is the copyable idea; the *timer* is not.
- **Ack floor / contiguous-floor optimization** (`moveAckFloor`, `AckAll`): exists because JetStream stores ack state as ranges over a sequence; Postgres has per-row state and needs none of it.
- **Flow control / `AckFlowControl` / pending-bytes windows**: solves push-consumer TCP-style backpressure; irrelevant for REST pull at device scale.
- **Push consumers, deliver subjects, queue groups, republish, headers-only, priority/pinned groups, wildcards/filters, mirrors/sources**: transport-level features with no Printelyx requirement.
- **Ephemeral consumers** (5 s inactivity GC): an artifact of NATS connection semantics.
- **NAK advisory spam** and advisory-as-DLQ pattern: superseded by a real dead-letter state.
- **JetStream's timestamp downsampling / random jitter on restart** (`store.go:523-526`, `applyState` 500–1500 ms jitter): micro-optimizations of a single-node timer, unnecessary when eligibility is a SQL predicate.

## 8. Dependencies & complexity

- **If NATS were adopted**: nats-server (Go) ×3 (RAFT quorum for the durability that would justify it), per-agent client libs, network exposure/TLS/certs, monitoring, backup of JetStream store dirs, version upgrades — none deployable on Vercel; a new production subsystem with its own failure modes. Code-size reality check: `consumer.go` 7.5k + `stream.go` 9.9k + `filestore.go` 15.4k + `jetstream_cluster.go` ≈ 40k+ lines of machinery whose *semantic core* (deadline + count + ownership predicate) is ~4 columns and 2 SQL statements in PostgreSQL.
- **PostgreSQL path**: zero new infrastructure; the needed pieces (lease endpoints for PC, conditional claims, attempts/backoff columns, dead-letter state) are incremental API + schema work inside the existing Next.js/Supabase stack; Socket.IO already present for wake-ups.

## 9. Security implications

- NATS adoption would open a new ingress surface for PC/mobile agents (NATS protocol port, auth via nkeys/JWT, per-account limits, TLS everywhere) — a second auth domain to audit, in addition to the existing REST auth. Advisory subjects (`$JS.EVENT.ADVISORY.**`) can leak job metadata unless ACLs restrict them.
- The PostgreSQL/REST path reuses the existing agent authentication, dispatcher gating, and audit surface; presigned downloads + SHA-256 already bound content integrity.
- Lease tokens (C-3/C-4) *add* a security property JetStream lacks: proof-of-ownership on state transitions (a stale or malicious reporter cannot ack/complete work claimed by another agent). All lease predicates must run with DB-clock time to prevent agent clock manipulation from extending or stealing leases.

## 10. License notes (Apache-2.0; independent reimplementation of semantics)

- `LICENSE` at HEAD `eb880ab` is Apache License 2.0 (verified by reading the file header).
- This research **copies no code**: only behavioral semantics (deadline-based redelivery, explicit ack states, count limits, clamped backoff, atomic claim conditions) were extracted. Semantics/mechanisms are not copyrightable subject matter under Apache-2.0; no attribution obligations are triggered by implementing equivalent behavior in the Printelyx codebase.
- If any future work *quotes* nats-server source (e.g., in tests or comments), Apache-2.0 NOTICE/attribution requirements apply — avoid verbatim copying; cite file:line conceptually as done in this report.
