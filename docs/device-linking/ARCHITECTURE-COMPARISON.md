# Architecture Comparison — Device Identity Options

**Date:** 2026-12-01 · **Program:** Printelyx Device Linking (Phase 1 deliverable, consolidated post-merge)
**Question:** which device-identity and authentication architecture should back the account-login → explicit Device Link journey?
**Evidence base:** `OPEN-SOURCE-RESEARCH.md` (six projects studied at source level: MeshCentral, Syncthing, CUPS, NATS JetStream, Tailscale, RustDesk) · `PHASE-0-BASELINE.md` (verified inventory of both repositories) · `docs/engineering/OPEN_SOURCE_SYNC_RESEARCH.md` (transport/delivery layer).
**Decision record:** `ADR-001-DEVICE-IDENTITY.md` (ACCEPTED — bearer token + HMAC hash + DPAPI).

## 1. Options considered

| # | Option | What it means concretely | Precedent studied |
|---|---|---|---|
| O1 | **High-entropy bearer device token** (status quo, hardened) | 256-bit CSPRNG token issued once at enrollment; server stores peppered HMAC hash; client stores in DPAPI; presented as Bearer over TLS | MeshCentral (group-token variant), Printelyx pre-program |
| O2 | **Device-generated asymmetric keypair** (file-based) | Client generates keypair, registers public key, signs a server challenge per authentication (or per session) | RustDesk (Ed25519 + server-stored pubkey), Tailscale (node keys) |
| O3 | **Certificate-backed identity** | X.509 self-signed cert as the identity artifact; fingerprint or CA-chain verification | Syncthing (cert = DeviceID), MeshCentral (mutual TLS mesh) |
| O4 | **mTLS** (client-certificate TLS) | The device certificate authenticates the *transport* itself | MeshCentral's agent mesh |
| O5 | **Challenge–response over a long-lived secret** | Server sends nonce; client proves possession of a stored symmetric secret without sending it | Classic CHAP-style; not used verbatim by any studied project at this layer |
| O6 | **Short-lived device access credentials** (session-scoped, renewed) | Enrollment yields a renewable short-lived token (minutes–hours), renewed via a long-lived bootstrap credential | Tailscale's expiring node key over non-expiring machine key |
| O7 | **Hybrid enrollment + renewal** (O1 long-lived credential + O6 operational layer) | Bearer token for enrollment/renewal; short-lived tokens for routine traffic | Tailscale two-tier identity; NATS-style credential rotation |

## 2. Decision matrix

Criteria: **Sec** = security strength · **Cplx** = implementation/operational complexity · **Rel** = reliability/recovery behavior · **Effort** = effort to build *in these two repos* · **Win** = Windows/.NET fit · **Rot** = rotation story · **Rev** = revocation story · **Rec** = recovery story (lost/corrupted credential, reinstall, copied profile). Scale: ✅ good / ⚠️ mixed / ❌ poor.

| Option | Sec | Cplx | Rel | Effort | Win | Rot | Rev | Rec | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| **O1 Bearer token + HMAC-hash + DPAPI** | ✅ | ✅ low | ✅ | ✅ **already shipped** (pre-program) | ✅ (DPAPI built-in) | ✅ endpoint + 10-min overlap grace (shipped) | ✅ row delete → immediate 401 fleet-wide | ✅ explicit re-link; machineId dedupe hint | **CHOSEN** (see ADR-001) |
| O2 File-based keypair | ✅ parity with O1 for every realistic threat (research §3) | ⚠️ new crypto surface, key files, challenge protocol, migration for installed base | ⚠️ key file corruption = identity loss | ❌ new client+server protocol | ⚠️ CNG possible, but file-based variant is what was studied | ❌ identity change on rotation (Syncthing: renewal breaks DeviceID) | ✅ delete pubkey | ⚠️ clone/copy = working duplicate key (no machine binding) | **Rejected** — zero security gain, real cost |
| O2b **TPM / non-exportable CngKey keypair** | ✅ the only design with a genuine hardware-binding delta | ⚠️ TPM availability varies on shop PCs | ⚠️ TPM-less fallback needed regardless | ❌ | ⚠️ Windows 10+ usually, not guaranteed | ⚠️ | ✅ | ⚠️ | **Deferred — the only documented future trigger** (ADR-001 §7) |
| O3 Certificate identity | ✅ | ❌ cert lifecycle (expiry/renewal) + fingerprint UX | ⚠️ expiry bricks devices (Syncthing pins keys not certs for this reason) | ❌ | ⚠️ | ❌ renewal vs stability conflict | ✅ | ⚠️ | **Rejected** — all of O2's costs plus expiry management, no gain over O1 inside TLS |
| O4 mTLS | ✅ strongest transport binding | ❌ TLS-stack configuration per device; Vercel serverless edge terminates TLS — **not deployable** on the current SaaS host | ❌ | ❌ | ⚠️ | ⚠️ | ✅ | ❌ | **Rejected** — architecturally incompatible with the deployment platform; TLS + bearer already covers the threat model (S2) |
| O5 Challenge–response w/ stored secret | ⚠️ marginal (replay window shrinks, but secret-at-rest identical to O1) | ⚠️ per-request nonce plumbing both sides | ⚠️ extra round-trip per auth | ❌ | ✅ | ⚠️ same as O1 | ✅ | ✅ | **Rejected** — the secret still lives in DPAPI (same theft surface as O1); TLS already prevents wire replay; complexity buys ~nothing |
| O6 Short-lived device credentials only | ✅ limits exfil window | ❌ renewal dependency: any renewal outage fleet-bricks devices at token TTL | ❌ worst recovery story (clock skew, renewal storms) | ❌ | ✅ | ✅ by construction | ✅ | ❌ | **Rejected as sole mechanism** — a shop PC that misses renewal (closed overnight, DNS hiccup) would unlink itself; unacceptable for shopkeepers |
| O7 Hybrid (O1 + O6 layer) | ✅ | ⚠️ two credential layers to build, test, and operate | ⚠️ renewal still load-bearing | ❌ | ✅ | ✅ | ✅ | ⚠️ | **Rejected for now** — O1's rotation endpoint already provides the practical benefit (credential refresh without user involvement) without a second tier; revisit if/when TPM keys arrive (they pair naturally with a two-tier model — Tailscale's shape) |

## 3. Why the matrix resolves the way it does (threat-by-threat, from research §3)

For every threat that matters to a print-shop companion, O1 and O2 tie, and the remaining options lose on deployability or reliability:

| Threat | O1 (token+HMAC+DPAPI) | O2 (file keypair) | Delta |
|---|---|---|---|
| Remote sniffing/replay | HTTPS + hash-at-rest | same | tie |
| Local malware stealing the credential file | steals DPAPI blob (decryptable in-process, same user) | steals DPAPI'd key file — same capability | tie |
| Server DB leak | peppered HMAC hash harmless | pubkey harmless | tie |
| Exfiltration to another machine | token works until revoked/rotated | key file works — **no machine binding either** | tie (both weak; only TPM fixes this → O2b trigger) |
| Credential rotation | endpoint + 10-min overlap grace — **shipped** | identity change; rotation machinery must be rebuilt on top | **O1 wins** |
| Installed base (v0.0.318+ agents) | works unchanged | every device must re-enroll | **O1 wins** |

The decisive rows are rotation and migration cost, with security parity everywhere else — that is why ADR-001 keeps O1 and pins O2b (TPM) as the only justified future upgrade.

## 4. What the chosen architecture adopts from each studied system

The *identity layer* decision (O1) is only half the program; the lifecycle discipline around it was adopted per-project (details in `OPEN-SOURCE-RESEARCH.md` §2/§4):

| Source | Adopted into the shipped design |
|---|---|
| Tailscale | explicit client state machine (`DeviceLinkState`, 10 states); revocation dual-path (Socket.IO push + poll/heartbeat self-discovery); client kill-switch semantics on revocation; quadratic-jitter backoff w/ cap + 429 path; old-key continuity during rotation |
| RustDesk | provisioning gate (a device is nothing until the shopkeeper links it); machine fingerprint (machineId) bound at link for dedupe/re-link; registration hygiene (rate limits, audit, ≤2 s cadence class) |
| MeshCentral | classified rejection codes (never string-match messages); 4xx-auth never blindly retried; per-IP registration rate limits + device-count caps |
| Syncthing | graded presence tiers with 3× timeout margin (fresh/stale/offline); reconnect cooldown discipline |
| NATS JetStream | *negative* adoption — confirmed PostgreSQL + REST + Socket.IO wake-up suffices (conditions C-1..C-6 in the sync program); no broker, no new ingress |
| CUPS | *context only* — job-state discipline is owned by the sync/jobs program; linking consumes, does not alter, that state machine |
