# Device Linking — API Contracts

**Date:** 2026-12-01 · **Companion to:** `ARCHITECTURE.md`, `DEVICE-STATE-MACHINE.md` · Normative contract — **implemented and shipped** (SaaS PR #23 @ `8ab9f19`; PrintEXE PR #4 @ `6fd6cc1e`).
Envelope: every response is `{ success: boolean, data?: …, error?: { code, message } }` (existing `ok()/fail()` helpers — unchanged).

## 1. Endpoint inventory (after this program)

| # | Operation | Route | Auth | Status |
|---|---|---|---|---|
| 1 | Account login | `POST /api/v1/auth/login` | none (rate-limited) | **existing, reused** |
| 2 | Account refresh | `POST /api/v1/auth/refresh` | refresh token (single-use) | **existing, reused** |
| 3 | Account logout | `POST /api/v1/auth/logout` | account | **existing, reused** |
| 4 | Device registration (link) | `POST /api/v1/agents/register` | **account** | **existing, extended** (§2) |
| 5 | Current-device status | `GET /api/v1/agents/me` | **device token** | **NEW** (§3) |
| 6 | Device heartbeat | `POST /api/v1/agents/heartbeat` | device token | **existing, reused** |
| 7 | Socket.IO token exchange | `POST /api/v1/agents/token` | device token | **existing, reused** |
| 8 | Token rotation | `POST /api/v1/companion/token/rotate` | device token | **existing, reused** (recovery path) |
| 9 | Device list (dashboard) | `GET /api/v1/shops/me/devices` | account | **existing, reused** |
| 10 | Revoke/unlink | `DELETE /api/v1/agents/[id]` | account (owner, tenant-checked) | **existing, reused** — PrintEXE unlink target |
| 11 | Legacy pairing (recovery) | `POST /api/v1/companion/pairing/begin`, `POST /api/v1/companion/pair` | account / ticket | **existing, demoted to recovery path** |

No duplicate endpoints are created. Routes 4/5 are the only SaaS changes of this program.

## 2. `POST /api/v1/agents/register` (extended — Phase 2)

**Request** (account JWT in `Authorization: Bearer`):
```jsonc
{
  "name": "SHOP-FRONT-PC",            // required, 1..120 (pre-filled with MachineName by PrintEXE)
  "os": "win32",                      // optional
  "version": "1.0.3",                 // optional (app version)
  "printerName": "HP LaserJet",       // optional
  "kind": "PC",                       // optional, default PC (MOBILE = Android app — unchanged)
  "platform": "windows",              // optional
  "machineId": "b0f4…"                // NEW optional, client-generated stable GUID (non-secret, dedupe hint)
}
```

**Processing contract (server, in order):**
1. `withAuth` verifies the account session; shop resolved server-side via `repos.shops.getByOwner(principal.userId)` — client-supplied shop identity is ignored.
2. Entitlement: existing pre-check + post-insert reconciliation (unchanged).
3. **Machine dedupe (new):** if an **enabled** `PrintAgent` row exists with the same `(shopId, machineId)` → `409 DEVICE_ALREADY_LINKED` with `data: { existingAgentId, existingName, lastSeenAt }` (no new row created). Missing/absent machineId skips dedupe (legacy clients unaffected).
4. Token: 32-byte CSPRNG hex; store `v2:` HMAC hash only (unchanged); return plaintext exactly once.
5. **Single transaction** for: agent row create (incl. `machineId`), metadata update, and the **new success audit event** `device.registered` (`{ deviceName, machineId, kind }` — never token material).
6. Registration rate limits: per-account (e.g. 10/hour) and per-IP (e.g. 20/hour) — values enforced via existing rate-limit helper.

**Responses**
- `200 data: { agentId, deviceToken, shopId, shopName, kind, warning }` — token shown **nowhere in any UI**; PrintEXE pipes it straight to DPAPI.
- `403 ENTITLEMENT_REQUIRED` (limit; message names blocking device)
- `409 DEVICE_ALREADY_LINKED` (new; data carries existing row so the client can offer explicit re-link)
- `401 UNAUTHORIZED` (dead session — client refreshes once, then State D)
- `429 RATE_LIMITED`

**Backward compatibility:** old fields kept; old PrintEXE versions (ticket flow) untouched; `agents/register` response shape is additive-only.

## 3. `GET /api/v1/agents/me` (new — Phase 2)

**Auth:** device token (`withDeviceAuth`). **Purpose:** linking validation (Phase 3), startup validation, Refresh-connection action, revocation self-discovery.

**200 `data`:**
```jsonc
{
  "agentId": "uuid",
  "name": "SHOP-FRONT-PC",
  "kind": "PC",
  "machineId": "b0f4…",              // nullable
  "shopId": "uuid",
  "shopName": "Print Point",
  "isEnabled": true,
  "presence": "fresh",               // fresh | stale | offline (derived from lastSeenAt, server clock)
  "lastSeenAt": "2026-12-01T14:03:11Z",
  "registeredAt": "2026-11-20T09:12:45Z",
  "appVersion": "1.0.3",
  "os": "win32"
}
```
**Errors:** `401 DEVICE_TOKEN_INVALID` / `403 DEVICE_DISABLED` (existing codes — this endpoint is *the* reliable revocation path when Socket.IO is down). **Never returned:** token hashes, pepper, other shops' data. (A device reading another shop's agent is impossible — identity comes from the token hash lookup itself.)

## 4. Unlink call from PrintEXE (Phase 3/4 usage of existing route 10)

`DELETE /api/v1/agents/{agentId}` with the **account** JWT. Server: tenant check (agent must belong to the caller's shop), queued-job requeue, `DeviceCommand` cleanup, row delete, audit `device.revoked`, Socket.IO `device:revoked` emit. PrintEXE clears the local device credential **only after 200/204** (or documented safe-recovery, Phase 4). Response `data: { revokedAgentId }`.

## 5. Error-code contract (consolidated, stable — clients key on `code`, never message text)

| Code | HTTP | Meaning | Client action (STATE-MACHINE ref) |
|---|---|---|---|
| `UNAUTHORIZED` | 401 | bad account credentials / dead access token | login error / single-flight refresh (T3/T16) |
| `DEVICE_REFRESH_INVALID` / `_REPLAYED` / `_EXPIRED` | 401 | refresh rotation outcome (existing) | clear session only → State D (T16) |
| `DEVICE_TOKEN_MISSING` / `DEVICE_TOKEN_INVALID` | 401 | device credential unknown/revoked/rotated-away | State E rejected (T10) |
| `DEVICE_DISABLED` | 403 | admin-disabled device | State E disabled (T11) |
| `DEVICE_ALREADY_LINKED` | 409 | this machine (machineId) already has an enabled row | explicit re-link offer (T7) |
| `ENTITLEMENT_REQUIRED` | 403 | device-plan limit | explicit slot-free UI (T8) |
| `AUTH_CONFIGURATION_ERROR` | 500 | server pepper/config broken (operator issue) | "backend misconfigured" surface, bounded retry |
| `RATE_LIMITED` | 429 | rate limit (honor `Retry-After`) | wait, no backoff escalation |
| `VALIDATION_ERROR` | 400 | malformed request | inline field errors |

## 6. PrintEXE ↔ SaaS call map (which state issues which calls)

| Client action | Calls (in order) |
|---|---|
| Sign in | `auth/login` → (device token?) `agents/me` → heartbeat |
| Link this device | `agents/register` (account) → DPAPI persist → `agents/me` (validate) → heartbeat |
| Re-link (confirmed) | `agents/[oldId]` DELETE (account) → `agents/register` → persist → `agents/me` |
| Startup | `auth/refresh` (if expired) → `agents/me` → heartbeat |
| Refresh connection | `agents/me` → heartbeat |
| Unlink (confirmed) | `agents/[id]` DELETE (account) → clear local device credential |
| Heartbeat tick | `agents/heartbeat` (existing contract: presence + `syncHint`) |

## 7. Contract tests (Phase 6 fixtures derive from this table)

- register: unauthenticated, invalid session, revoked session, cross-shop attempt (forged shopId ignored), entitlement 1st-device-free, entitlement exceeded, **machineId dedupe → 409**, duplicate concurrent register (same machineId) → exactly one row, token returned once + never in any subsequent response or log, audit rows written.
- agents/me: valid token, revoked token (row deleted), disabled, grace-window previous token, unknown token; response contains no hash/pepper/secret.
- unlink: non-owner attempt → 404/403; queued jobs requeued; `printing` jobs untouched; audit written; Socket.IO event emitted.
- refresh matrix: valid rotation, replay, expiry, cross-instance (two sequential calls with same token).
