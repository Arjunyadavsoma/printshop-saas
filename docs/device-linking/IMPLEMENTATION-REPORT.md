# Implementation Report — Authenticated Device Linking

**Date:** 2026-12-01 · **Status:** SHIPPED — merged, deployed, release-gated. This report is the honest record: every claim carries its evidence; anything not verifiable from this environment is marked as such, never claimed.
**Repos:** SaaS `Arjunyadavsoma/printshop-saas` · Windows companion `Arjunyadavsoma/PrintEXE` · Production `https://printelyx.cc.cd`.

## 1. What shipped

| Artifact | Where |
|---|---|
| SaaS feature work (5 commits, squash-merged) | PR #23 → `main` @ `8ab9f191b24c2fad46b0c6ea9e9f47c0b2863217` (2026-12-01T21:48:00Z) |
| PrintEXE feature work (8 commits, squash-merged) | PR #4 → `main` @ `6fd6cc1eefd9130a2e819a42f3839c2440931464` (2026-12-01T21:48:16Z) |
| Production | Live and verified behaviorally (§4) — the Phase-2 endpoint and error codes answer in production |

The product journey, end to end: shopkeeper installs PrintEXE → signs in with their Printelyx email/password → sees the Device Link page → one explicit **Link this device** action → SaaS enrolls the device under the account's shop (entitlement + dedupe + audit, transactional) → device token returned once, DPAPI-stored → validated via `GET /agents/me` → heartbeat/sync/Socket.IO start. Later launches restore account and device sessions **independently**; rejection/disability returns to the Device Link page **without losing the other credential or the local queue**; revocation kills cloud work on two propagation paths.

## 2. Per-phase deliverables (commit → evidence)

| Phase | Deliverable | Commit(s) | Verification evidence |
|---|---|---|---|
| 0 — Baseline | Verified inventory of both repos + incident classification + gaps G-1…G-9 | SaaS `dce259d` · PrintEXE `4bf9eac` | `PHASE-0-BASELINE.md` (+ §10 post-merge addendum); read-only probes only |
| 1 — Research & architecture | Six-project source-level study; comparison matrix; keypair verdict; architecture, API contracts, state machine, threat model | SaaS `9090faa` · PrintEXE `3374526` (index) | `OPEN-SOURCE-RESEARCH.md`, `ARCHITECTURE-COMPARISON.md`, `SECURITY-LESSONS.md`, `LICENSING-REVIEW.md`, `ADR-001-DEVICE-IDENTITY.md`, `ARCHITECTURE.md`, `API-CONTRACTS.md`, `DEVICE-STATE-MACHINE.md`, `THREAT-MODEL.md` |
| 2 — SaaS secure registration | `POST /agents/register` hardened (machineId dedupe 409, success audit, per-IP rate limit, transactional create+audit) + **new `GET /agents/me`** + additive `PrintAgent.machineId` migration | SaaS `76b5843` | 15 new contract tests; full suite 1319 passed / 0 failed at commit |
| 3 — PrintEXE foundation + UI | Backend client methods (`RegisterDeviceForLinkAsync`, `RevokeDeviceAsync`, `GetAgentStatusAsync`); `LinkingService` (single-flight link/unlink/relink, rules R1–R5); `DeviceLinkState` 10-state coordinator; `DeviceLinkView` States A–E; login inversion (email/password primary) | PrintEXE `8981b6d`, `7ffcc53` | Full solution builds clean; Infrastructure 324 passed at commits |
| 4 — Startup rewire | Silent auto-repair retired (`[Obsolete]`, no call sites); startup drives `DeviceLinkState` (Linked/AuthenticatedUnlinked/DeviceRejected/DeviceDisabled/SignedOut); `ReconnectBackoff` (quadratic + full jitter, 429 path) | PrintEXE `1cb9899` | Full solution builds clean; Infrastructure 324 passed |
| 5 — Reliability wiring | Mid-session 401/403 circuit breakers + Socket.IO `device:revoked` → `DeviceLinkState` (→ Device Link page, **not** Login); disabled-recovery watch (re-enable → Linked) | PrintEXE `1940617` | Full solution builds clean; Infrastructure 324 passed |
| 6 — Integration tests | SaaS cross-endpoint lifecycle suite (race, revocation, identity-independence both directions, disabled-recovery, shop-scoped dedupe); PrintEXE linking battery (45 tests: state machine, LinkingService vs a real ASP.NET fake server, HTTP contracts) | SaaS `517d738` · PrintEXE `3259f84`, `877a538` | **SaaS: 106 files, 1330 passed / 4 skipped.** **PrintEXE: Infrastructure 369/373 (324 baseline + 45 linking), Integration 23/24, Queue 85/108** (Linux leg; 23–24 Windows-only/printer-dependent skips are pre-existing and named); Windows CI executes both TFMs — 45 linking tests × 2 = 90 executions with **real DPAPI** |
| Deploy hardening | `ensure-printagent-machineid.sql` idempotent guard wired into every Vercel build (the established pattern for additive columns) | SaaS `b249a8c` | `Migration Integrity` workflow green (fresh-DB chain replay) |

## 3. End-to-end scenario coverage (the 20-scenario matrix, honestly mapped)

| # | Scenario | Coverage | Evidence |
|---|---|---|---|
| 1 | Fresh install → login → link → heartbeat → sync | **Automated** (real HTTP fake server, real DPAPI on Windows CI) | `LinkingServiceTests` link-success (register→persist→validate), `FakeLinkServer` implements the production contract; SaaS register/heartbeat contract tests. *Human journey on a physical PC against production: NOT exercised here (§5)* |
| 2 | Restart → automatic restoration | **Automated** | Startup-resolution mapping (`App.xaml.cs` restore → state); `RestoreSession`-primed failure tests; MSI scenario F (DPAPI+queue across restart/upgrade) |
| 3 | Network disconnect → recovery | **Automated** | Link network-failure tests (nothing persisted, `NetworkError` outcome); `ReconnectBackoff`; `SyncChainRecoveryTests` |
| 4 | Server restart → recovery | **Automated** (same class) | Transient classification (5xx/timeout → Reconnecting, never a credential verdict) — `DEVICE-STATE-MACHINE.md` §1.2 + tests |
| 5 | Account session expiry → refresh → continue | **Automated** | `RefreshSingleFlightTests` (single-flight, confirmed-401 revoke, network/5xx preserve); SaaS refresh matrix incl. cross-instance DB-store rotation |
| 6 | Device credential expiry → renew → continue | **Automated** | `POST /companion/token/rotate` with 10-min overlap grace (`TOKEN_OVERLAP_READ_ONLY` read-only window) — SaaS rotation tests + dashboard `rotate-token` |
| 7 | Device revocation → stop cloud work | **Automated, both paths** | SaaS: DELETE → heartbeat/me 401 + jobs requeued + tenant isolation + clean audit; PrintEXE: 401 circuit breaker + Socket.IO `device:revoked` → DeviceRejected |
| 8 | Re-link after revocation | **Automated** | `LinkingServiceTests` Relink (revoke old + link fresh); SaaS test: account session survives device revocation, replacement registers immediately |
| 9 | Entitlement limit reached | **Automated** | Register 403 `ENTITLEMENT_REQUIRED` + deterministic TOCTOU race test (loser row disabled, exactly one enabled remains); PrintEXE EntitlementRequired outcome |
| 10 | Duplicate registration | **Automated** | machineId dedupe 409 with existing-row details; shop-scoped dedupe (same machine, two shops, both valid); re-linked machine gets a NEW token (old dead) |
| 11 | Concurrent enrollment | **Automated** | Two parallel registers, same machineId → exactly one row (one 200, one 409); entitlement race reconciliation |
| 12 | Application upgrade | **Automated on Windows runners** | MSI scenario E (upgrade between two distinct versions) + F (encrypted queue + DPAPI preserved) — **green on `main`** (run 46752909030) |
| 13 | Windows restart | **Automated** | DPAPI round-trip on `net10.0-windows` CI (real DPAPI); restore-on-launch (scenario 2); post-install launch check |
| 14 | DPAPI failure | **Partially automated** | Error-code classification + `DevicePairingMetadataStore` fallback (v1.0.2 — diagnostics show last-known identity even while rejected); `CorruptionRecoveryTests` (corrupted/legacy bundle recovery). *Deliberate DPAPI-failure injection on a physical machine: NOT exercised here* |
| 15 | TPM unavailable | **N/A by design** | No TPM dependency exists (ADR-001: TPM is the documented *future* trigger, never a prerequisite) |
| 16 | Local queue preservation | **Automated** | Credential-survival matrix (`DEVICE-STATE-MACHINE.md` §3) enforced by tests; MSI scenarios F + J (uninstall with pending jobs — preservation policy) |
| 17 | Socket.IO failure with REST recovery | **Automated** | `SyncChainRecoveryTests`: a proxy answering the handshake with 200-HTML (exactly the production failure shape) — poller always runs, cadence 2 s down / 15 s live |
| 18 | Duplicate job notification | **Automated** | Dispatcher gate (`claimedByAgentId IS NULL` hides claimed jobs); two concurrent PC claims → exactly one wins (claim exclusivity tests) |
| 19 | Stale sync cursor | **Automated** | Outbox delta-safety: pruned-window / future / invalid cursor → authoritative full snapshot; monotonic per-shop rev; tenant isolation |
| 20 | Uncertain print outcome | **Automated** (pre-existing program, explicitly preserved) | Uncertain-spooled states, never-auto-reprint gates, lease-expiry → uncertain (needs-review), claimVersion stale-report rejection — unchanged by linking; `ARCHITECTURE.md` §5.3 |

## 4. Production verification (behavioral, 2026-12-01T22:09Z)

| Probe | Result |
|---|---|
| `GET /` | 200 (Vercel `hkg1` edge) |
| `GET /api/v1/ready` | `ready: true` — database (Prisma) and storage (Supabase) both healthy |
| `GET /api/v1/agents/me` (unauthenticated) | **401 `{"code":"DEVICE_TOKEN_MISSING"}`** — the new endpoint and the new error code are live; neither existed before this merge → behavioral proof the merged code is deployed |
| `POST /api/v1/agents/register` (unauthenticated) | 401 `UNAUTHORIZED` "Missing bearer token" — the account gate is live; no write occurred |

No production writes were performed at any point in this program (probes are 200/401 responses only; no device rows created or revoked; no pepper or secret changes).

## 5. Honest limitations (what was NOT verifiable from this environment)

1. **No physical Windows machine or printer here.** The full human journey (install MSI by hand, log in against production, link, receive and physically print a real order) was not exercised by a human in this Linux environment. The automated equivalents — Windows CI (build, 90 linking test executions with real DPAPI, XAML audit, packaging) and the MSI installation matrix A–J with post-install launch — are green on `main` and are the authoritative gates available.
2. **Exact Vercel deployment SHA not directly queryable** (no Vercel API token in this environment). Behavioral verification (§4) proves the merged code serves production; the deploy pipeline (Vercel auto-deploy from `main`) is the documented, previously-verified pattern.
3. **RC2 (why the original affected device's row was missing)** remains undetermined — requires an authorized production DB read that this environment does not have (`PHASE-0-BASELINE.md` §5 records the three candidate conditions). The program makes recovery from *any* of them safe and explicit, which is the engineering fix; the forensic question is closed as not-determinable-without-authorized-access.
4. **Physical printing** is intentionally never triggered from CI or this environment (program rule; printing safety is owned by the pre-existing sync program and was not weakened — `ARCHITECTURE.md` §5.3).

## 6. Where everything lives

- Program documents: `docs/device-linking/` (this set) — SaaS repo is canonical; PrintEXE `docs/device-linking/README.md` indexes it.
- Incident record: `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md`.
- Sync/printing architecture (consumed, unchanged): `docs/engineering/DEVICE_SYNC_ARCHITECTURE.md`, `OPEN_SOURCE_SYNC_RESEARCH.md`.
- Release gates: `RELEASE-VALIDATION.md`. Operations: `OPERATIONS-RUNBOOK.md`.
