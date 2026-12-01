# Device Linking — Device State Machines

**Date:** 2026-12-01 · **Companion to:** `ARCHITECTURE.md` · This document is the normative transition contract — **implemented** (`DeviceLinkState`/`LinkingService` in PrintEXE `feat/device-linking`, merged @ `6fd6cc1e`). *(Renamed from `STATE-MACHINE.md` for cross-repo consistency; content unchanged.)*

## 1. PrintEXE authentication/linking state machine

One owner: `DeviceLinkState` coordinator. UI, navigation, and service starts are derived from these states — never from parallel booleans.

```
                                    ┌─────────────────────────────────────────┐
                                    │            (any state)                 │
                                    │  network/DNS/TLS fail or 5xx/timeout   │
                                    │  while a cloud op is in flight →       │
                                    │  Reconnecting (bounded backoff, jitter)│
                                    └─────────────────────────────────────────┘

  SignedOut ──sign-in submitted──▶ Authenticating
      ▲                                │
      │                      401 UNAUTHORIZED (login)
      │ sign-out (always allowed)      │
      │ clears session ONLY      ◀─────┘ (inline error, stay)
      │                                      │ success (session persisted)
      │                                      ▼
      │        SessionExpired ──refresh dead── AuthenticatedUnlinked
      │              ▲                         │        │
      │              │ access expiry w/        │        │ "Link this device"
      │              │ failed single-flight    │        ▼
      │              │ refresh (account        │   LinkingDevice
      │              │ routes only)            │        │
      └──────────────┘                         │        │ ├─ register 409 DEVICE_ALREADY_LINKED
                                               │        │ │   → confirm dialog → explicit re-link
                                               │        │ ├─ register 403 ENTITLEMENT_REQUIRED
                                               │        │ │   → explicit slot-free UI
                                               │        │ ├─ register 401 (session died mid-link)
                                               │        │ │   → SessionExpired (device token untouched)
      Linked ──heartbeat /agents/me 401────────┼────────┘ │ └─ success: token persisted → validated
        ▲  ▲                                   │          │      via GET /agents/me 200+enabled
        │  │                                   │          ▼
        │  │  network recovered /              │      Linked
        │  │  reconnect ok                     │        │ │
        │  └──────────── Reconnecting ─────────┘        │ │ unlink confirmed
        │                                               │ │ (server revoke FIRST)
        │  /agents/me or heartbeat 403 DEVICE_DISABLED  │ ▼
        │  ──▶ DeviceDisabled ─(admin re-enables)───────┘ AuthenticatedUnlinked
        │                                                           (local device credential
        │  401 DEVICE_TOKEN_INVALID                                 cleared only after server
        └──▶ DeviceRejected ─(explicit re-link)──▶ LinkingDevice    confirmed revocation)
```

### 1.1 Transition table (normative)

| # | From | Event | Guard / classification | To | Side effects |
|---|---|---|---|---|---|
| T1 | SignedOut | sign-in submitted | valid fields | Authenticating | — |
| T2 | Authenticating | login 200 | — | AuthenticatedUnlinked *or* Linked (if valid device token already stored) | persist session (merge; device token untouched); if device token present, validate via `/agents/me` first |
| T3 | Authenticating | login 401 `UNAUTHORIZED` | — | SignedOut | inline error; nothing persisted |
| T4 | Authenticating | login 429 / network / 5xx | transient | SignedOut | error with retry hint; credentials not attempted |
| T5 | AuthenticatedUnlinked | "Link this device" | machineId ensured | LinkingDevice | single-flight link start |
| T6 | LinkingDevice | register 200 + `/agents/me` 200 enabled | — | Linked | DPAPI-persist device token + agentId; start heartbeat/sync/Socket.IO |
| T7 | LinkingDevice | register 409 `DEVICE_ALREADY_LINKED` | same `(shopId, machineId)` enabled row | AuthenticatedUnlinked (+dialog) | offer explicit re-link (revoke old row → register) |
| T8 | LinkingDevice | register 403 `ENTITLEMENT_REQUIRED` | — | AuthenticatedUnlinked (+dialog) | explicit slot-free UI (list/disable offline rows) |
| T9 | LinkingDevice | register 401 (session expired mid-link) | refresh dead | SessionExpired | device token (if any) untouched |
| T10 | Linked | heartbeat/`/agents/me` 401 `DEVICE_TOKEN_INVALID` | **confirmed** rejection (not network) | DeviceRejected | stop device services; keep session + local queue |
| T11 | Linked | heartbeat/`/agents/me` 403 `DEVICE_DISABLED` | — | DeviceDisabled | stop device services; keep session + queue |
| T12 | Linked | Socket.IO `device:revoked`/`agent.revoked` for our agentId | — | DeviceRejected (verify with one `/agents/me` first) | same as T10 after verification |
| T13 | Linked | network/DNS/TLS failure or 5xx/timeout | transient | Reconnecting | bounded backoff (quadratic, jitter, cap 60 s); NO credential change |
| T14 | Reconnecting | any cloud op succeeds | — | Linked | backoff reset |
| T15 | Reconnecting | 401 `DEVICE_TOKEN_INVALID` on retry | confirmed | DeviceRejected | as T10 |
| T16 | Linked/AuthenticatedUnlinked | access-token 401 on account route + single-flight refresh fails `INVALID/REPLAYED/EXPIRED` | — | SessionExpired | clear session ONLY; device token + queue preserved |
| T17 | SessionExpired | fresh login 200 | — | Linked (if device token still valid via `/agents/me`) or AuthenticatedUnlinked | re-validate device token |
| T18 | any | sign-out | explicit user action | SignedOut | clear session; **preserve** device token, machineId, queue; UI notes "device still linked" |
| T19 | Linked | unlink confirmed | server revoke 200 first | AuthenticatedUnlinked | after server confirm: clear local device credential + agentId; keep machineId + queue |
| T20 | DeviceRejected | explicit re-link | user confirmed | LinkingDevice | as T5 (optionally revoke old row first when it still exists) |
| T21 | DeviceDisabled | admin re-enabled (detected via Reconnect) | `/agents/me` 200 enabled | Linked | resume services |
| T22 | DeviceDisabled/DeviceRejected | sign-out | — | SignedOut | as T18 (device token preserved for disabled case; for rejected, token is dead server-side but still preserved locally until explicit re-link/unlink — harmless) |

### 1.2 Classification rules (how events are classified before transition)

- **Confirmed auth rejection** = HTTP response *received* with status 401/403 AND a parseable error envelope with a known code. A connection reset, timeout, or truncated response is NEVER an auth verdict (T13, not T10/T11).
- 401 on **device** routes with code `DEVICE_TOKEN_INVALID` → device-verdict. 401 on **account** routes → try single-flight refresh exactly once, then T16.
- 429 + `Retry-After` → wait that duration; do not count toward backoff escalation.
- All backoff timers are cancellable (app shutdown, user action) and reset on success.

### 1.3 Startup resolution (maps §3 of ARCHITECTURE.md)

`init → [load DPAPI bundle] →` in parallel where possible:
- session? → validate/refresh → ok ⇒ `sessionValid`; dead ⇒ clear session (T16 semantics)
- device token? → `GET /agents/me` → 200+enabled ⇒ Linked (T2-style); 401 ⇒ DeviceRejected; 403 ⇒ DeviceDisabled; network ⇒ Linked(offline)/Reconnecting
- neither ⇒ SignedOut (fresh install) or AuthenticatedUnlinked (session only)
Local pipeline starts regardless; device cloud services only in Linked. First navigation target: Linked ⇒ Overview; AuthenticatedUnlinked ⇒ Overview **with Device Link tab badged**; SignedOut/SessionExpired ⇒ Login.

## 2. SaaS device lifecycle (server-side states, derived from `PrintAgent` row)

```
                register (account-authed, entitled)
                       │ creates row
                       ▼
                 ┌───────────┐   admin disable    ┌──────────┐
        ┌───────▶│  ENABLED  │───────────────────▶│ DISABLED │
        │        └─────┬─────┘◀── admin enable ───└────┬─────┘
        │              │                                 │
        │ heartbeat/   │ DELETE (unlink/revoke)          │ DELETE
        │ any authed   ▼                                 ▼
        │ call    ROW DELETED (token hash gone — every future
        └──────── call 401 DEVICE_TOKEN_INVALID; queued jobs requeued)
```

- **Presence is derived, never stored as truth**: `lastSeenAt` + graded tiers (fresh < ~45 s / stale < ~5 min / offline beyond) — persisted `isOnline` is a display cache only.
- `machineId` (new, additive, nullable): dedupe/re-link hint + audit; **never** a hard binding (missing/changed machineId must not brick authentication — the token remains the credential).
- Terminal row states are recorded in `AuditLog` (`device.registered`, `device.revoked`, `device.limit_disabled`, plus new `device.unlinked` via app).

## 3. Credential matrix (what survives which transition)

| Credential / data | T16 session dead | T10 device rejected | T18 sign-out | T19 unlink | app restart | crash |
|---|---|---|---|---|---|---|
| Account session (access+refresh) | **cleared** | kept | **cleared** | kept | kept (DPAPI) | kept |
| Device token | kept | kept (dead server-side) | **kept** | **cleared** (after server confirm) | kept | kept |
| machineId | kept | kept | kept | kept | kept | kept |
| Local queue + uncertain records | kept | kept | kept | **kept** | kept | kept (SQLite/WAL) |
| Printer config | kept | kept | kept | kept | kept | kept |
