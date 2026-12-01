# Operations Runbook — Device Linking

**Date:** 2026-12-01 · Audience: (A) shopkeepers using PrintEXE, (B) Printelyx operators/admins, (C) engineers on incident.
**Grounding:** every procedure below maps to shipped, tested behavior (`API-CONTRACTS.md`, `DEVICE-STATE-MACHINE.md`, `IMPLEMENTATION-REPORT.md`). Anything not available is stated, not implied.

## A. Shopkeeper procedures (PrintEXE)

### A.1 Link this PC (first time)
1. Install PrintEXE and open it → **Login** screen.
2. Sign in with the **same email and password as the Printelyx website**.
3. The **Device Link** page opens. It shows your account, your shop, and this PC's name.
4. Click **Link this device**. The page shows live progress (registering → securing → verifying); no codes to copy, nothing to type.
5. **Connected** appears when the server has verified the device. From that moment heartbeat and synchronization run automatically.

### A.2 Every later launch
Nothing to do. The app restores your session and the device link independently and goes straight to the Overview. If the network is down it retries automatically with bounded backoff; your local queue keeps working.

### A.3 What the Device Link page can show, and what to do

| The app shows | Meaning | What to do |
|---|---|---|
| Connected (shop, device name, last heartbeat, sync status) | Healthy | Nothing |
| Reconnecting… | Network/server unreachable — **never** a sign your device was rejected | Wait; the app retries by itself. Check internet if it persists |
| Session expired | The account login expired and could not be refreshed. **Your device link and print queue are untouched** | Sign in again |
| Device rejected (`DEVICE_TOKEN_INVALID`) | The server no longer recognizes this device's credential (unlinked on the website, or replaced) | Use **Re-link** on the same page; your account session and local queue are preserved |
| Device paused / disabled (`DEVICE_DISABLED`) | An operator paused this device on the website | Contact support, or resume it from the website's device page. The same credential resumes working — no re-link needed |
| This PC is already linked (`DEVICE_ALREADY_LINKED`) | This machine already has an active link (e.g. after a reinstall) | Confirm **Re-link** (the old row is revoked, a fresh one is created) |
| Plan device limit reached (`ENTITLEMENT_REQUIRED`) | Your plan allows N device(s) and all slots are used | Free a slot on the website (Devices page → pause/revoke an offline device) or upgrade the plan |

### A.4 Unlink / move to a new PC
On the Device Link page: **Unlink** (confirmation names the device). The server revokes the device first; only then is the local credential cleared. Your account login, this PC's identity, and the local queue are preserved. On the new PC: sign in → Link this device.

### A.5 Sign out (≠ unlink)
Sign-out clears only the account login. The PC stays linked — the next person to sign in on this PC with the same account reconnects automatically. Use **Unlink** when you want the device gone.

## B. Operator procedures (SaaS dashboard, shop owner/admin)

### B.1 Device inventory
`/shop` → **Devices**: every linked PC with name, kind, app version, online/offline (graded presence: fresh/stale/offline from `lastSeenAt`), last seen, enabled state.

### B.2 Everyday operations
| Operation | How | Server effect |
|---|---|---|
| Rename | Devices → rename (PATCH `name`) | Display only; audit records previous + new name |
| Pause a device | Devices → pause (PATCH `isEnabled:false`) | Device gets 403 `DEVICE_DISABLED` on next call; its jobs stop being dispatched to it; **credential intact** — resuming restores it with no user action on the PC |
| Resume | Devices → resume (PATCH `isEnabled:true`) | PrintEXE's disabled-recovery watch detects it on next reconnect → back to Linked automatically |
| Revoke/unlink | Devices → revoke (DELETE) | Row deleted → every future call 401 `DEVICE_TOKEN_INVALID`; **queued jobs return to the queue** (`agentId` cleared) for another device; Socket.IO push + heartbeat self-discovery both fire; audit `device.revoked` |
| Rotate a device token | Devices → rotate token | New credential issued through the account-authed path (10-minute overlap grace) |
| Remote commands | Devices → commands (refresh_printers / pause / resume / test_print / diagnostics) | Existing command channel — unchanged by this program |

### B.3 Monitoring signals
- Admin analytics (`GET /api/v1/admin/analytics`) → `operations.devices`: total / enabled / online counts and `staleHeartbeatMs` (age of the oldest enabled device's heartbeat — the drift signal for the 90 s freshness window).
- Audit trail: `device.registered`, `device.revoked`, `device.limit_disabled`, rename events (old→new names), never token material.

## C. Engineer incident procedures

### C.1 Triage by client error code (stable contract — key on `code`, never message text)
| Code | Class | First response |
|---|---|---|
| `DEVICE_TOKEN_MISSING` / `DEVICE_TOKEN_INVALID` (401) | Device credential unknown: row deleted, pepper changed, or rotation past grace — deliberately indistinguishable | Check the shop's Devices page: is the device listed? If revoked → shopkeeper re-links. If **many** devices fail at once → suspect pepper/config (next row) |
| `DEVICE_DISABLED` (403) | Soft pause | Resume from dashboard; client recovers automatically |
| `TOKEN_OVERLAP_READ_ONLY` (403) | Client presenting the old token inside the rotation grace | Self-heals when rotation completes; if persistent, capture diagnostics and check for a stalled client version |
| `AUTH_CONFIGURATION_ERROR` (500) | **Server operator fault** (e.g. pepper missing) — never a client verdict | Fix server env; do NOT instruct shopkeepers to re-link (their credentials are fine) |
| `DEVICE_REFRESH_INVALID/_REPLAYED/_EXPIRED` (401) | Account session verdicts | One fresh login restores; REPLAYED specifically = lost a concurrent rotation race (client single-flight normally prevents it — check for an old client) |

### C.2 Pepper discipline (binding)
`DEVICE_TOKEN_PEPPER`: environment-only, never logged, never committed. **Changing it invalidates every non-rotated device hash** — it is a controlled fleet migration (rotate through `/companion/token/rotate` first; verify with `SELECT count(*) FROM "PrintAgent" WHERE "tokenHash" NOT LIKE 'v2:%'`), never a hotfix. Absent pepper in production fails boot with `AUTH_CONFIGURATION_ERROR` by design.

### C.3 Known-good checks
- Production health: `GET /api/v1/ready` → `ready:true` with database + storage healthy.
- New-code liveness: `GET /api/v1/agents/me` unauthenticated → 401 `DEVICE_TOKEN_MISSING` (proves the device-linking routes are deployed).
- CI gates on `main` (both repos): SaaS `CI` + `site-audit` + `Migration Integrity`; PrintEXE `windows-build` + `msi-validation` (installation matrix A–J + launch + metrics + MSI-log secret scan).

### C.4 Rollback
The feature merged as additive schema + routes: rolling back the application does not require touching data (`PrintAgent.machineId` is nullable; `ensure-printagent-machineid.sql` is idempotent). Client rollback: MSI upgrades are versioned; downgrades follow the standard installer path. **Never** "fix" an auth incident by rotating the pepper or mass-revoking devices (see C.2; destructive production actions require explicit authorization).

### C.5 Diagnostics to collect from an affected PC
PrintEXE → Diagnostics page / exported diagnostics bundle: account-session state, device-authorization state + stable error code, reachability/auth/registration as three independent facts, last heartbeat, last successful sync, app version, correlation ID. Contents are redacted by design (no tokens, no passwords, no document data).
