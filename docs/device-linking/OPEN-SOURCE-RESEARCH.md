# Open-Source Research — Authenticated Device Linking

**Date:** 2026-12-01 · **Program:** Printelyx Device Linking (Phase 1) · *(Renamed from `OPEN-SOURCE-ARCHITECTURE-RESEARCH.md`; content unchanged. Decision-grade summary; option-level comparison lives in `ARCHITECTURE-COMPARISON.md`, licensing detail in `LICENSING-REVIEW.md`.)*
**Question answered:** how should a shopkeeper's account login become a securely linked Windows device — studied against six established open-source systems at the **enrollment / device-identity / authorization / lifecycle** layer (transport & job-delivery semantics were studied previously in `docs/engineering/OPEN_SOURCE_SYNC_RESEARCH.md` and are referenced, not repeated).

> **Method:** every project was inspected at actual source level (shallow clones + file/line citations), not from READMEs. Detailed per-project findings live in the engineering research notes; this document is the decision-grade summary.

## 1. Projects studied

| Project | License (verified) | Commit inspected | Focus taken |
|---|---|---|---|
| MeshCentral | Apache-2.0 | `0befd04` | Agent enrollment, server-side gates, rejection taxonomy, reconnect storms |
| Syncthing | MPL-2.0 | `76540b6` | Device identity (cert-based), trust model, **cost-benefit of keypairs vs tokens** |
| CUPS | Apache-2.0 | `cb30cf8` | Job state discipline, retry taxonomy, failure classification (context for lease model) |
| NATS JetStream | Apache-2.0 | `eb880ab` | Delivery semantics (verdict: PostgreSQL suffices — no broker) |
| Tailscale | BSD-3-Clause | `54a4feca` | **Device enrollment, two-tier identity, key lifecycle, explicit state machine, revocation** |
| RustDesk (client + server) | **AGPL-3.0** (both; `hbb_common` submodule has NO license file — treat as contaminated) | `e78e6ab` / `a04cdde` | Agent registration, machine binding, provisioning gate, two credential classes |

## 2. Comparison matrix (enrollment & device-identity layer)

| Project | Relevant design | Adoptable concepts | Concepts NOT suitable for Printelyx | Licensing | Implementation decision |
|---|---|---|---|---|---|
| **MeshCentral** | Installer-embedded group token + first-connect auto-register; server-side enrollment gates; cert-fingerprint identity | Per-IP registration rate limits + auto-block; device-count caps; **classified rejection codes** (BAD_TOKEN / AGENT_REVOKED / RATE_LIMITED counters); "hold, don't disconnect" on auth failure; flap counters; 4xx-never-retry triage | Static MeshID shared secret baked into installer (weaker than our single-use tickets); mutual-cert ceremony; remote-desktop multiplexing; multi-server federation | Apache-2.0, no code copied | **Adopt gates + taxonomy** (rate-limit register; keep stable error codes — already largely present) |
| **Syncthing** | Self-signed cert, SHA-256(cert)=DeviceID, TOFU + social verification, no rotation/revocation | Activity-derived liveness (traffic suppresses keepalives); two-tier ping/timeout margins (2–3.3×); reconnect cooldown + flapper demotion; per-address last-error telemetry | Cert-as-identity (renewal breaks ID — pin keys, not certs, if ever adopted); plain PEM key on disk (weaker than our DPAPI); no revocation; 20-year keys | MPL-2.0, no code copied | **DO NOT adopt file-based device keypairs** — the explicit threat-by-threat cost-benefit (below) shows zero gain over our DPAPI'd CSPRNG token + HMAC-hash for every realistic threat, at real rotation/migration cost. Revisit only for **TPM/non-exportable CngKey** (attestation-grade) or if delivery leaves TLS sessions |
| **CUPS** | Single-transition chokepoint (`cupsdSetJobState`), exit-code contract, retry-limit + dead-letter, kill-vs-fail distinction | Closed enum of agent receipt outcomes with server-side classifier; every attempt counts (no `RETRY_CURRENT`-style bypass); queue-stop gates claims on unhealthy printers; reasons arrays for observability | IPP stack, filters/spool files, in-memory arrays, blind requeue of killed jobs (forbidden for us: physical media) | Apache-2.0, semantics only | **Adopt discipline** (already the shape of our lease/claim work); linking phase only consumes the existing state machine |
| **NATS JetStream** | Durable streams, pull consumers, acks, redelivery, DLQ | The *semantics*: explicit ack, visibility timeout, max-deliver, backoff — all expressible in PostgreSQL (conditional UPDATEs, `FOR UPDATE SKIP LOCKED`, DB-clock predicates) | The broker itself: ~40k LOC of machinery whose semantic core is 4 columns + 2 SQL statements; not deployable on Vercel; new ingress/auth surface | Apache-2.0, semantics only | **Confirmed: no broker.** PostgreSQL + REST + Socket.IO wake-up remains the delivery substrate (conditions C-1..C-6 tracked in the sync program) |
| **Tailscale** | Device self-generates keys; human approves out-of-band (browser URL + long-poll); two-tier identity (non-expiring machine key + expiring node key); explicit client state machine; revocation = pushed delta + 404-on-poll; client kill-switch | **The explicit state machine** (`NeedsLogin/NeedsMachineAuth/Running/…` — kills ad-hoc boolean UI); pending-approval as first-class; old-key continuity proof on rotation; push-delta revocation **plus** poll-path self-discovery; client kill-switch on removal (stop claiming, clear credential); quadratic-jitter backoff (cap ~30–60 s) + Retry-After path; auth-URL freshness windows | Noise/WireGuard channel (TLS already ours); DERP/NAT traversal; tailnet lock; packet-filter ACL computation; per-OS-user profiles | BSD-3-Clause, no code copied | **Adopt: state machine, revocation dual-path, kill-switch, backoff, rotation-continuity audit.** Browser-approved linking NOT needed — our users are already authenticated inside PrintEXE (email/password), which is the stronger form of Tailscale's out-of-band human auth |
| **RustDesk** | Ed25519 keypair per device; server stores pubkey; machine-GUID binding at registration; explicit provisioning gate (`NOT_DEPLOYED`); 15 s register / 30 s offline cadence; server-pushed keepalive; two credential classes (device key = identity, password = authorization); loud mismatch UX; registration hygiene (≤2/6 s, IP-change tracking, audit) | **Provisioning gate semantics** (a device is nothing until the shopkeeper links it — throttled "awaiting link" retries); machine fingerprint bound at link time (clone/stolen-key detection); registration hygiene (rate limits, audit every claim); heartbeat cadence + server-tunable interval; visible fingerprint in the linking confirmation; DB shape `peer(guid, id UNIQUE, uuid, pk, status, created_at)` | MAC-derived IDs; **plaintext private key in TOML** (strictly worse than DPAPI — do not regress); ID churn on mismatch (in account-scoped systems: revoke & relink, never silently re-mint); P2P punching/relay | **AGPL-3.0 — zero code copy, ever**; architectural inspiration only; findings notes stay out of product repos | **Adopt: machine identity column + provisioning gate + hygiene.** Keypair upgrade path noted but NOT taken now (Syncthing analysis: file-based keys gain nothing; would revisit only as TPM-bound) |

## 3. The keypair question — settled

The one cross-project disagreement (Tailscale/RustDesk use keypairs; MeshCentral certs; Syncthing certs; we use tokens) was resolved by the Syncthing cost-benefit analysis, threat by threat:

| Threat | Token + HMAC + DPAPI (ours) | File-based keypair | Winner |
|---|---|---|---|
| Remote sniffing/replay | HTTPS + hash-at-rest | Same | tie |
| Local malware stealing the credential file | steals DPAPI blob | steals DPAPI'd key file — same capability | tie |
| DB leak | HMAC hash harmless | pubkey harmless | tie |
| Exfiltration to another machine | token works until rotation | key file works — no machine binding | tie (both weak) |
| Rotation | endpoint + 10-min grace (cheap, shipped) | identity change; must rebuild rotation on top | **token wins** |
| Hardware-bound (TPM/CngKey non-exportable) | n/a | the *only* design with a genuine delta | keypair wins — **future trigger, not now** |

**Decision:** keep the 256-bit CSPRNG token, `v2:` HMAC-hash at rest, DPAPI on device. Document the TPM path as the only justified future upgrade. This is also the cheapest decision for the installed base (v0.0.318+ agents keep working unchanged).

## 4. Synthesis — the Printelyx linking architecture that falls out

1. **Account login is the front door; linking is an explicit, account-authorized action.** No pairing codes, no token copy-paste in the normal journey (Tailscale's "human approves out-of-band", simplified: the human is *already* authenticated in-app).
2. **A device is nothing until linked** (RustDesk provisioning gate): pre-link heartbeats don't exist; unlinked = local-only mode.
3. **Machine identity accompanies registration** (RustDesk `uuid` pattern, softened): a client-generated stable GUID, DPAPI-persisted, sent at register/heartbeat — used for *dedupe hints, re-link recognition, and audit*, never as a hard binding (reinstalls must not brick linking).
4. **One explicit state machine drives the PrintEXE UI** (Tailscale `ipn.State`): `SignedOut → Authenticating → AuthenticatedUnlinked → LinkingDevice → Linked`, with `Reconnecting`, `SessionExpired`, `DeviceRejected`, `DeviceDisabled`, `NetworkUnavailable` as orthogonal recovery states — replacing today's implicit booleans.
5. **Revocation propagates on two paths** (Tailscale): Socket.IO push (`device:revoked`, already emitted) **and** heartbeat/auth rejection with stable codes (`DEVICE_TOKEN_INVALID`, `DEVICE_DISABLED`) so offline devices self-disable on next contact. Client kill-switch: stop heartbeat/claims, clear the device credential, preserve account session + local queue, show Device Link page with recovery.
6. **Reconnect uses quadratic-jitter backoff, cap 30–60 s, separate 429/Retry-After handling** (Tailscale `util/backoff`); **4xx-auth is never retried blindly** (MeshCentral triage); network failures never mint new identities.
7. **Registration hygiene** (RustDesk + MeshCentral): per-IP/per-account rate limits, success audit event, entitlement transactionally enforced (already shipped), machine-identity dedupe.
8. **No new infrastructure** (NATS verdict): PostgreSQL + REST (authoritative) + Socket.IO (wake-up) + local persistent queue — exactly the existing substrate, now fronted by a coherent identity/linking layer.

## 5. License compliance record

- No code, configuration, or substantive snippets from any studied project enter Printelyx repositories. All adoption is at the architecture/semantics level.
- **RustDesk is AGPL-3.0 (both repos; `hbb_common` unlicensed submodule treated as AGPL):** its patterns (provisioning gate, machine binding, hygiene) are reimplemented from the architectural description in our own expression. The detailed RustDesk research notes remain in the research workspace, NOT in product repos.
- MeshCentral/CUPS/NATS (Apache-2.0) and Tailscale (BSD-3) would permit attributed reuse, but the implementations are platform-mismatched; independent reimplementation triggers no obligations.
- If design docs quote a mechanism, cite as e.g. "concept from tailscale/tailscale (BSD-3-Clause) `util/backoff`".

## 6. Full per-project findings

Detailed source-cited research (file paths, symbols, line numbers, per-question answers) lives in the engineering research workspace (`research/findings/phase1/{meshcentral,syncthing,cups,nats-jetstream,tailscale,rustdesk}.md`), summarized above. The four prior projects' sync-layer conclusions are additionally reflected in `docs/engineering/OPEN_SOURCE_SYNC_RESEARCH.md` and `docs/engineering/DEVICE_SYNC_ARCHITECTURE.md` (unchanged by this program).
