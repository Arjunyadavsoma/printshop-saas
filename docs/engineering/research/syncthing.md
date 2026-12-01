# Syncthing — Device Identity & Connection Architecture Research (Task 1-b)
- Repository: https://github.com/syncthing/syncthing
- License: MPL-2.0 (verified: LICENSE file at HEAD 76540b6 — "Mozilla Public License Version 2.0")
- Inspected: depth-1 blobless clone at `/home/z/research/repos/reference/syncthing` (HEAD `76540b6d21c800b81bfd464459ee464b986a3bf3`). The Go working tree (`lib/`, `cmd/`) was already materialized in the checkout — all files below were read directly with Read/Grep; no `sparse-checkout`/blob fetch was needed (verified via `wc -l` on every cited file).

## 1. Source files inspected

| File | LOC | Role |
|---|---|---|
| `lib/protocol/deviceid.go` | 239 | DeviceID type, SHA-256 derivation, base32+Luhn string format |
| `lib/tlsutil/tlsutil.go` | 300 | Keypair/certificate generation, PEM persistence, TLS defaults |
| `lib/syncthing/utils.go` | 287 | `LoadOrGenerateCertificate`, `LoadConfigAtStartup` (ID from cert) |
| `lib/syncthing/syncthing.go` | 478 | App wiring; the shared TLS config (incl. `InsecureSkipVerify`) |
| `cmd/syncthing/main.go` | 1134 | First-start cert generation call site (line 450) |
| `lib/connections/service.go` | 1438 | Connection service: dial loop, hello handling, verification, dedup, backoff, status |
| `lib/connections/structs.go` | 277 | `internalConn`, dialer/listener interfaces, priorities, `RedialFrequency` |
| `lib/connections/tcp_dial.go` / `tcp_listen.go` | 99 / 242 | TCP transport dial/accept paths |
| `lib/connections/quic_dial.go` | (grep) | QUIC dialer (same interface, `allowsMultiConns: true`) |
| `lib/connections/dialqueue.go` | 55 | Dial ordering (recently-seen first, shuffle stale, deprioritize flapping) |
| `lib/protocol/protocol.go` | 1195 | BEP connection: reader/writer/dispatcher loops, ping/timeout, Close |
| `lib/protocol/bep_hello.go` | 140 | Hello wire format, `ExchangeHello`, version-mismatch errors |
| `lib/model/model.go` | 3494 | `OnHello` (allowlist), `AddConnection`, `Closed`, `CommitConfiguration` (pause/remove → drop conns), `ConnectionStats` |
| `lib/config/deviceconfiguration.go` | 127 | Per-device config: `Paused`, `AllowedNetworks`, `CertName`, `NumConnections` |
| `lib/config/optionsconfiguration.go` | (grep) | `ReconnectIntervalS` default 20s (min 5), `ConnectionLimitMax`, `ConnectionPriorityUpgradeThreshold` default 0 |
| `lib/locations/locations.go` | (grep) | `cert.pem` / `key.pem` paths under config dir |

Not inspected (out of scope): `lib/nat/`, `lib/relay/`, `lib/discover/` (global discovery), GUI JS.

## 2. Answers to the 10 questions

### Q1 — How is a device identity created?
A self-signed X.509 certificate with a freshly generated keypair, created lazily at first start:

- `cmd/syncthing/main.go:450-453` — "Ensure that we have a certificate and key": `syncthing.LoadOrGenerateCertificate(locations.Get(locations.CertFile), locations.Get(locations.KeyFile))`
- `lib/syncthing/utils.go:57-68`:
```go
func LoadOrGenerateCertificate(certFile, keyFile string) (tls.Certificate, error) {
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return GenerateCertificate(certFile, keyFile)
	}
	return cert, nil
}
```
- `lib/tlsutil/tlsutil.go:111-167` `generateCertificate`: **Ed25519** keypair for sync connections (`compatible=false`; ECDSA P-256 only for the browser-facing GUI cert, `api.go:170`), self-signed (`x509.CreateCertificate(&template, &template, pub, priv)`), CN = `"syncthing"` (`tlsDefaultCommonName`, `lib/syncthing/syncthing.go:47`), random serial, **20-year lifetime** (`deviceCertLifetimeDays = 20*365`, `lib/syncthing/syncthing.go:51`). KeyUsage: KeyEncipherment|DigitalSignature; ExtKeyUsage: ServerAuth **and** ClientAuth (mutual use).
- There is no registration step anywhere: identity exists the moment the keypair is generated; other peers approve it by adding the Device ID to their config.

### Q2 — How is the Device ID derived from the certificate?
SHA-256 over the raw **DER certificate bytes** (not the public key):

`lib/protocol/deviceid.go:44-48`:
```go
// NewDeviceID generates a new device ID from SHA256 hash of the given piece
// of data (usually raw certificate bytes).
func NewDeviceID(rawCert []byte) DeviceID {
	return DeviceID(sha256.Sum256(rawCert))
}
```
- Call sites: `lib/syncthing/utils.go:89` (`myID := protocol.NewDeviceID(cert.Certificate[0])` at startup), `lib/connections/service.go:271` (incoming), `service.go:1180` (outgoing).
- 32-byte hash rendered as base32 (52 chars) + 4 Luhn-32 check digits, chunked `XXXXXXX-XXXXXXX-...` (`deviceid.go:70-83`, `luhnify`); typo characters normalized (`untypeoify`: 0→O, 1→I, 8→B). `ShortID` = first 64 bits for logs (`deviceid.go:106-108`).
- **Important nuance**: the ID binds the whole certificate (serial, validity, CN), not just the key — reissuing a cert for the same key yields a *different* Device ID.

### Q3 — How is the keypair persisted and protected on disk?
- Plain PEM files in the config dir: `${config}/cert.pem` and `${config}/key.pem` (`lib/locations/locations.go:120-121`).
- `lib/tlsutil/tlsutil.go:190`: key file opened `os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600`; Ed25519 key marshalled as unencrypted **PKCS#8** `PRIVATE KEY` block (`pemBlockForKey`, `tlsutil.go:291-296`). Certificate file written with default perms.
- **No passphrase, no OS keychain, no DPAPI/TPM protection — file-permission-only.** Syncthing's threat model explicitly accepts that a process running as the same OS user can steal the identity. No encryption-at-rest of the private key, ever.
- Persistence is forever: nothing rotates the device cert. (`shouldRegenerateCertificate`, `lib/api/api.go:1863`, applies only to the GUI HTTPS cert on expiry; regenerating the *device* cert would silently destroy the device's identity everywhere.)

### Q4 — How is a remote peer verified against an expected identity?
TLS is used for transport security only; identity is verified **manually via the certificate hash** (pinning), not via a CA:

- `lib/syncthing/syncthing.go:263-268` — one shared `tls.Config` for listen + dial:
```go
tlsCfg := tlsutil.SecureDefaultTLS13()
tlsCfg.Certificates = []tls.Certificate{a.cert}
tlsCfg.NextProtos = []string{bepProtocolName}
tlsCfg.ClientAuth = tls.RequestClientCert
tlsCfg.SessionTicketsDisabled = true
tlsCfg.InsecureSkipVerify = true
```
`InsecureSkipVerify=true` is safe *only* because every path re-derives the Device ID and compares it:
- **Outgoing (dialer pins the expected ID)** — `lib/connections/service.go:1167-1198` `validateIdentity`: exactly one peer cert; `remoteID := protocol.NewDeviceID(remoteCert.Raw)`; reject if `remoteID == s.myID`; reject unless `remoteID.Equals(expectedID)` ("unexpected device id, expected %s got %s"). Called from `dialParallel` immediately after `tgt.Dial` succeeds (`service.go:1125-1129`).
- **Incoming (acceptor checks allowlist membership)** — `service.go:242-302` `handleConns`: exactly one peer cert (`errDeviceAlreadyConnected`-style early rejections), derive `remoteID`, then `connectionCheckEarly` (`service.go:321-356`): `cfg.IgnoredDevice(remoteID)` → `errDeviceIgnored`; global `ConnectionLimitMax`; `cfg.Paused` → `errDevicePaused`; `AllowedNetworks` CIDR check (`IsAllowedNetwork`, `service.go:1072-1098`); already-connected/upgrade threshold.
- Then `model.OnHello` — `lib/model/model.go:2272-2293`: if the device ID is **not in the local config**, it is recorded as "pending device" (+ `PendingDevicesChanged`/`DeviceRejected` events) and `errDeviceUnknown` is returned → connection closed. The config `Devices` list (`DeviceConfiguration.DeviceID`, `deviceconfiguration.go:20`) *is* the allowlist.
- Finally a name check on the cert (`service.go:407-422`): `remoteCert.Subject.CommonName == certName` (device's configured `CertName`, default "syncthing") or `VerifyHostname`.
- So: the dialer proves "you are who I expected" (pin); the acceptor proves "you are on my allowlist" (membership). Both directions always verify; trust anchor is the out-of-band exchanged Device ID string (users compare/QR it), there is **no CA, no web-of-trust, no CRL/OCSP**.

### Q5 — What is the connection lifecycle?
Four stages, identical handling for dial-in and dial-out after TLS:

1. **Transport + TLS** — Listener: `tcp_listen.go:117-172` accept → `tls.Server` → `tlsTimedHandshake` (10s deadline, `service.go:1064-1068`) → `t.conns <- newInternalConn(tc, connTypeTCPServer, isLocal, priority)`. Dialer: `tcp_dial.go:34-68` TCP connect (10s ctx) → `tls.Client` → same timed handshake → `internalConn{connTypeTCPClient, priority}` (LAN vs WAN priority, `structs.go:120-122`). Priority = transport quality (lower = better).
2. **Common path** — `service.handleConns` (`service.go:242-302`): check negotiated ALPN `bep/1.0` (warn only), extract single peer cert, derive remote ID, reject self-connection, early policy checks, then **Hello exchange under a 20s deadline**: `protocol.ExchangeHello(c, outgoing)` (`bep_hello.go:66-74` — writeHello then readHello; magic `0x2EA7D90B`, protobuf Hello with ClientName/ClientVersion/DeviceName/NumConnections/Timestamp; old magics → `ErrTooOldVersion`, unknown → `ErrUnknownMagic`). Connection ID = base32(sum of both Hello timestamps + 8 random bytes) — `newConnectionID`, `service.go:1427-1438`.
3. **Hello processing** — `service.handleHellos` (`service.go:358-445`): `model.OnHello` approval (allowlist), cert CommonName/`VerifyHostname` check, wrap in rate limiters, `protocol.NewConnection` (`protocol.go:223-243`: rawConnection + optional encryption + wire-format wrappers), register in `deviceConnectionTracker`, `model.AddConnection` (`model.go:2298`) fires `DeviceConnected`; first connection is "promoted" by sending ClusterConfig (`promoteConnections`, `model.go:2370-2390`).
4. **Steady state & close** — `rawConnection.Start` (`protocol.go:275-314`) spawns 5 goroutines (reader, dispatcher, writer, pingSender, pingReceiver). Liveness: send ping if nothing written for ~45-90s (`PingSendInterval = 90s`, checked every 45s against last write), close if nothing received for 300s (`ReceiveTimeout`, `protocol.go:209-216, 1033-1077`). Graceful `Close(err)` first sends a BEP `Close{Reason}` message with a 10s timeout, then tears down (`protocol.go:971-992`). `model.Closed` (`model.go:1881-1935`) cleans maps, fires `DeviceDisconnected`, records stats — and the connection service immediately re-queues the device for redial (`service.go:431-438`).

### Q6 — How are connections scheduled and retried?
Single connection loop, `service.connect` (`service.go:447-512`):

- **Ramp-up**: after start, sleep 1s, doubling (`initialRampup *= 2`) until reaching the standard 60s (`stdConnectionLoopSleep`); floor is `minConnectionLoopSleep = 5s`.
- **Steady state**: sleep = time until the earliest per-(device,address) next-dial entry, capped at 60s. Per-address redial interval = dialer `RedialFrequency()` = `ReconnectIntervalS` (default **20s**, clamped min 5 — `optionsconfiguration.go:31,113-114`), set in `resolveDialTargets` (`service.go:698`). Failures before the dial step retry in 1 minute (`service.go:653`).
- **Event-driven immediate redial**: `dialNow` channel + `dialNowDevices` map; triggered by config changes (`checkAndSignalConnectLoopOnUpdatedDevices`, `service.go:906-925` — newly added or unpaused devices) and by connection loss (`service.go:434-437`). **Anti-hammering cooldown**: at most 3 forced redials per 2-minute window, then the device is forced-cooled for 5 minutes (regular dials continue) — `nextDialRegistry.redialDevice` with `dialCoolDownInterval=2m, dialCoolDownDelay=5m, dialCoolDownMaxAttempts=3` (`service.go:1212-1250`).
- **Dial ordering** (`dialqueue.go:26-54`): most-recently-seen devices first; devices whose last connection lasted <5s (`shortLivedConnectionThreshold`) deprioritized; devices unseen for >7 days (`recentlySeenCutoff`) shuffled for fairness. Global `LowestConnectionLimit` honored before any dialing (`service.go:531-540`).
- **Parallelism**: `dialParallel` (`service.go:1100-1165`) groups targets into priority buckets, dials the best bucket first with up to 8 concurrent dials per device (`dialMaxParallelPerDevice`) and 64 globally (`dialMaxParallel`); first success wins, surplus successes are closed.
- **Listener failures**: suture supervisor restarts a listener after 2 failures with 1-minute backoff (`service.go:806-812`); TCP accept errors sleep `acceptFailures * 1s` and restart the listener after >10 consecutive failures (`tcp_listen.go:111-144`).

### Q7 — How are duplicate/simultaneous connections handled?
Syncthing deliberately runs **multiple parallel connections per device** (default `NumConnections = 3`, `deviceconfiguration.go:17,80-89`; max 128 `maxNumConnections`, negotiated via `Hello.NumConnections` both ways — `desiredConnectionsToDevice`, `service.go:1288-1318`). Deduplication is therefore *per priority class*, not per device:

- Incoming duplicate: rejected with `errDeviceAlreadyConnected` only if `currentConns >= desiredConns` **and** the new connection isn't better than the worst existing one by at least `ConnectionPriorityUpgradeThreshold` (default 0) — `connectionCheckEarly`, `service.go:346-353`.
- Upgrade: when a better-priority connection is added, worse ones are closed with `errReplacingConnection` — `accountAddedConnection` → `closeWorsePriorityConnectionsLocked` (`service.go:1329-1349, 1408-1418`).
- **Simultaneous dial tie-break** (both sides dial each other): not leader-elected — both connections are simply kept (one becomes `tcp-client`, other `tcp-server`, distinct types/priorities), the model keeps a per-device list (`m.deviceConnIDs`) with a **primary connection** promoted via ClusterConfig (`promoteConnections`, `model.go:2380-2390`); unique connection IDs come from both sides' Hello timestamps + randomness (`newConnectionID`, `service.go:1427-1438`). Priority ordering (LAN TCP < WAN TCP < relay < …, per `ConnectionPriorityTCPLAN/TCPWAN` options) makes the "best path wins" decision deterministic without a coordinator.

### Q8 — How is device status tracked?
Three independent layers:

- **Model state** (`lib/model/model.go`): `m.connections` (connID→conn), `m.deviceConnIDs` (device→[]connID), `m.helloMessages`. `ConnectionStats()` (`model.go:701-749`) reports per device: `Connected` (bool), `Paused`, `ClientVersion`, plus primary + secondary connection info (type, address, crypto, statistics). `deviceWasSeen`/`deviceDidCloseRLocked` (`model.go:2446, 2455`) persist `LastSeen` / `LastConnectionDurationS` to the DB — which the dial queue then uses.
- **Events**: `DeviceConnected` (`model.go:2332`), `DeviceDisconnected` (`model.go:1933`), `DevicePaused`/`DeviceResumed` (`model.go:3062/3070`), `PendingDevicesChanged`. GUI subscribes to events rather than polling.
- **Connection service**: `ConnectionStatus()` — map of every dial *address* → `{When, Error}` of the last attempt (`connectionStatusHandler`, `service.go:985-1018`); `ListenerStatus()` per listen address. This gives per-endpoint error telemetry, not just a boolean.
- "Disconnected" is detected by the per-connection pingReceiver timeout (300s) or transport error — there is no central heartbeat table; `Paused` is a config flag consulted at accept time (`errDevicePaused`) and dial time (`dialDevices` skips paused, `service.go:553-556`).

### Q9 — What happens when a device is revoked/untrusted?
Revocation = **removing (or pausing) the device in local config**, applied live via `CommitConfiguration` (`lib/model/model.go:2962-3126`):

- Paused (`model.go:3059-3062`) and removed (`model.go:3099-3106`) devices get **all existing connections closed immediately**: `go m.connections[connID].Close(errDevicePaused)` — a graceful BEP Close with reason.
- Future dials: skipped (`dialDevices`, `service.go:553-556`). Future incoming connections: rejected — `OnHello` returns `errDeviceUnknown` for non-configured IDs (`model.go:2273-2290`) and `connectionCheckEarly` returns `errDeviceIgnored` for IDs on the `IgnoredDevices` list (`service.go:322-324`).
- There is **no cryptographic revocation**: no CRL, no OCSP, no key blacklist. A stolen private key remains valid until every peer manually removes the Device ID. The `Untrusted` flag (`deviceconfiguration.go:36`) is unrelated to connection auth (it enables folder encryption).
- Remote effect: the revoked peer will keep redialing (20s cadence, cooldown) and get rejected each time — rejection is per-connection, cheap, and logged.

### Q10 — Cost-benefit for PrintEXE (see §4)
Analyzed in depth in section 4 below. Short version: the token-theft threat model is *unchanged* by swapping a 256-bit random secret for a private key in the same DPAPI-protected file; the gains (proof-of-possession, replay hardening beyond TLS) are small for a hub-and-spoke serverless architecture, and the costs (pairing/registration changes, migration of installed v0.0.318 agents, rotation semantics that get *worse*, dual-auth-mode ops burden) are real. Verdict: **DO NOT ADOPT as a replacement; conditional ADOPT LATER (additive) only under explicit triggers** — most plausibly TPM-bound non-exportable keys if enterprise customers demand hardware device attestation.

## 3. Architectural pattern summary

- **Identity**: a long-lived, self-generated, self-signed certificate; the public identity is `SHA-256(cert-DER)` formatted as a human-checkable base32+Luhn string. Identity is *created locally, approved socially* (peer adds your ID to their config). No CA, no server, no registration protocol. Regenerating the cert = new identity.
- **Verification**: mutual TLS with `InsecureSkipVerify` + manual hash pinning. Dialer pins expected ID (`validateIdentity`); acceptor checks allowlist membership (`OnHello`/config) + policy (paused/ignored/networks/limits). Proof-of-possession of the private key happens *inside* the TLS handshake; the BEP Hello that follows carries only metadata (client name/version, negotiated connection count), not credentials.
- **Connection lifecycle**: transport(TCP/QUIC/relay) → TLS (10s) → derive ID + policy checks → Hello (20s deadline) → wrapped protocol connection → 5-goroutine steady state with ping(90s)/timeout(300s) → graceful BEP Close with reason. One service goroutine fan-ins both accepted and dialed connections through a single channel (`s.conns`), so both directions share all policy code.
- **Reconnect**: one loop; exponential ramp-up 1s→60s, then event-driven; per-address 20s redial cadence; forced-redial cooldown (3/2min → 5min penalty); dial queue sorted by recency with flapping demotion and stale-shuffle; parallel dials per priority bucket, first success wins.
- **Revocation**: config-list-based allowlist; removal closes live connections immediately and rejects future ones; no crypto revocation, no rotation, keys are forever.

## 4. EXPLICIT COST-BENEFIT ANALYSIS: device-bound cryptographic identity for PrintEXE

Proposal on the table: PrintEXE generates a keypair (e.g., ECDsa P-256), private key DPAPI-protected; public key stored on the `PrintAgent` row; server sends a challenge → device signs → server verifies (or full mTLS client certs).

### What it adds over the current random-token + HMAC-hash + HTTPS model, threat by threat

| Threat | Current model | With device keypair | Net gain |
|---|---|---|---|
| Remote attacker sniffing/replaying traffic | Blocked by HTTPS (TLS 1.3, server auth); token never crosses the wire in cleartext; HMAC-hash means a server DB leak yields no usable credential | Same — challenge-response adds replay protection only for channels *outside* TLS; inside TLS the token is already one-time-per-session-epoch equivalent | **~None** for remote attackers |
| Malware on the print-shop PC stealing the credential file | Steals DPAPI-encrypted token → full impersonation for token lifetime (until rotation) | Steals DPAPI-encrypted *private key* from the same file, same ACLs → full impersonation, and can answer any challenge offline-style (signs whatever the server asks) | **None.** Same file, same protection, same attacker capability. Syncthing makes exactly this tradeoff (plain `key.pem`, 0600) and accepts it |
| Insider/DB leak of the SaaS database | Tokens stored as versioned HMAC hash — leak does not permit impersonation | Public key column is equally harmless | **None** (equivalent) |
| Token exfiltrated to another machine (copied off-host, DPAPI unscrambled offline is hard; but if exported, e.g. via running process) | Stolen token works from anywhere until rotation (10-min grace overlap) | Stolen *private key file* also works from anywhere — DPAPI protects at rest on the original machine only if the key blob is CngKey-exportable-never; a raw exported key has no machine binding | **Marginal**, and only if you additionally use non-exportable CngKey/TPM (see below) — plain file-based keys gain nothing |
| Forensics/audit ("which physical device sent this job?") | Token identifies the PrintAgent row; a leaked token makes attribution ambiguous | Signature = cryptographic proof of possession of *that device's* key | **Small**; for a marketplace where the server is the sole authority and lease/pairing already bind device↔row, marginal |
| Key/token rotation | Endpoint-driven, 10-min previous-token grace, read-only allowlist — cheap, tested | Key rotation = identity change (Syncthing lesson: new cert = new Device ID = re-approval everywhere). You'd need key-rotation-with-two-trusted-keys logic, i.e. *rebuild token rotation on top of keys* | **Negative** — rotation gets harder, not easier |

The one scenario with a genuine security delta: **TPM-backed, non-exportable keys** (`System.Security.Cryptography.CngKey` created with `CngKeyCreationOptions` on a TPM KSP, or Windows Hello for Business keys). There, exfiltration of the *file* is impossible and signing operations only occur on-device — this raises the bar above any bearer/DPAPI token. That is device *attestation*-grade security and is a materially bigger project (TPM availability across the installed base of shop PCs, key recovery/re-enrollment on motherboard replacement, attestation quote validation).

### What it costs

- **Implementation (.NET)**: small — `ECDsa.Create()` / CngKey generation, `SignData`, base64 public key upload during pairing: on the order of 200-400 LOC in PrintEXE; `System.Security.Cryptography` is BCL, no new dependency. mTLS variant is larger (client cert management, `SslStream`/HttpClient handler config, and **Vercel serverless does not natively terminate mTLS client certificates** — you'd need a proxy/edge layer or fall back to the challenge-response pattern).
- **Server (SaaS)**: challenge endpoint (or TLS config), public-key column + index on `PrintAgent`, signing the pairing ticket exchange, verification middleware, key-revocation semantics (what happens when a shop replaces a PC?), and *dual-mode auth* for the transition period.
- **Migration/compatibility**: installed v0.0.318 agents only have tokens. You'd need: token-auth stays primary → agents generate keypair on upgrade → upload public key during next authenticated call → server enables challenge mode per-agent → eventually enforce. That's a multi-release rollout with a permanent compatibility branch in auth middleware. Bug surface in auth code is the highest-severity bug surface Printelyx has.
- **Ops**: two credentials per agent (token + key) to reason about during support ("regenerate key" vs "rotate token"); pairing tickets get an extra step; heartbeat path gains a challenge state machine.
- **What you lose**: none of the current guarantees — but you gain complexity without closing the primary threat (local malware), which is where agent compromise actually happens.

### Verdict: **DO NOT ADOPT** (as a replacement or near-term addition)

Conditions under which to revisit (**ADOPT LATER** triggers):
1. Enterprise/attestation requirement emerges (customers demand hardware-bound device identity) → design it as **TPM/non-exportable CngKey + challenge-response**, not a file-based keypair (file-based gains nothing over the current token — the Syncthing comparison makes this concrete: its `key.pem` is less protected than PrintEXE's DPAPI token file).
2. Architecture moves to a message bus / webhook fanout where authenticated requests leave the TLS session (e.g., job payloads delivered via queue, or agent-to-agent links) → per-message signatures become load-bearing.
3. mTLS termination becomes cheap (non-Vercel edge, or Vercel adds client-cert support) AND fleet audit requirements justify it.

If/when adopted, it should be **additive** (token remains the session credential; key proves device continuity at pairing and re-pairing), never a rip-and-replace. The current model — 256-bit random token, HMAC-hashed at rest, DPAPI at rest on device, HTTPS in transit, single-use pairing tickets, rotation with grace window — already matches or exceeds Syncthing's effective guarantees for every remote threat, and exceeds it for at-rest protection and rotation.

## 5. Connection-management lessons applicable regardless (mapped to Printelyx gaps)

**G-5 (fixed heartbeat cadence) — Syncthing's pattern is "activity-derived, two-tier, event-driven":**
- *Send side* (`pingSender`, `protocol.go:1033-1053`): only ping if nothing was *written* for 45-90s — real traffic suppresses keepalives. Printelyx's fixed 15s heartbeat wastes battery/bandwidth on chatty agents and gives false confidence on quiet ones. Lesson: derive "alive" from the last outbound message of *any* kind (job acks, progress, downloads) and let the heartbeat be a floor, not a metronome.
- *Receive side* (`pingReceiver`, `protocol.go:1058-1077`): timeout at 300s — 3.3× the send interval, tolerating transient congestion. Printelyx's 30s-offline-after-15s-heartbeat has only a 2× margin; a single lost packet or GC pause on a serverless cold start flips a device to "offline" in front of customers. Lesson: separate "last seen" (fine-grained, for UX) from "declare offline" (coarse, multi-sample) the way Syncthing separates ping/timeout — e.g., offline only after 2 missed heartbeats + one active probe.
- *Reconnect*: on any connection loss the device is immediately re-queued for dial (`service.go:431-438`), with an anti-hammering cooldown (3 forced attempts/2 min → 5-min penalty, `service.go:1212-1250`). PrintEXE already has rejection circuit breakers — extend the same backoff to *connection-level* failures (network down, 5xx) rather than only auth rejections, and add the explicit "cool-down then resume" state machine instead of a fixed retry timer.
- *Ramp-up vs steady state*: exponential 1s→60s ramp at startup then event-driven (config change → dial now, `service.go:906-925`). Printelyx Socket.IO reconnects should similarly re-handshake immediately after server-side job events (e.g., after a deploy restart) rather than waiting out the interval.

**G-2 (no coordinator) — Syncthing shows how much you can do without one, and where you actually need one:**
- Simultaneous-connect conflicts (both sides dial) are resolved *without a leader* via deterministic priority ordering + upgrade threshold + keeping both connections with a promoted primary (`service.go:346-353`, `model.go:2370-2390`). If Printelyx ever adds agent↔agent or agent↔edge links, copy this pattern (priority tie-break + idempotent accept) rather than inventing an election.
- Per-address status telemetry (`ConnectionStatus()`: address → {When, Error}, `service.go:985-1018`) is more diagnosable than a boolean online flag: Printelyx should keep last-error + timestamp per agent (and per download URL / region endpoint) so support can distinguish "auth rejected" from "network unreachable" from "server 503".
- Event-driven status propagation (`DeviceConnected`/`DeviceDisconnected`/`DevicePaused` events) instead of polling the connection table — maps directly onto Printelyx's Socket.IO event design: emit `agent.online`/`agent.offline` once at transition, not on every heartbeat.
- Fairness under limits: dial queue sorts recently-seen first, demotes flappers (<5s connections), shuffles stale entries (`dialqueue.go:26-54`) — the right shape if Printelyx ever needs to throttle reconnection storms after an outage (thundering herd of thousands of agents on Vercel cold-restart).

## 6. What should NOT be copied

1. **`InsecureSkipVerify = true`** — safe in Syncthing only because every code path re-verifies the certificate hash manually. Cargo-culted without that pinning it is a vulnerability. Printelyx should keep standard CA-verified TLS.
2. **Plain PEM private key on disk (0600 only)** — strictly weaker than PrintEXE's existing DPAPI protection. Do not regress.
3. **20-year self-signed certs with no rotation and no revocation** — identity compromise is forever until manually removed from every peer. Printelyx's token rotation with grace window is stronger on this axis; keep it.
4. **Hash-of-certificate as the identity** — binds identity to cert metadata (serial/validity), so renewal breaks identity. If a keypair is ever adopted, pin the **public key** (or its hash), not a certificate.
5. **Multi-connection-per-device machinery** (default 3, up to 128, promotion/demotion, priority upgrades) — designed for P2P path redundancy (LAN + WAN + relay). A hub-and-spoke SaaS needs exactly one agent↔server session; this is ~700 LOC of complexity with no use case.
6. **Unencrypted, cross-context device ID as the only handle** — Syncthing Device IDs are long-lived and linkable across every peer/folder (privacy concern); Printelyx's per-agent opaque tokens with rotation avoid this.
7. **Global discovery / relay / NAT traversal** — solves a P2P reachability problem Printelyx does not have.

## 7. Dependencies & complexity

- **Syncthing's identity core is tiny**: `deviceid.go` (239 LOC) + `tlsutil.go` (300 LOC, of which generation ~100 LOC) + the verification functions in `service.go` (~80 LOC). The *concept* — self-signed cert, SHA-256-of-DER ID, pin on dial, allowlist on accept — is under 700 LOC. The bulk of `lib/connections` (1438 LOC) and `lib/protocol` (1195 LOC) is lifecycle management: dial scheduling, priorities, dedup, ping/timeout, compression — not cryptography.
- Go deps used for identity: stdlib only (`crypto/ecdsa`, `crypto/ed25519`, `crypto/tls`, `crypto/x509`, `crypto/sha256`, `encoding/base32`). Operational deps: `suture` (supervisor/restart), QUIC, relay client, NAT — all unrelated to identity.
- **PrintEXE/.NET equivalent**: `System.Security.Cryptography` (BCL): `ECDsa`/`CngKey` generation ~50 LOC, sign/verify ~30 LOC, DPAPI envelope reuse of the existing token file pattern. Crypto implementation cost is trivially low — the real cost is server schema + pairing flow + migration + dual-mode auth + ops (§4). Estimated: 1-2 eng-weeks code, 2-3 releases to roll out safely, permanent dual-mode maintenance if adopted additively.

## 8. Security implications

- **TOFU-with-social-verification**: the security of a Syncthing link equals the security of the channel used to exchange Device IDs (QR, chat). Printelyx's equivalent — single-use pairing tickets issued by an authenticated web session — is comparable but server-vouched, which is stronger against MITM at introduction.
- **No revocation, no rotation** = a stolen device key is valid forever (until peers remove the ID). For Printelyx this would be a regression versus 10-minute-grace token rotation; if a keypair is ever adopted, key compromise handling must be designed in from day one (re-enrollment flow, dual-key trust window mirroring the current token grace window).
- **Identity = certificate, not key**: SHA-256 over DER bytes means any cert re-issue changes the ID. Pin public keys instead if this pattern is borrowed.
- **`InsecureSkipVerify` is defensible only with mandatory manual pinning on every path** — including accept paths and any future transport (relay, QUIC). Syncthing enforces this by funneling all connections through `handleConns`/`validateIdentity`; a borrowed design must have a single equivalent choke point.
- **Session tickets disabled** (`syncthing.go:267`) — forward-secrecy hygiene: no resumption across reconnects. TLS 1.3 ECDHE gives per-connection PFS regardless.
- **DoS surface**: connection-level policy checks happen *before* Hello (ignored/paused/limit/network) so hostile peers are dropped cheaply (`connectionCheckEarly`); Printelyx's API should similarly reject unauthenticated/unknown agents before any expensive work.

## 9. License notes

- Syncthing is **MPL-2.0** (verified in `LICENSE` at HEAD 76540b6). MPL-2.0 is file-level weak copyleft: source files taken into a proprietary codebase must remain MPL-licensed and their source available for that file; independent reimplementation of *concepts* (cert-hash identity, dial backoff, cooldown registries) is unencumbered.
- **We will not copy Syncthing source into Printelyx SaaS or PrintEXE.** All findings here are used to inform an independent design. If any Go/JS snippet were ever copied verbatim (e.g., the Luhn-32 encoding), that file would become MPL-2.0 — requires explicit legal review; default posture: no verbatim reuse, no snippets in proprietary code.
- This document quotes short (<10-line) excerpts for research commentary, which is standard fair use and does not import licensing obligations into Printelyx code.
