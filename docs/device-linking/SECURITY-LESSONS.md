# Security Lessons — Device Linking Program

**Date:** 2026-12-01 · Distilled from (a) source-level study of six open-source systems (`OPEN-SOURCE-RESEARCH.md`) and (b) the production incident of 2026-12-01 (`docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`, classified in `PHASE-0-BASELINE.md` §5).
Each lesson names the concrete mechanism now enforcing it in the shipped code.

## 1. Lessons from the studied systems

| # | Lesson (source) | Mechanism in Printelyx |
|---|---|---|
| L1 | **Classify rejections; never let clients string-match or guess** (MeshCentral: BAD_TOKEN / AGENT_REVOKED / RATE_LIMITED counters) | Stable error-code contract (`API-CONTRACTS.md` §5): `DEVICE_TOKEN_MISSING`/`DEVICE_TOKEN_INVALID`/`DEVICE_DISABLED`/`DEVICE_REFRESH_INVALID`/`_REPLAYED`/`_EXPIRED`/`DEVICE_ALREADY_LINKED`/`ENTITLEMENT_REQUIRED`/`AUTH_CONFIGURATION_ERROR`; `DeviceTokenRejectedException.ErrorCode` carries the code client-side |
| L2 | **Never retry a permanent auth verdict; always retry a transient failure** (MeshCentral "hold, don't disconnect"; Tailscale triage) | `ReconnectBackoff` (quadratic + full jitter, cap 60 s, separate 429/Retry-After path); confirmed 401/403 transitions are terminal until user action (`DEVICE-STATE-MACHINE.md` T10/T11/T15) |
| L3 | **Make revocation propagate on two independent paths** (Tailscale push-delta + poll self-discovery) | Socket.IO `device:revoked` push **and** heartbeat/`agents/me` 401 self-discovery — a device that misses the push disables itself on next contact (contract-tested both paths) |
| L4 | **Client kill-switch on removal**: stop work, clear credential, keep everything else (Tailscale) | Mid-session 401 circuit breaker + `device:revoked` handler: stop heartbeat/claims/Socket.IO, clear device credential, **preserve account session + local queue**, land on Device Link page (not Login) |
| L5 | **A device is nothing until provisioned** (RustDesk `NOT_DEPLOYED` gate) | Pre-link PrintEXE has no heartbeat, no claims, no cloud identity — local-only mode; the old silent auto-repair (which minted devices without consent) is retired (`[Obsolete]`, no call sites) |
| L6 | **Registration is a hygiene surface** (RustDesk/MeshCentral: rate limits, audit, IP tracking) | `POST /agents/register`: per-IP rate limit (10/h), success audit `device.registered` (name/machineId/kind — never token material), machineId dedupe (409), transactional entitlement enforcement |
| L7 | **Presence is graded, never binary, with generous margins** (Syncthing 2–3.3× timeout) | `presenceTier`: fresh ≤ 90 s / stale ≤ 5 min / offline; dispatch targets only `fresh`; the old 30 s threshold (one lost packet = offline) is gone |
| L8 | **Pin keys, not certificates — rotation must not change identity** (Syncthing's DeviceID pitfall) | Device identity = the token credential itself, rotatable via `/companion/token/rotate` with a 10-minute overlap grace; `machineId` (the stable identity *hint*) is explicitly NOT the credential and never bricks auth when absent/changed |
| L9 | **No machine binding is perfect without hardware** (all systems) | Honest residual: a stolen DPAPI blob works on another machine until rotation/revocation — identical for file-based keys (research §3); the TPM/non-exportable-CngKey path is the only genuine fix and is documented as the future trigger, not silently claimed |
| L10 | **Don't add infrastructure to solve a semantics problem** (NATS verdict) | No broker, no new ingress: PostgreSQL conditional updates + REST (authoritative) + Socket.IO (wake-up) retained; the linking program adds zero network surface |
| L11 | **Enumeration oracles are a real boundary-tuning threat** | `DEVICE_TOKEN_INVALID` deliberately covers unknown/deleted/rotated-away identically; timing-safe comparisons; constant-time code paths (timing-leak regression guard in CI) |
| L12 | **Server-side authority for every identity claim** | Shop resolved from the session at registration (client-supplied shop IDs ignored — contract-tested); cross-tenant device access impossible by construction (token hash resolves the agent row) |

## 2. Lessons from the 2026-12-01 production incident

| # | Lesson (root cause) | Mechanism now enforcing it |
|---|---|---|
| P1 | **Serverless per-instance state is a correctness bug factory** — the single-use refresh-rotation guard lived in a per-lambda memory cache, so valid refreshes were rejected as replays on other instances (RC1) | `RefreshToken` table + `DbRefreshTokenStore`: rotation state in the database, winner-take-all atomic consume; multi-instance rotation chains and concurrent races are test-covered |
| P2 | **Single-use tokens demand single-flight clients** — two concurrent 401s both refreshed the same token; the loser was a genuine replay and killed a healthy session (RC3) | `HttpShopBackend.RefreshAsync` single-flight (lock + keyed flight; flight registered in-progress *before* the lock releases — the CI-caught fix `aa66118`); deterministic regression test |
| P3 | **A 401 is not always an auth verdict — classify before acting** — transport failures were surfacing as "device token rejected" | Client classification rules (`DEVICE-STATE-MACHINE.md` §1.2): only a *received, parseable* 401/403 envelope is an auth verdict; resets/timeouts/5xx are transient; server distinguishes `AUTH_CONFIGURATION_ERROR` (500, operator problem) from token rejection |
| P4 | **Silent auto-repair is a security anti-pattern** — the recovery path minted replacement devices and disabled other rows without user consent, masking the real failure and creating unattended authorization changes (RC2's context) | Explicit Link/Re-link/Unlink actions with confirmation; slot-freeing is user-visible; every lifecycle mutation audited |
| P5 | **Observability must exist AND be reachable** — `DiagnosticsService` was never registered in DI; the one screen that could diagnose the incident threw at runtime (RC5) | Registered in `InfrastructureModule` with degradation-to-null optional dependencies; v1.0.2 diagnostics show reachability/auth/registration as three independent facts with error codes + last-known pairing identity |
| P6 | **Honest empty-vs-failure semantics** — an empty order list was ignored (stale data looked live) and failures were invisible (Debug-level logs) | Authoritative-empty clears; null preserves; failure categories surfaced in the Sync Center; snapshot contract throws typed exceptions, never returns null-as-data |
| P7 | **P/Invoke correctness gates belong in CI, not in the field** — an invented `WinspoolClosePrinter` export crashed the CLR on shopkeeper machines (RC4) | Reflection-based export-name gates: every `winspool.drv` import must resolve to a real documented export — fails the build on every OS/TFM |

## 3. Standing rules (binding, restated)

1. Passwords are **never** device credentials; never persisted client-side; never logged (THREAT-MODEL §4).
2. Raw device tokens exist in exactly two places ever: the issuance response (once) and the client's DPAPI store. Never in logs, diagnostics, DB, or UI.
3. The production `DEVICE_TOKEN_PEPPER` is never rotated as a "fix" — rotation is a controlled fleet migration (THREAT-MODEL §3).
4. Uncertain physical print outcomes are never automatically replayed — not by recovery, not by re-linking (owned by the sync program; linking preserves it).
5. No credential verdict is ever derived from a network failure (R5).
