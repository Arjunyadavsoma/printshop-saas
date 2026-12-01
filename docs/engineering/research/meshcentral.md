# MeshCentral — Device Agent Architecture Research (Task 1-a)
- Repository: https://github.com/Ylianst/MeshCentral
- License: Apache-2.0 (verified: `LICENSE` file at HEAD 0befd04)
- Inspected: depth-1 clone at `/home/z/research/repos/reference/MeshCentral`, HEAD `0befd040264f236be88268323f70b3892cfa6510` (2026-11-30)
- Note on layout: this repo has **no `meshcentral/` subfolder** — server modules (`meshagent.js`, `webserver.js`, `db.js`, …) live at the repo root; agent-side JS sources live in `agents/`. The *main agent connection loop* is inside the closed-source MeshAgent binary (built from the separate `Ylianst/MeshAgent` repo); this repo contains the server side of that protocol plus the readable agent "core" and recovery core, which is what was analyzed. This limitation is flagged per-question below.

## 1. Source files inspected

| File path | What it contains | Relevance |
|---|---|---|
| `meshagent.js` (2,331 ln) | Server-side per-connection agent handler: `CreateMeshAgent()` — auth handshake, node auto-registration, duplicate handling, core/binary update push, error paths | **Core** for Q1–Q5, Q8, Q9 |
| `webserver.js` (11,427 ln) | Express/WS accept for `agent.ashx` (L8138, L8169), IP/agentkey gating (`checkAgentIpAddress` L977), `.msh` settings generation (L6897–6908), invite cookies (L2555–2607), `setAgentIssue` (L592), enrollment rate limiter (L37–200), disconnect-flush timer (L8462) | Core for Q1, Q4, Q6, Q9 |
| `meshcentral.js` (4,684 ln) | Server orchestration: cert loading, `SetConnectivityState`/`ClearConnectivityState` (L2851/L2951), `GetConnectivityState` (L2636), `agentidletimeout` default (L1774), agent binaries table (L3774–3819), maintenance timer (L2203) | Core for Q2, Q6, Q7, Q8 |
| `agents/meshcore.js` (7,801 ln) | Readable agent "core" running inside the binary: self-update download + hash/TLS verification (L7300–7460), server-connection state handler (L7468), diagnostic-agent certificate generation & persistence (L752–790) | Core for Q3, Q5, Q8 |
| `agents/recoverycore.js` (1,481 ln) | Recovery core: `agentUpdate_Start` — pinned TLS, SHA384Stream hash check, 4×20s retry (L600–729) | Core for Q5, Q8, Q9 |
| `certoperations.js` (1,434 ln) | `GetMeshServerCertificate` (L898): loads/generates root, webserver, agentserver, codesign certs from datapath | Core for Q2, Q3, Q8 |
| `db.js` (4,537 ln) | Storage layer (NeDB/MongoDB/MariaDB/SQLite); node/power/lastconnect records; `maintenance()` event expiry (L132) | Support for Q3, Q6 |
| `meshuser.js` (9,045 ln) | User/console session handler: node list decoration with live `conn`/`pwr` (L812–831), device removal → agent disconnect (L3085–3095) | Core for Q7, Q4 |
| `swarmserver.js` (435 ln) | Legacy binary protocol incl. `RECONNECT: 20` ("disconnect & reconnection after n seconds", L51) | Support for Q5 |
| `agents/meshinstall-linux.js` | Installer: reads embedded `.msh` (`MeshID`, `ServerID`, `MeshServer`) and passes as args (L95–99) | Core for Q1, Q3 |
| `agents/hashagents.js`, `agents/agent-defaults.json` | SHA384 manifest of every agent binary/release asset | Core for Q8 |
| `authenticode.js`, `meshcentral.js` L3776–3786 | Optional Authenticode signing of served Windows agents with server codesign cert | Support for Q8 |

## 2. Answers to the 10 questions

### Q1 — Initial enrollment
Enrollment is **installer-embedded group token + first-connect auto-registration** (no server-side pre-registration):
1. Admin generates an install link; the mesh id is wrapped in a time-limitable encrypted cookie (`invitationLinkEncryptionKey`, `webserver.js:2555–2607`).
2. Server builds a `.msh` settings blob baked into the downloaded installer — `webserver.js:6897`:
   ```js
   var meshsettings = '\r\nMeshName=' + mesh.name + '\r\nMeshType=' + mesh.mtype
     + '\r\nMeshID=0x' + meshidhex + '\r\nServerID=' + serveridhex + '\r\n';
   ... meshsettings += 'MeshServer=wss://' + serverName + ':' + httpsPort + '/' + xdomain + 'agent.ashx\r\n';
   ```
   (`ServerID` = hash of the server's *agent* certificate, `webserver.js:6888`.) Installer writes it next to the binary (`meshinstall-linux.js:95–99`).
3. On first connect, the server derives the nodeid from the agent's self-signed cert and, if the node record doesn't exist, **creates it in whatever mesh the `.msh` names** — `meshagent.js:890–940` (`completeAgentConnection2`):
   ```js
   var device = { type: 'node', mtype: mesh.mtype, _id: obj.dbNodeKey, icon: obj.agentInfo.platformType,
       meshid: obj.dbMeshKey, name: agentName, rname: obj.agentInfo.computerName, domain: domain.id,
       agent: { ver: obj.agentInfo.agentVersion, id: obj.agentInfo.agentId, caps: obj.agentInfo.capabilities },
       host: null, firstconnect: obj.connectTime };
   db.Set(device);  // then DispatchEvent {etype:'node', action:'addnode', ...}
   ```
The server issues **no identity**: the agent mints its own certificate (`agents/meshcore.js:762`: `require('MeshAgent').GenerateAgentCertificate('CN=…')`) and the server only *recognizes* it. Enrollment is gated by `isAgentConnectionAllowedByEnrollmentPolicy` (`meshagent.js:20–35`, `agentallowedipnewagents`), per-IP enrollment rate limiting (`webserver.js:199` + `CreateAgentRegistrationLimiter` L37–77, `agentenrollmentratelimitbyip` with `autoblock` persisting to `agentblockedip`), optional `domain.agentkey` query key (`webserver.js:8141`), and `domain.limits.maxdevices` (`meshagent.js:800–809`).

### Q2 — Recognition on later connections
Persistent TLS WebSocket to `/agent.ashx`; a binary mutual-auth handshake over it (server handler `meshagent.js:461–605`):
- Agent **cmd 1**: SHA384 hash of the *server's web TLS cert* + agent nonce. Server compares against its own cert hashes (`meshagent.js:486–487`) — this pins the server.
- Server **cmd 1**: serverhash + 48-byte random nonce; **cmd 2**: server's agent certificate + signature over `ServerHash + AgentNonce + ServerNonce` (`meshagent.js:509–527`, signed with `agentserver-cert-private.key`).
- Agent **cmd 2**: agent certificate + signature over `agentSeenCerthash + serverNonce + agentNonce`. NodeID is the SHA-384 **public-key fingerprint** of that cert — `meshagent.js:548`:
  ```js
  obj.unauth.nodeid = Buffer.from(forge.pki.getPublicKeyFingerprint(
      forge.pki.certificateFromAsn1(forge.asn1.fromDer(msg.substring(4, 4 + certlen))).publicKey,
      { md: forge.md.sha384.create() }).data, 'binary').toString('base64').replace(/\+/g,'@').replace(/\//g,'$');
  ```
  Signature verified in `processAgentSignature` (`meshagent.js:1212–1266`, PKCS7 `RSA-SHA384` or raw `crypto.createVerify('SHA384')`), then `obj.dbNodeKey = 'node/' + domain.id + '/' + obj.nodeid` (L1256).
- Agent **cmd 3**: meshid + agent id/version/caps/computerName; if the node already exists in DB, **the server-side meshid wins** over the agent's claim (`meshagent.js:818–822`). Server **cmd 4**: authenticated.
Anti-replay: each command may be sent only once per connection via a `receivedCommands` bitmask ("Agent can't send the same command twice on the same connection ever. Block DOS attack path", L475/543/565/594). No cookies/tokens on the agent channel — identity *is* the certificate.

### Q3 — Identity persistence
- **Agent side**: the `.msh` file (MeshID, ServerID, MeshServer URL) plus the self-generated certificate with private key. On Windows the node certificate lives in the **Windows certificate store** (`meshcore.js:758–760` comment); agent processes keep state in a `SimpleDataStore` DB — the diagnostic-agent code shows the exact pattern (`meshcore.js:762–781`): `GenerateAgentCertificate(...)`, `nodeid = loadCertificate(cert.root).getKeyHash().toString('base64')`, `ddb.Put('MeshID',…)`, `ddb.Put('ServerID',…)`, `ddb.Put('MeshServer',…)`, `ddb.Put('SelfNodeCert', cert.root.pfx)`.
- **Server side**: node record in DB (`type:'node'`, `_id: node/<domain>/<nodeid>`, `firstconnect`, agent ver/id/caps, `rname`, `ip` — created at `meshagent.js:928`, diffed on every reconnect at L850–883); `lc<nodeid>` "lastconnect" records with cause (L2890, L2967); power events via `db.storePowerEvent`. The server **never stores the agent certificate** — only the derived nodeid in `_id`. Live state (`wsagents`, `connectivityByNode`) is in-memory only. Server's own identity: `root-cert`, `webserver-cert`, `agentserver-cert`, `codesign-cert` files in the datapath (`certoperations.js:916–991`).

### Q4 — Server rejection vs connectivity failure
Rejections are **explicit, classified, and do not close the socket**. The server "holds" the connection open instead of disconnecting, deliberately, to avoid reconnect storms — `meshagent.js:770`:
> `// If we disconnect, the agent will just reconnect. We need to log this or tell agent to connect in a few hours.`
Specific rejection paths (all call `parent.setAgentIssue(obj, code)` — `webserver.js:592–607`, a 50-entry ring buffer of `[time, addr:port, issue]` — plus `agentStats` counters):
- `BadWebCertHash` — agent pinned the wrong server cert (`meshagent.js:494–497`), also triggers proxy-cert reissue (L488–491).
- `BadSignature1` / `BadSignature2` — bad agent signature ("Agent connected with bad signature, holding connection", L534–536/555–557).
- `invalidPkcsSignature` / `invalidRsaSignature` (`meshagent.js:1236`, `1249`).
- `invalidDomainMesh` / `invalidMeshType` (+`2` variants) — unknown mesh or wrong type; hold (L898–911, 830–844).
- `duplicateAgent` — same nodeid already connected: the *old* connection gets `close(3)` ("don't communicate with this agent anymore") and the new one wins (`meshagent.js:944–965`).
- Blocked-IP / rate-limited / max-sessions: silent hold (`webserver.js:8140–8141`, `meshagent.js:790–793`, `916–921`, `737–741`).
Connectivity failures, by contrast, surface as WebSocket `close`/`error` events (`meshagent.js:608–628`), incrementing `wsagentsDisconnections[nodeid]`; >4 within the 2-minute flush window (`webserver.js:8462`) ⇒ "Agent in trouble" (core cleared, L994–1002), >6 ⇒ "Agent in big trouble" (L976–983). Agent-side connectivity vs auth is likewise explicit: connection state changes arrive as `require('MeshAgent').on('Connected', status)` with `status == 0` meaning lost (`meshcore.js:838–846`, `handleServerConnection` L7468–7473), while auth failures on downloads raise `Error('BadCert')` from the pinned `checkServerIdentity` (`meshcore.js:7344–7350`, `recoverycore.js:614–620`).

### Q5 — Agent reconnect behavior
**The primary reconnect loop is in the closed-source agent binary** (not in this repo) — honest limitation. What the source proves:
- The connection is a long-lived WS kept alive by agent pings every ~2 minutes against a 2m30s server idle timeout (`meshagent.js:58`: "by default agent will WebSocket ping every 2 minutes and server will pong back"; default set at `meshcentral.js:1774`: `agentidletimeout = 150000`).
- The legacy protocol has a server-driven `RECONNECT` command — "Used by the mesh service to indicate disconnect & reconnection after n seconds" (`swarmserver.js:51`) — i.e., the server can schedule the agent's next attempt.
- Server comments everywhere assume unconditional reconnect ("the agent will just reconnect", Q4 quotes).
- The only *readable* retry loops are for **self-updates**: fixed-interval, capped retries — `recoverycore.js:642–652/687–698` (4 attempts × 20 s) and `meshcore.js:7370–7378` (4 × 60 s), then "giving up, too many failures". **No exponential backoff and no jitter anywhere in readable source.** Anti-storm protection is instead entirely server-side: hold-don't-disconnect (Q4), per-node disconnect counters with escalating responses (Q4), per-IP enrollment limiter (Q1), and task-limited update pushes (`parent.parent.taskLimiter`, `meshagent.js:238–262`).

### Q6 — Stale/offline device detection
**Presence is connection-liveness, not heartbeat freshness.** On WS accept → `SetConnectivityState(meshid, nodeid, connectTime, connectType=1, powerState, …)` (`meshagent.js:968` → `meshcentral.js:2851–2896`); on WS close → `ClearConnectivityState(..., 1, …)` (`meshagent.js:105–107` → `meshcentral.js:2951–2995`). State is a per-node bitmask (`connectType`: 1=MeshAgent, 2=AMT CIRA, 4=AMT local, 8=AMT relay, 16=MQTT — `meshcentral.js:2847`) held in the in-memory `connectivityByNode` map, deleted when the mask reaches 0 (L2972). Dead-peer detection is the socket idle watchdog (`setTimeout(agentidletimeout)`, `meshagent.js:58`). The only periodic timers: disconnect-counter flush every 120 s (`webserver.js:8462`), hourly DB/temp maintenance (`meshcentral.js:2203`, `2457–2485`), 5-min stats sampling (L2246). `conn`/`pwr` are deliberately **never persisted** ("Remove any connectivity and power state information, that should not be in the database anyway" — `meshuser.js:812–817`); on server restart every node reads offline until its agent reconnects, and shutdown writes power-state 0 for all nodes (`meshcentral.js:2518–2519`). Temporary (cap 0x20) and recovery (0x40) agents are deleted outright on disconnect (`meshagent.js:116–138`).

### Q7 — Status exposure to dashboards
- **Realtime**: every connect/disconnect/power change dispatches a `nodeconnect` event to subscribed user sessions — `meshcentral.js:2887`:
  ```js
  obj.DispatchEvent(obj.webserver.CreateNodeDispatchTargets(meshid, nodeid), obj,
      { action: 'nodeconnect', meshid: meshid, nodeid: nodeid, domain: …,
        conn: state.connectivity, pwr: state.powerState, ct: connectTime, nolog: 1, nopeers: 1, id: Math.random() });
  ```
  (same at L2991 for disconnect; L2706 for power changes). Device-record changes (name/agent version/IP) dispatch `changenode` with a safe node clone (`meshagent.js:879–882`).
- **On request**: node lists are decorated with live state at send time — `meshuser.js:819–824` (`docs[i].conn = state.connectivity; docs[i].pwr = state.powerState; docs[i].agct = agent.connectTime`), via `GetConnectivityState(nodeid)` (`meshcentral.js:2636`). So dashboards see: connection bitmask, power state, agent connect time, last-connect history (`lc` records).

### Q8 — Agent update verification
Two channels, both hash-pinned:
1. **Native push over the control channel**: agent reports its binary SHA384 (cmd 12 `MeshCommand_AgentHash`); `compareAgentBinaryHash` (`meshagent.js:2271–2295`) decides 0 = none / 1 = native / 2 = meshcore method. Native: server streams the binary in blocks (cmd 14) and terminates with cmd 13 + **SHA384 of the full binary** (`meshagent.js:326–347`, `427`); binary hashes come from `agents/hashagents.json` / `agent-defaults.json` (`agents/hashagents.js:36`: `hash: getSHA384FileHash(filename).toString('hex')`) loaded into `meshAgentBinaries` (`meshcentral.js:62`, `3792–3796`). Windows binaries can be Authenticode-signed at serve time with the server's codesign cert (`meshcentral.js:3776–3786`, `authenticode.js`).
2. **Self-update via HTTPS** (`agentupdate` action with `url`, `hash`, `servertlshash` — `meshagent.js:1326–1339`): the agent pins the download server to the control-channel certificate — `recoverycore.js:604–623` accepts only `ServerInfo.ControlChannelCertificate` or the given `servertlshash`, else `throw new Error('BadCert')` — and streams the body through `SHA384Stream`, comparing to the server-declared hash (`recoverycore.js:657–700`); mismatch = discard + capped retries (Q5). The runtime "core" (JS) uses the identical hash-gate (cmd 10/11, `meshagent.js:184–296`).

### Q9 — Auth-failure vs connectivity-failure distinction
- **Protocol**: auth failures never produce a disconnect — the socket is held (Q4) — while connectivity failures are `close`/`error` events. This makes the two classes distinguishable *by wire behavior*, not just log text.
- **Server logs/stats**: `setAgentIssue` codes (`BadWebCertHash`, `BadSignature1/2`, `invalidPkcsSignature`, `invalidRsaSignature`, `invalidDomainMesh`, `duplicateAgent`, `invalidJson` …) + per-code `agentStats` counters + `debug('agent', …)` lines; connectivity issues tracked as `wsagentsDisconnections` counts, "Agent in trouble"/"big trouble" (Q4/Q6).
- **Agent side**: update failures are triaged — HTTP status vs network error vs TLS-mismatch vs hash-mismatch, with the rule that only `>=500` or `429` are retryable ("Only a server error or rate limiting can clear up by itself", `recoverycore.js:641`); `BadCert` (identity) vs `'error'` (transport) vs `statusCode` are distinct callbacks (`recoverycore.js:625–653`).

### Q10 — Applicability to Printelyx
See §4 table. Summary judgment: MeshCentral's *architecture* (connection-oriented presence, classified rejection handling, hash-pinned updates, server-as-coordinator) transfers well; its *trust model* (self-minted certs, shared-meshid enrollment) and its *feature surface* (KVM/terminal/AMT/relays) do not.

## 3. Architectural pattern summary

- **Enrollment**: Installer embeds a group token (MeshID) + server pin (ServerID) + WS URL; the agent self-generates a certificate; the server auto-creates the device record on first contact. Enrollment abuse is contained by IP allow/deny lists, per-IP registration rate limits with auto-block, optional shared agent key, and device-count caps.
- **Identity**: Self-signed agent certificates whose SHA-384 public-key fingerprint *is* the node ID (`node/<domain>/<nodeid>`); mutual authentication is a nonce-signature exchange where the agent also pins the server's TLS certificate hash. The server never stores agent certificates — recognition is purely fingerprint-derived — and for existing nodes the server's mesh assignment overrides the agent's claim.
- **Reconnection**: Long-lived WebSocket with 2-minute pings vs 2.5-minute idle timeout; the agent reconnects unconditionally (loop itself closed-source), while the *server* defends against storms by holding rejected connections open, tracking per-node disconnect counts in a 2-minute window (escalating: log → clear core → ignore), and rate-limiting new registrations. Visible retry loops (self-update only) are fixed-interval, 4-attempt caps — no jitter, no exponential backoff.
- **Presence**: In-memory connectivity bitmask per node, set on socket accept and cleared on socket close, plus a socket idle watchdog for dead peers; state is never persisted, so restart = everything offline until reconnect; realtime `nodeconnect` events plus on-demand decoration of node lists with `conn`/`pwr`/`agct`.
- **Updates**: Every agent binary and runtime core is gated by full-content SHA-384 hashes declared by the server; self-updates pin the download endpoint to the control-channel TLS certificate and verify the streamed file hash before replacing the executable; Windows binaries are optionally Authenticode-signed by the server before download.

## 4. Applicability to Printelyx

| MeshCentral mechanism | Printelyx equivalent or gap | Adopt/Adapt/Reject | Rationale |
|---|---|---|---|
| Enrollment = `.msh`-embedded static MeshID + first-connect auto-register (`meshagent.js:890–940`) | Shopkeeper single-use pairing ticket (SHA-256 at rest, atomic first-wins) returning token once | **Reject** (keep Printelyx model) | MeshID is a *static shared secret baked into the binary* — anyone holding the installer can enroll. Printelyx's single-use ticket is strictly stronger. Map MeshCentral's invite-cookie expiry idea onto ticket TTL only. |
| Server-side enrollment gates: per-IP limiter + auto-block, `agentallowedipnewagents`, device caps (`webserver.js:37–199`, `meshagent.js:20–35, 800`) | No pairing rate-limit / cap documented in SaaS | **Adopt** | Cheap, stateless-friendly DoS containment for the pairing + first-heartbeat endpoints (per-IP ticket-mint and pairing-attempt limits in Postgres/Upstash). |
| Cert-based identity, nodeid = SHA-384(pubkey) (`meshagent.js:548`) | Long-lived 64-hex token, versioned HMAC hash at rest | **Reject** (as-is) / **Adapt** (idea) | Mutual-cert auth is overkill for REST+Socket.IO on Vercel and adds key ceremony to DPAPI flow. Do adopt the *pattern*: identity = one-way digest of a client-held secret; server stores no reusable credential. Printelyx already does this (HMAC of token). |
| "Hold, don't disconnect" on auth failure to stop reconnect storms (`meshagent.js:770`, 829) | PrintEXE 401/403 trips breaker → clear credential → re-pairing | **Adapt** | For SaaS: respond to bad-token heartbeats with 401 + explicit error code, never with connection resets; pair with PrintEXE breaker. Prevents a mis-paired fleet from hammering endpoints. |
| Classified rejection codes + issue ring buffer (`setAgentIssue`, `webserver.js:592–607`) | Gap: PrintEXE distinguishes 401/403 vs other; SaaS logs ad-hoc | **Adopt** | Enumerate rejection taxonomy (BAD_TOKEN, TOKEN_ROTATED, AGENT_REVOKED, DUPLICATE_AGENT, RATE_LIMITED) mirrored in SaaS logs and agent-side telemetry — exactly MeshCentral's per-cause counters. |
| Duplicate-agent: last-connection-wins, old socket `close(3)` (`meshagent.js:944–965`) | PC job delivery lacks exclusive claim (known gap) | **Adapt (partially)** | For duplicate *agent instances* on one machine, last-wins + recording duplicate IPs is right. For *job* exclusivity, Printelyx needs DB atomic claim (already planned lease model) — MeshCentral offers nothing here; it has no job queue. |
| Reconnect: fixed 2-min ping / 2.5-min idle; server-side flap counters (2-min window, >4 clear core, >6 ignore) (`meshagent.js:58`, 975–1002; `webserver.js:8462`) | **G-5**: PrintEXE fixed 15 s heartbeat, no jitter/backoff; no flap detection | **Adapt** | Adopt server-side flap counter concept (SaaS: per-agent heartbeat-failure tally in a sliding window → backoff hint in heartbeat response). But PrintEXE should exceed MeshCentral: exponential backoff with full jitter (e.g., 15 s → cap 5 min) on consecutive failures — MeshCentral's own fixed-interval retry is its weakest spot. |
| Connection-liveness presence + socket idle watchdog; `conn`/`pwr` never persisted (`meshcentral.js:2851/2951`; `meshuser.js:812–817`) | 30 s presence timeout sweep, no reconnect reconciliation (G-6) | **Adapt** | Serverless/Vercel can't hold agent sockets, so adopt the *semantics* not the mechanism: (a) heartbeat = liveness with graded staleness (fresh <45 s, stale <5 min, dead >5 min) instead of single 30 s cliff; (b) on first heartbeat after a gap, agent requests a *reconciliation delta* (state hash compare like MeshCentral's cmd-11 core-hash: agent reports last cursor/hash, server sends only what changed); (c) never persist "online" flags in the DB — derive from lastSeen. |
| Realtime `nodeconnect` events + on-demand `conn`/`pwr`/`agct` decoration (`meshcentral.js:2887`; `meshuser.js:819–824`) | SaaS Socket.IO presence events; dashboards poll | **Adopt** | Emit typed presence events (online/offline/stale) to shop dashboards over existing Socket.IO; decorate printer/agent API responses with derived presence instead of stored flags. |
| Hash-pinned updates: full SHA-384 declared by server, SHA384Stream client check, TLS-pinned download URL (`recoverycore.js:604–700`) | Presigned download URLs (900 s) + SHA-256 (already good) | **Adopt (strengthen)** | Printelyx already matches the core pattern. Add MeshCentral's *pin the host* idea: bind the expected S3/host TLS identity (or at least the exact URL + hash) into the signed job payload so a leaked presign can't redirect content; verify hash before executing/spooling anything. |
| "Only 5xx/429 are retryable; 4xx = permanent" (`recoverycore.js:641`) | PrintEXE breaker trips only on 401/403 (correct); network errors retried blindly | **Adopt** | Codify: retry with backoff on network/5xx/429; never retry 4xx (except 429); trip credential breaker *only* on definitive 401/403 with valid body. MeshCentral's triage is exactly this shape. |
| Server = single coordinator; agent core is thin executor whose code hash the server tracks (`meshagent.js:184–296`) | **G-2**: no unified sync coordinator; SyncEngine 15 s full-pull, no cursor | **Adapt** | Model: server is authoritative coordinator; agent reports state hash/cursor each cycle and receives only deltas (MeshCentral's core-hash handshake is the archetype). Turn PrintEXE SyncEngine into the single coordinator owning heartbeat cadence, backoff state, job pull cursor, and receipt/idempotency keys — one loop, not parallel timers. |
| Task limiter for fan-out pushes (`taskLimiter.launch`, `meshagent.js:238–262`) | Dispatcher gating already exists server-side | **Adopt (minor)** | Cap concurrent presign/job-dispatch work per shop or per agent burst to protect Vercel/DB — same intent as MeshCentral's update-block throttling. |

## 5. What should NOT be copied
- **Remote desktop / KVM, terminal, file transfer tunnels, WebRTC** (`meshdesktopmultiplex.js`, tunnel code in `meshcore.js`, `meshrelay.js`): the majority of MeshCentral's complexity exists to multiplex interactive streams; Printelyx jobs are one-shot print payloads with receipts — a relay/multiplex architecture would be pure liability.
- **Intel AMT stack** (`amt*.js`, `mpsserver.js`, CIRA/LMS): out-of-band management is irrelevant to shop PCs; also the reason MeshCentral's connectivity bitmask has 5 transport types.
- **Legacy swarm binary protocol** (`swarmserver.js`): superseded even inside MeshCentral; Printelyx has REST/JSON.
- **Multi-server federation** (`multiserver.js`), **MQTT broker** (`mqttbroker.js`), **mesh/user rights system** (`meshuser.js`, per-mesh ACL bits): multi-tenant device-group governance Printelyx doesn't need; shops are already modeled in Postgres.
- **Self-minted certificate identity + server CA hierarchy**: DPAPI-protected token + HMAC-at-rest is simpler and already shipped; a PKI adds revocation and rotation machinery with no Printelyx-specific gain.
- **Update push over the control channel** (binary streaming through the WS): presigned URLs are strictly better on serverless.
- **In-memory-only presence**: a direct copy would lose all state on every Vercel instance recycle; Printelyx must persist `lastSeen` and derive presence.
- **Agent-side "core" hot-swapping** (server pushes JS code to agents, `meshagent.js:184–296`): a remote-code-execution feature; for a marketplace agent this is an attack surface and a support burden — reject explicitly.

## 6. Dependencies & complexity
Adoption recommended is **pattern-level only — zero code import, zero new infrastructure**:
- **PrintEXE (.NET 10)**: backoff-with-jitter state machine, rejection-code enum, hash-verify-before-execute, sync cursor — all implementable with stdlib (`System.Security.Cryptography`, `Random`); no new packages.
- **SaaS (Next.js/Vercel/Supabase)**: staleness-tier SQL view on `last_seen_at`, per-IP pairing rate limit (Postgres or Upstash), typed presence events over existing Socket.IO, flap counter (Redis/Upstash counter or a Postgres window query). No MeshCentral runtime, no WebSocket server, no Mongo/NeDB.
- MeshCentral itself is a monolithic stateful Node service (express, ws, forge, nedb/mongo, taskLimiter, in-memory maps) — fundamentally incompatible with Vercel serverless; embedding any of it would drag in a persistent server requirement. Reimplementation from the architectural understanding above is small (est. <1k LOC across both codebases) because the adopted patterns are policy, not machinery.

## 7. Security implications
**Worth mirroring:**
- *Identity as digest of a client-held secret; server stores no reusable credential* (Printelyx already aligned via HMAC-hash-at-rest; MeshCentral shows the same discipline by never persisting the agent cert).
- *Classified, non-destructive rejections*: every rejection has a code and a telemetry counter, and rejections never look like network failures on the wire — this is what makes PrintEXE's breaker safe. Keep 401/403-with-body as the only breaker triggers.
- *Full-content hash pinning for anything an agent downloads and executes* (MeshCentral: SHA-384 on every binary/core, TLS pinning on the update URL). Printelyx: extend existing SHA-256 job-artifact check to gate spooling, not just download.
- *Retryability triage* (5xx/429 retry, 4xx fatal) and *enrollment rate limiting with auto-block*.
- *Server-side meshid override for known nodes* (`meshagent.js:818–822`): authority over group membership stays server-side — Printelyx analog: never trust agent-claimed shop/printer binding; resolve from the PrintAgent row.
**Irrelevant or inapplicable:** mutual-TLS ceremony, certificate pinning of a self-hosted server cert (SaaS is TLS-terminated with rotating certs — pinning would break), Authenticode-by-server (agents are distributed via Printelyx's own channel), AMT provisioning secrets.

## 8. License notes
- MeshCentral is Apache-2.0 (verified `LICENSE` at HEAD 0befd04; file headers, e.g. `meshagent.js:1–7`, carry Intel 2018–2022 copyright + Apache-2.0 notice).
- Apache-2.0 is permissive (commercial use, modification, distribution allowed), but **no code should be copied** into Printelyx/PrintEXE: (a) the value here is architectural, not code; (b) MeshCentral's modules are deeply coupled to its stateful server runtime; (c) any future copy-paste would require retaining the copyright/license notice and NOTICE file handling. Decision: independent reimplementation from architectural understanding — no attribution obligations triggered.
