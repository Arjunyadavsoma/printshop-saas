# ADR-001 — Device Identity Architecture for PrintEXE ↔ Printelyx Linking

**Status:** ACCEPTED — implemented, merged, and deployed (SaaS PR #23 @ `8ab9f19`, PrintEXE PR #4 @ `6fd6cc1e`, production verified 2026-12-01)
**Date:** 2026-12-01
**Sources:** `PHASE-0-BASELINE.md` (verified inventory) · `OPEN-SOURCE-RESEARCH.md` (six-project source study) · `ARCHITECTURE-COMPARISON.md` (option matrix) · `THREAT-MODEL.md` · incident `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`

## 1. Context

Printelyx operates a two-identity system: a SaaS (`printshop-saas`) serving shops/orders/payments and a Windows companion (PrintEXE) that prints cloud jobs on shop PCs. The 2026-12-01 production incident (device auth rejected `unknown token`; account-session restoration inconsistencies; a silent auto-repair path that minted replacement devices without consent) forced a full re-evaluation of how a shopkeeper's account login becomes a securely linked device. Requirements: ordinary-shopkeeper-usable, secure, automatic after explicit approval, revocable, and recoverable — without token copy-paste, manual machine IDs, or config editing in the normal journey.

## 2. Decision

### 2.1 Four identities, strictly separated

| Identity | Representation | Authority |
|---|---|---|
| **Account** (human) | email + password → JWT access (15 min) + single-use refresh (DB-backed rotation, `RefreshToken` table) | shop ownership, device enrollment approval, device management |
| **Device** (one PC) | 256-bit CSPRNG token, issued exactly once at registration; `v2:` peppered-HMAC hash at rest; DPAPI (CurrentUser) on the client; stable non-secret `machineId` GUID as dedupe/re-link hint | heartbeat, sync, job claims |
| **Device authorization** (server permission) | `PrintAgent` row state: enabled / disabled (`isEnabled`) / deleted (revoked) | SaaS-only; every device-authenticated call re-verifies |
| **Sync session** (connection) | authenticated REST + Socket.IO wake-up; presence derived from `lastSeenAt` (fresh/stale/offline tiers, server clock) | no operation trusts the session beyond its next server round-trip |

Enforced rules (binding, contract-tested): R1 account session never authenticates device traffic and vice versa; R2 each credential survives the other's death; R3 sign-out clears only the session, unlink revokes server-side **first**; R4 nothing auto-mints devices; R5 network failure is never an auth verdict.

### 2.2 Enrollment protocol (account-authorized registration — no challenge ceremony)

1. Shopkeeper signs into PrintEXE with their Printelyx email/password (`POST /auth/login`).
2. On the Device Link page, one explicit action: **Link this device**.
3. PrintEXE generates (once) and DPAPI-persists a `machineId` GUID; sends `POST /api/v1/agents/register { name, os, version, machineId, … }` with the **account** JWT.
4. SaaS verifies the session, resolves the shop **server-side** from the session (client-supplied shop identity ignored), enforces the device entitlement transactionally (pre-check + post-insert reconciliation), enforces `(shopId, machineId)` dedupe (409 `DEVICE_ALREADY_LINKED` when an enabled row exists), rate-limits per IP, and creates the row + audit `device.registered` in one transaction.
5. The plaintext device token is returned **exactly once**; PrintEXE pipes it TLS→DPAPI with no UI exposure.
6. PrintEXE validates the link via `GET /api/v1/agents/me` (device token); only a 200+enabled result transitions to Linked and starts heartbeat/sync/Socket.IO.

Replay/duplication defenses: registration requires a live account session (not a replayable artifact); machineId dedupe makes duplicate registration for the same PC a distinguished 409, not a silent second row; concurrent registration of the same machineId yields exactly one row (race-tested); the token itself is single-delivery and hash-stored. A challenge-signing ceremony was considered and rejected as redundant here — the account JWT already proves human authorization, and TLS already protects the issuance response; a challenge would only defend against an on-path attacker who has already defeated TLS (see §4, O5).

### 2.3 Authentication protocol

Every device call presents the token as Bearer over TLS; `withDeviceAuth` resolves the agent by peppered-HMAC hash lookup (constant-time comparisons; no enumeration oracle — unknown/deleted/rotated-away are indistinguishable). Rejections use stable codes: 401 `DEVICE_TOKEN_MISSING`/`DEVICE_TOKEN_INVALID`, 403 `DEVICE_DISABLED`, 403 `TOKEN_OVERLAP_READ_ONLY` (rotation grace), 500 `AUTH_CONFIGURATION_ERROR` (operator fault, never a client verdict). Revocation propagates on two independent paths: Socket.IO `device:revoked` push and self-discovery via heartbeat/`agents/me` 401.

### 2.4 Credential storage, rotation, revocation, recovery

- **Storage:** client DPAPI CurrentUser, atomic writes; server `v2:` HMAC-hash only; never logged (redactors both sides); never in any response after issuance.
- **Rotation:** `POST /companion/token/rotate` (device-token-authed) with a 10-minute overlap grace — old token read-only, new token authoritative; single-flight on the client. The dashboard also exposes per-device token rotation.
- **Revocation:** dashboard DELETE (owner-only, tenant-checked) or PrintEXE explicit Unlink → row delete + queued-job requeue + audit `device.revoked` + Socket.IO push. Disabled (`isEnabled:false`) is the soft form: 403 `DEVICE_DISABLED`, same credential recovers on re-enable.
- **Recovery:** every failure lands in a named state (`DEVICE-STATE-MACHINE.md` T1–T22): session death preserves the device credential; device rejection preserves the session and queue; network failure preserves everything and backs off; explicit re-link (revoke old row → register fresh) is user-confirmed and audited. Reinstalls/corrupted bundles re-enroll through the same explicit path; `machineId` persistence softens dedupe across re-links.

## 3. Backward compatibility

Additive only: `PrintAgent.machineId` nullable + index (ALTER-only migration + idempotent deploy guard `ensure-printagent-machineid.sql`); registration without `machineId` skips dedupe (legacy clients unchanged); heartbeat/`agents/me` responses are additive (old clients ignore new fields); the pairing-ticket flow is demoted to a labeled recovery path, not removed; the installed base (v0.0.318+ agents) keeps authenticating unchanged.

## 4. Rejected alternatives (full matrix: `ARCHITECTURE-COMPARISON.md`)

| Alternative | Rejection reason (summary) |
|---|---|
| File-based device keypairs (RustDesk-style) | Zero security gain over token+HMAC+DPAPI for every realistic threat; rotation breaks identity; installed base must re-enroll |
| Certificate-backed identity | All of the keypair costs plus expiry lifecycle; no gain inside TLS |
| mTLS | Incompatible with the serverless TLS-terminating edge; no additional coverage over TLS+bearer for this threat model |
| Challenge–response with stored secret | Same at-rest theft surface as the token; TLS already prevents wire replay; complexity without benefit |
| Short-lived device credentials as the sole mechanism | Renewal outage or clock skew unlinks healthy shop PCs; unacceptable reliability for shopkeepers |
| Hybrid two-tier (long-lived + short-lived) | Practical benefit already delivered by the rotation endpoint; second tier deferred until/unless TPM keys arrive (natural pairing, Tailscale-shaped) |

## 5. Consequences

- The normal journey contains **no** token copy-paste, no manual machine IDs, no config editing; the only user actions are sign-in and one explicit Link.
- Authorization changes (link/re-link/unlink/enable/disable) are all explicit, audited, and dashboard-visible.
- The deployment adds no new infrastructure, protocols, or dependencies.
- Residual risks accepted and documented (THREAT-MODEL §2): a compromised Windows user account can extract the DPAPI blob and use it elsewhere until revocation (identical for file-based keys); a compromised *account* can link a rogue device (inherent to account authority; mitigated by visibility + revoke).

## 6. Future trigger (the only sanctioned identity upgrade)

**TPM-backed / non-exportable CngKey device keys.** Only hardware-backed, non-exportable keys change the threat math (machine binding, blob exfiltration). Preconditions for revisiting: verified TPM availability across supported shop hardware, a TPM-less fallback that does not brick linking, additive enrollment alongside the token model, and a fleet migration plan. Until then, this ADR's token model is authoritative. A two-tier credential shape (Tailscale-style) would pair naturally with that upgrade.
