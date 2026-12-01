# Device Linking — Architecture

**Date:** 2026-12-01 · **Status:** SHIPPED (Phases 2–6 merged via PR #23 @ `8ab9f19`; see `IMPLEMENTATION-REPORT.md`) · **Predecessors:** `PHASE-0-BASELINE.md`, `OPEN-SOURCE-RESEARCH.md` (renamed from `OPEN-SOURCE-ARCHITECTURE-RESEARCH.md`)

## 1. Principle

A shopkeeper signs into PrintEXE with the **same account email and password used on Printelyx**. After login, a dedicated **Device Link** section lets them explicitly link this Windows PC to their shop. Linking is an *account-authorized registration* — the exact operation `POST /api/v1/agents/register` already performs — surfaced as an explicit, confirmed UI action instead of a pairing-code handoff or a silent auto-repair.

Two-identity model (unchanged, now load-bearing):

```
Human identity (account)                    Device identity (per PC)
──────────────────────────                  ─────────────────────────
email + password                            256-bit CSPRNG token (server-issued)
JWT access (15 min) + single-use refresh    long-lived, no auto-expiry
shop ownership, permissions, shop select    heartbeat, sync, job claim
revocable independently (logout)            revocable independently (unlink/revoke)
        │                                            ▲
        │  authorizes, ONCE, at link time            │ proves, every request
        └────────────── POST /agents/register ───────┘
                        (returns token exactly once)
```

Rules (enforced by design, not convention):
- R1 The account session **never** authenticates device traffic; the device token **never** authenticates account routes.
- R2 A dead account session does not invalidate the device credential; a rejected device token does not sign the account out.
- R3 Sign-out clears the account session **and preserves** the device credential. Unlink revokes server-side **first**, then clears the local device credential.
- R4 Nothing auto-mints replacement devices: linking, re-linking, and slot-freeing (disabling stale rows) are explicit, user-confirmed actions.
- R5 A network outage is never an authentication verdict — credentials are preserved and retried with bounded backoff.

## 2. First-time linking (target journey)

```mermaid
sequenceDiagram
    participant U as Shopkeeper
    participant App as PrintEXE
    participant SaaS as printelyx.cc.cd

    U->>App: launch
    App->>App: init DB, logging (redaction), restore credentials (none)
    App-->>U: Login screen (email + password primary)
    U->>App: enter email + password
    App->>SaaS: POST /api/v1/auth/login
    SaaS-->>App: { accessToken, refreshToken, user, shop }
    App->>App: DPAPI-persist session (merge; device token untouched)
    App-->>U: App shell + Device Link tab (State A — unlinked)

    U->>App: "Link this device" (device name pre-filled = MachineName)
    App->>App: generate machineId (once, persist DPAPI)
    App->>SaaS: POST /api/v1/agents/register<br/>{ name, os, version, machineId }  (account JWT)
    SaaS->>SaaS: verify session → resolve shop (owner) → entitlement (transactional)
    SaaS->>SaaS: audit device.registered
    SaaS-->>App: { agentId, deviceToken (once), shopId, shopName }
    App->>App: DPAPI-persist device token + agentId + machineId
    App->>SaaS: GET /api/v1/agents/me  (device token)
    SaaS-->>App: { agentId, shop, enabled, lastSeenAt, ... }
    App->>App: state = Linked; start heartbeat + sync + Socket.IO
    App-->>U: Device Link (State C — linked): shop, device name/ID, connection state
```

Notes:
- **No token is ever shown to the user.** It transits TLS → DPAPI in one motion.
- If the account hits the device entitlement limit, SaaS returns `ENTITLEMENT_REQUIRED` (403) with a message naming the blocking device; the UI offers the *explicit* "free a slot" action (list + disable offline rows — the old silent auto-repair sweep, now user-driven).
- Multi-shop accounts: not in the data model today (`User.shopId` single FK). The register route resolves the owner's shop server-side; a shop picker renders only if a multi-shop model is ever introduced.

## 3. Returning user (startup sequence)

```mermaid
sequenceDiagram
    participant App as PrintEXE
    participant SaaS as printelyx.cc.cd

    App->>App: init DB + logging; window shows immediately
    App->>App: DPAPI-load { Session?, DeviceToken?, machineId? }
    alt session present
        App->>SaaS: (if access expired) POST /auth/refresh  [single-flight]
        alt refresh ok
            App->>App: session valid
        else confirmed 401 (INVALID/REPLAYED/EXPIRED)
            App->>App: clear session ONLY (device token preserved); state = SessionExpired → Login
        end
    end
    alt device token present
        App->>SaaS: GET /api/v1/agents/me  (device token)
        alt 200 + enabled
            App->>App: state = Linked → start device services
        else 401 DEVICE_TOKEN_INVALID
            App->>App: keep session + queue; state = DeviceRejected → Device Link page (recovery)
        else 403 DEVICE_DISABLED
            App->>App: state = DeviceDisabled → Device Link page (admin recovery text)
        else network/5xx/timeout
            App->>App: state = Linked(offline) / Reconnecting — bounded backoff; NO credential changes
        end
    end
    App->>App: start local pipeline (local queue runs regardless)
```

Ordering: local pipeline may start before cloud verdicts (local queue is shop-local authority); device cloud services (heartbeat/poll/Socket.IO) start **only** in Linked state. The app is never blocked indefinitely on an unreachable backend.

## 4. PrintEXE authentication state machine

Single owner: a new `DeviceLinkState` coordinator (see `DEVICE-STATE-MACHINE.md` for the full transition table). States:

`SignedOut · Authenticating · AuthenticatedUnlinked · LinkingDevice · Linked · Reconnecting · SessionExpired · DeviceRejected · DeviceDisabled · NetworkUnavailable`

Derived, not stored: heartbeat/sync/last-error surfaces feed the Device Link page's status fields (§6).

## 5. Component responsibilities

### 5.1 SaaS (Phases 2, 5, 8)
| Component | Change |
|---|---|
| `POST /api/v1/agents/register` | Harden: accept `machineId` (stable client GUID); single transaction (create + metadata + audit); success `AuditLog` (`device.registered`); keep entitlement pre-check + post-insert reconciliation; keep return-once token. Machine-dedupe: if an **enabled** row for the same `(shopId, machineId)` exists, return the existing linkage state as a distinguished error (`DEVICE_ALREADY_LINKED`) instead of silently minting a second row — the client then offers explicit "re-link this PC" (revoke old row + register new) as a confirmed action |
| `GET /api/v1/agents/me` **(new)** | Device-token-authed status: `{ agentId, name, shopId, shopName, isEnabled, isOnline(server view), lastSeenAt, machineId, registeredAt, appVersion }` — non-secret only; the "validate device identity" call for linking and startup |
| `DELETE /api/v1/agents/[id]` / `shops/me/devices/[deviceId]` | Unchanged semantics (revoke = row delete + job requeue + audit); used by PrintEXE's explicit Unlink |
| `POST /api/v1/agents/heartbeat` | Unchanged; already returns `syncHint`. Offline devices discover revocation here (`DEVICE_TOKEN_INVALID`) |
| Socket.IO | `device:revoked` / `agent.revoked` push on unlink (existing emission) — the fast path; heartbeat is the reliable path |
| PrintAgent schema | Additive columns: `machineId String?` (indexed with shopId), keep everything else. No destructive migration |
| Rate limits | Registration: per-account + per-IP bounds (MeshCentral/RustDesk hygiene) |

### 5.2 PrintEXE (Phases 3, 4, 5)
| Component | Change |
|---|---|
| `LoginView` / `LoginViewModel` | Email + password becomes the **primary** journey (branding, password visibility toggle, inline errors, loading state). Pairing-code / token-paste moves behind an "Advanced: pair with a code" expander (recovery path, explicitly labeled) |
| `DeviceLinkView` / `DeviceLinkViewModel` **(new)** | States A–E (§6); actions: Link this device, Refresh connection, Reconnect, Unlink (confirm dialog), Sign out; shows shop, account email, device name/ID, machineId short form, credential status, last heartbeat, last sync, app version, OS |
| `DeviceLinkState` coordinator **(new)** | The one owner of the §4 state machine; replaces implicit `devicePaired`/`sessionRestored` booleans in `App.xaml.cs`; all navigation + service-start decisions read from it |
| `LinkingService` **(new)** | Single-flight link orchestration: ensure machineId → register (account JWT) → persist (DPAPI, atomic) → validate via `/agents/me` → transition to Linked. Also the explicit re-link and unlink flows (unlink: server revoke → clear local device credential only on success) |
| `App.xaml.cs` startup | Rewritten restore sequence per §3; **remove `TryAutoRepairPairingAsync` silent invocation** — its logic (slot sweep + register + validate) moves into `LinkingService` behind the explicit Link/Re-link buttons |
| Credential store | `StoredCredentials` gains `MachineId` (client GUID) + `AgentId`; DPAPI bundle unchanged in format otherwise (v0.5 file continues to load; new fields are additive-nullable) |
| Backoff/reconnect | Quadratic + full jitter, cap 60 s; separate 429/Retry-After path; 4xx-auth never blind-retried (MeshCentral triage, Tailscale backoff) |

### 5.3 Explicitly unchanged
Sync substrate (`SyncEngine`, SyncEvent cursor, shop-snapshot), job claim/lease/claimVersion protocol, printing pipeline (SumatraPDF/GDI, SHA-256-before-spool, uncertain-outcome states), SQLCipher queue, updater, tray. This program only changes **how identity and linking are established**, not how work flows.

## 6. Device Link page — states (UX contract)

| State | Shown | Actions |
|---|---|---|
| **A — Account signed in, device not linked** | account email, shop name, device name (editable pre-fill), short explainer | **Link this device**; Advanced: pair with a code |
| **B — Linking** | progress (register → persist → validate), cancellable | (safe cancel before persistence) |
| **C — Linked** | linked badge, shop, device ID + machineId short, last heartbeat, last sync, connection state, app/OS info | Refresh connection; Reconnect; Unlink (confirm); Sign out |
| **D — Authentication required** | "session expired", device credential preserved note | Sign in again |
| **E — Device rejected / disabled** | exact server reason (`DEVICE_TOKEN_INVALID` vs `DEVICE_DISABLED`), recovery instructions | Reconnect (if transient); re-link flow (explicit); admin contact text |

Sign-out (from anywhere): clears session, preserves device token + queue; app returns to Login with "device still linked" note. Unlink: confirmation dialog naming the device; server revoke first; local device credential cleared only after server confirms (or documented safe-recovery when unreachable and revocation is provably queued server-side — Phase 4 defines this).

## 7. Error handling contract (client classification of server responses)

| Condition | Server signal | Client behavior |
|---|---|---|
| Invalid account credentials | 401 `UNAUTHORIZED` (login) | inline login error; no retry loop |
| Access expired | 401 on account route | single-flight refresh; retry once |
| Refresh dead | 401 `DEVICE_REFRESH_INVALID/REPLAYED/EXPIRED` | clear session only → State D |
| Device token rejected | 401 `DEVICE_TOKEN_INVALID` | keep session+queue → State E (rejected) |
| Device disabled | 403 `DEVICE_DISABLED` | State E (disabled) — no auto-enable |
| Entitlement exceeded | 403 `ENTITLEMENT_REQUIRED` | explicit slot-freeing UI (list offline rows, disable chosen) |
| Already linked (this machine) | 409 `DEVICE_ALREADY_LINKED` (new) | explicit re-link offer (revoke old + link) |
| Network / DNS / TLS / timeout | exception | preserve everything → Reconnecting (bounded backoff) |
| 429 | 429 (+Retry-After) | honor Retry-After, then backoff |
| 5xx | 500-class | bounded backoff; never a credential verdict |

## 8. Security properties preserved/added

- Server never stores plaintext device tokens (v2 HMAC + pepper, unchanged); token returned exactly once; DPAPI at rest; redaction in logs (existing `DeviceTokenRedactor`, extended to machineId is NOT needed — machineId is non-secret by design, it is a dedupe hint only).
- Registration requires a verified account session; shop resolved server-side from the session (client-supplied shop IDs are ignored).
- Unlink/re-link/slot-sweep are explicit, confirmed, audit-logged actions.
- Local queue and uncertain execution records survive every state transition (R5, §1).
- Threat-model details: `THREAT-MODEL.md`.

## 9. Out of scope (recorded, not forgotten)

- TPM/non-exportable-CngKey device keys (future trigger per research §3).
- Multi-shop accounts (schema is 1:1 today).
- Android companion linking (`kind: MOBILE` model exists; same SaaS endpoints already serve it — this program's PrintEXE UI work is Windows-only).
- Physical-printing safety (owned by the existing sync/jobs program; nothing here weakens it).
