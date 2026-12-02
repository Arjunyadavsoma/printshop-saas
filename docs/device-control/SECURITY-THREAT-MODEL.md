# Security Threat Model — Unified Multi-Device Control

**Program:** Printelyx Unified Multi-Device Control · **Phase:** 2 (gate) · **Date:** 2026-12-02
**Scope:** the full attack surface after this program's extensions: device fleet, remote commands, printer management, multi-device shops, website + Android management clients.
**Builds on:** `docs/device-linking/THREAT-MODEL.md` (prior program, production-verified mitigations) — referenced, not repeated.
**Format per threat:** attack path / impact / prevention (existing or planned) / detection / recovery / residual risk.

---

## 1. Threat register (program brief §16.1 — all 21 threats + program-specific additions)

### T1 — Stolen account session (shopkeeper JWT/refresh)
**Path:** XSS exfiltrates localStorage tokens, or stolen laptop with an unexpired 30-day refresh token.
**Impact:** full shop management: link rogue devices (visible in dashboard + audited), issue commands, view orders. NOT device-credential theft (separate identity — ADR-1).
**Prevention:** 15-min access TTL; single-use rotating refresh (DB store); logout revokes jti everywhere; CSP.
**Detection:** audit trail on device.registered / command issue from unfamiliar IPs; login events with IP+UA.
**Recovery:** password change + refresh revocation; rogue devices revocable from dashboard (one click each).
**Residual:** a stolen session can link ONE rogue device before detection (mitigated by device.registered audit + visibility). Accepted.

### T2 — Stolen device credential (bearer token)
**Path:** malware on the shop PC extracts the DPAPI blob (runs as the same Windows user).
**Impact:** device impersonation: claim jobs, report status, execute commands — until rotation/revocation.
**Prevention:** DPAPI CurrentUser (defeats other-user/remote access); rate limits (150/min); revocation deletes hash; 10-min rotation overlap only.
**Detection:** impossible-from-code (two PCs presenting the same token look like one flaky PC) — anomaly heuristics (concurrent heartbeats from different IPs) are future work; audit events on rotation.
**Recovery:** dashboard revoke + re-link the real PC (explicit, 409-deduped).
**Residual:** same-Windows-user malware equals the device — only TPM keys (ADR-1 future trigger) change this. Documented, accepted.

### T3 — Device cloning (copy app data directory to another PC)
**Path:** copy `%LocalAppData%\PrintShop\Companion` (DPAPI blobs are user-scoped but the same domain user on another machine, or the same machine rebuilt, can sometimes decrypt).
**Impact:** duplicate agent identity.
**Prevention:** DPAPI user-scope binds to the Windows profile; machineId dedupe only fires on explicit re-link; cloned credentials produce concurrent heartbeats from two hosts (indistinguishable server-side).
**Detection:** lastSeen/IP churn anomalies (future); both clones race claims — lease versioning means exactly one wins each job (no duplicate printing).
**Recovery:** rotate or revoke the credential; re-link the genuine PC.
**Residual:** accepted (same as T2 class).

### T4 — Malicious shop member (insider with staff/operator role)
**Path:** staff user issues destructive commands (cancel jobs, pause, test print).
**Impact:** operational disruption within their permission scope.
**Prevention:** role enforcement server-side (withAuth role allowlists); command allowlist excludes destructive OS-level actions (§9.6 prohibited list); sensitive commands (test_print) require authorization context; audit every command with initiatedBy.
**Detection:** command activity log per device.
**Recovery:** revoke/re-enable device if needed; member removal.
**Residual:** authorized insiders can do authorized things — by definition.

### T5 — Cross-shop access (tenant isolation)
**Path:** device or user attempts to reach another shop's devices/printers/jobs/commands.
**Impact:** data leakage, foreign control.
**Prevention:** every query shop-scoped from server-side identity (never client shopId); device auth resolves tenant from token-hash lookup; tested (cross-shop isolation tests shipped).
**Detection:** audit failures; 404/403 rates.
**Recovery:** n/a (prevented).
**Residual:** none known; regression tests gate every PR.

### T6 — Unauthorized command creation
**Path:** customer identity, or anonymous, calls command-issue endpoints.
**Impact:** rogue control of shop devices.
**Prevention:** withAuth (owner/staff roles) on issue route; device-token principals cannot issue commands (withDeviceAuth is a different middleware — commands POST is account-only); payload zod validation server-side (ADR-7 extension); rate limits.
**Detection:** audit on command issue (always records initiatedBy).
**Recovery:** revoke command (cancellation route — ADR-7.4); audit trail.
**Residual:** none known.

### T7 — Command replay
**Path:** re-issue a previously-sent command (e.g., repeat test_print).
**Impact:** duplicate physical side effects.
**Prevention:** idempotencyKey unique constraint (server dedupes identical replays); command expiry (5-min TTL default, per-type configurable); agent-side CommandDedupStore LRU + DurableCommandStore never re-executes terminal commands.
**Detection:** command lifecycle in DB (requested/delivered/...).
**Recovery:** terminal-state protection absorbs replays.
**Residual:** intentionally distinct commands with the same payload are NEW commands (by design — desired-state semantics make replays converge to the same state, ADR-7.5).

### T8 — Duplicate command execution
**Path:** socket nudge + poll race delivers the same command twice to the agent.
**Impact:** double execution of a side effect.
**Prevention:** GET /companion/commands flips requested->delivered under a conditional update (first-wins); agent dedup store; desired-state commands are idempotent by construction.
**Detection:** deliveries counter (ADR-7.3).
**Recovery:** absorbed.
**Residual:** none known.

### T9 — Socket impersonation (forged realtime identity)
**Path:** attacker connects to the relay and emits/joins as a shop.
**Impact:** eavesdropping on shop events, forged event injection.
**Prevention:** relay JWT verification at HTTP-API strictness (signature+exp+type+iss+aud); rooms are join-only-after-auth; /emit requires timing-safe secret; body size caps; channel allowlist.
**Detection:** auth-error rates on relay.
**Recovery:** sessions killed by revocation list.
**Residual:** relay is acceleration-only (ADR-6) — a fully compromised relay cannot execute commands or alter state; worst case is event injection which the REST-poll reconciliation overwrites with server truth. Accepted.

### T10 — Malicious Socket.IO room subscription
**Path:** join `shop:<not-my-shop>`.
**Impact:** cross-tenant event leakage.
**Prevention:** room name derived from the VERIFIED JWT shopId claim — never from client input.
**Detection:** n/a (prevented by construction).
**Recovery:** n/a.
**Residual:** none known (relay-auth tests shipped).

### T11 — Origin validation failure
**Path:** cross-origin abuse of authenticated browser endpoints.
**Impact:** CSRF-style forced actions.
**Prevention:** Bearer tokens (not cookies) — CSRF is structurally inapplicable to the API; Next.js security headers; CORS defaults restrictive.
**Detection:** n/a.
**Recovery:** n/a.
**Residual:** none known.

### T12 — Expired session reuse
**Path:** present an expired/rotated refresh token.
**Impact:** session hijack continuity.
**Prevention:** DB-backed single-use rotation (atomic consume); expiry checked server-side; stable error codes on refresh failures.
**Detection:** replay rejection events; audit.
**Recovery:** automatic (rejected).
**Residual:** none known (this was incident RC1 — fixed and regression-tested).

### T13 — Credential rotation failure (races)
**Path:** two rotations race; agent misses the new token mid-flight.
**Impact:** device locked out.
**Prevention:** optimistic-lock rotation (409 on race); 10-min previous-token overlap (read-only); agent single-flight; 30-day proactive rotation check.
**Detection:** rotation audit events; TOKEN_OVERLAP_READ_ONLY rejections.
**Recovery:** overlap window absorbs; worst case explicit re-link (preserves everything else).
**Residual:** none known.

### T14 — Revoked device reconnection
**Path:** deleted/disabled device keeps polling.
**Impact:** continued cloud work after revocation.
**Prevention:** row deletion kills the token hash (401 DEVICE_TOKEN_INVALID on every subsequent call); disabled -> 403 DEVICE_DISABLED on every mutating call; relay kick (where relay deployed); agent kill-switch (ADR-13 completion) stops all cloud work on the verdict.
**Detection:** device_auth_rejected audit/log categories (unknown-token / device-disabled).
**Recovery:** re-link (explicit) or re-enable (automatic 60s watch).
**Residual:** revoked device retains local data (by policy — local queue preservation); it cannot reach the cloud.

### T15 — Malicious update package
**Path:** compromised release channel, MITM on download, or forged GitHub asset.
**Impact:** code execution on every shop PC — the highest-severity threat in the system.
**Prevention:** HTTPS + GitHub asset digest SHA-256 verification (shipped); signature chain (Ed25519 manifest + Authenticode) on the roadmap (ADR-14.3) — REQUIRED before any auto-update expansion; updater refuses mid-print-job; backup-rollback on failed start.
**Detection:** digest mismatch aborts (existing); signature validation (when shipped).
**Recovery:** rollback to backup; revoke the release.
**Residual:** TODAY, digest-only verification trusts the GitHub release pipeline — accepted for manual-update distribution, NOT acceptable for remote-triggered auto-update (gated on signatures).

### T16 — Local database tampering (SQLCipher queue)
**Path:** local attacker edits the queue DB (inject/duplicate jobs).
**Impact:** forged local jobs (but cloud jobs require server-issued presigned URLs + SHA-256 verification); local print spam.
**Prevention:** SQLCipher encryption at rest (key DPAPI-protected); corruption classify->quarantine->recreate policy with journal; cloud jobs verified against server records (idempotency, checksums).
**Detection:** corruption recovery events; checksum mismatches.
**Recovery:** quarantine + recreate (shipped).
**Residual:** a same-user local attacker controls the local machine anyway (T2 class).

### T17 — Log secret exposure
**Path:** logs capture tokens/passwords/keys.
**Impact:** credential leakage via diagnostics/support bundles.
**Prevention:** DeviceTokenRedactor (agent log-zip export); server never logs token material (verified in withDeviceAuth — categories only); pepper never logged; audit records carry non-secret metadata only.
**Detection:** log audits.
**Recovery:** rotate on suspicion.
**Residual:** none known; regression-tested redaction.

### T18 — Malicious document (print payload)
**Path:** crafted PDF exploits renderer/printer driver.
**Impact:** agent-side code execution.
**Prevention:** documents processed by SumatraPDF (sandboxed, -print-to pipeline) or PDFium rasterize — no shell execution; taskPdfSha256 verified before spool; argument-injection hardening on printer names/paths (shipped).
**Detection:** processing failures; needs_review outcomes.
**Recovery:** job failure isolation (per-task, never queue-wide — ADR-11).
**Residual:** renderer/driver zero-days — accepted (industry-standard exposure, bounded by renderer choice).

### T19 — Printer assignment manipulation
**Path:** forge/reroute job->printer assignments.
**Impact:** jobs printed on wrong printer (confidentiality leak across shops sharing physical space).
**Prevention:** assignments server-authoritative (planner from enabled Printers); rerouteTask validates Printer + tenant; dispatcher gate requires live path from the owning online agent; agent verifies job authorization + printer assignment before spool (shipped pre-print checks).
**Detection:** job audit trail.
**Recovery:** operator resolve/cancel.
**Residual:** none known.

### T20 — Local queue corruption
**Path:** abrupt shutdown mid-write; disk failure.
**Impact:** lost/duplicated local queue entries.
**Prevention:** transactional SQLite (SQLCipher) transitions; atomic write patterns; ReplayInFlightAsync crash recovery; .bak restore on credential-store failures.
**Detection:** journal; recovery events.
**Recovery:** classify->quarantine->recreate (shipped, tested).
**Residual:** torn writes beyond SQLite's guarantees (near-zero; accepted).

### T21 — Insecure installer / insecure auto-updater
**Path:** unsigned MSI triggers SmartScreen bypass habits; updater fetches over plain HTTP; TOCTOU between check and apply.
**Impact:** malware masquerading as PrintEXE.
**Prevention:** MSI delivered from GitHub over HTTPS with SHA256SUMS; updater digest-verifies the downloaded artifact (not just the URL); rollback on failed start; ADR-14: tag-guard so run-numbered builds never ship; signature chain before auto-update expansion.
**Detection:** user-visible version metadata; BUILD-INFO in releases.
**Recovery:** re-install from verified release.
**Residual:** unsigned binaries today (documented — program brief §18.5 forbids claiming signed releases until credentials exist).

### T22 (program addition) — Command issuance by a MOBILE/Android management client
**Path:** the Android WebView shell (or any browser session) issues commands.
**Impact:** same as T6/T4 — bounded by account roles.
**Prevention:** Android uses the SAME account JWT + SAME API permission rules (no separate mobile trust path — program brief §12.2/§15.2); no device credentials ever stored on mobile.
**Detection:** same audit trail (initiatedBy).
**Residual:** none beyond T1/T4 classes.

### T23 (program addition) — Desired-state poisoning via stale config
**Path:** an old desired-config version arrives after a newer one (out-of-order delivery).
**Impact:** config regression.
**Prevention:** per-scope monotonic version (ADR-10); agent rejects stale versions; ack-tracked application state.
**Detection:** version-rejection events.
**Recovery:** next reconciliation converges to the newest.
**Residual:** none known.

## 2. Mandatory protections (program brief §16.2) — mapped

| Protection | Status |
|---|---|
| TLS everywhere | Shipped (all remote comms HTTPS/WSS) |
| Exact authorization checks | Shipped (role allowlists, server-side shop resolution) |
| Server-side role enforcement | Shipped |
| Shop isolation | Shipped + regression-tested |
| Device-specific authentication | Shipped (token hash per device) |
| Per-message command validation | EXTEND this program (server-side zod per type — ADR-7.2) |
| Socket.IO room authorization | Shipped (JWT-derived rooms) |
| Strict schema validation | Shipped (zod on all routes); extended per command type |
| Rate limiting | Shipped (register 10/h/IP, device 150/min, login 20/min) |
| Replay prevention | Shipped (idempotency keys, single-use tickets/refresh, TTLs) |
| Command expiration | Shipped (5-min TTL); per-type policy table this program |
| Idempotency | Shipped (unique keys, terminal-state protection) |
| Audit logging | Shipped (device.registered/revoked, commands, rotation); extended to new command types |
| Secret redaction | Shipped (redactor, category-only logging) |
| Secure key storage | Shipped (DPAPI + SQLCipher) |
| Signed application updates | Roadmap-gated (ADR-14.3) — digest-based until credentials exist |
| Secure installer delivery | Shipped (GitHub HTTPS + SHA256SUMS); MSI promoted this program |
| Credential rotation and revocation | Shipped (ADR-12/13) |
| Safe local data retention | Shipped (local queue preserved through all cloud failures) |

## 3. Audit record requirements (program brief §16.3)

Every audit event carries: user identity (initiatedBy), shop identity, device identity (entityId), action, target printer (in metadata where relevant), authorization result, command ID (commands), execution result, timestamp, failure category. NEVER recorded: raw device token, private key, password, session secret, pepper, unredacted document contents. (Existing AuditLog shape conforms; new command types inherit the same funnel.)

## 4. Review gate conclusion

The threat model above incorporates every §16.1 threat. Two protections are explicitly gated rather than shipped: update signatures (T15/T21 — blocked on signing credentials, with digest-verification and manual-distribution mitigations meanwhile) and anomaly-based clone detection (T3 — heuristics documented as future work). All other threats have shipped or program-planned mitigations. **The gate for implementation is satisfied** subject to the ADR-14 signature gating.
