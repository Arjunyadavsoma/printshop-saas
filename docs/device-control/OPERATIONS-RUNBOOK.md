# Operations Runbook — Unified Multi-Device Control

**Program:** Printelyx Unified Multi-Device Control · **Phases:** 14
**Production:** https://printelyx.cc.cd (Vercel; Supabase PostgreSQL; Supabase storage) · **Agent CI:** windows-latest (build-windows.yml + msi-validation.yml)

---

## 1. Release process (PrintEXE — ADR-14)

1. Merge the program PR to `main` (both repos; SaaS first — additive-only changes are forward-compatible).
2. Tag the PrintEXE release: `git tag v1.0.2 && git push origin v1.0.2`.
3. CI builds BOTH TFMs, runs the full test suite, real-WPF `--ci-smoke`, UIA probe, fatal-path check, packages `PrintEXE-v1.0.2-win-x64.zip` + SHA256SUMS, and — because the ref is a `v*` tag — the release job attaches the artifacts to a GitHub Release.
4. The updater (`GitHubUpdateService`) picks it up: agents check `releases/latest`, compare versions, download, verify SHA-256 against the GitHub asset digest, swap with backup-rollback. **Never applies mid-print** (ADR-14.4).

**Version guard (Incident D, closed):** run-numbered `0.0.N` builds are CI build identity ONLY. A branch/PR build's ZIP is named `PrintEXE-ci-0.0.N-…` and carries a `NOT-FOR-DISTRIBUTION.txt`; a tag build that resolves to `0.0.N` hard-fails. Releasable packages come exclusively from the tag-only release job; the updater only ever reads `releases/latest`. The `0.0.326.0`-vs-`v1.0.1` incident class cannot recur.

**Signing (T15/T21, gated):** artifacts are unsigned today — releases must be labeled unsigned test builds (program brief §18.5). When signing credentials exist: sign binaries + MSI, validate in CI, and adopt the Tailscale-shaped manifest (Ed25519 root → signing key → artifact manifest) before any auto-update expansion.

## 2. SaaS deploy order (ADR-15.4)

Additive-only, no synchronized deployment required:
1. Deploy SaaS (schema migrations are idempotent — `scripts/ensure-*.sql` guards cover pre-migrated databases; the `migrate-deploy-execution` CI check gates every push).
2. Release the agent when ready — old agents keep working; new command types simply aren't issued to them (capability gate).
3. Rollback safety: every change is nullable-column/new-row/new-route — rolling the SaaS back does not brick newer agents (they fail-closed on missing routes with honest errors, and the legacy routes remain).

## 3. Scheduled jobs

| Job | Schedule | Endpoint | Notes |
|---|---|---|---|
| Cleanup + lease/stale sweep | every 5 min (GitHub Actions) · daily 03:00 UTC (Vercel cron safety net) | `/api/v1/cron/cleanup` | Idempotent; processes file cleanup + expired-lease→uncertain + stale-device sweep. |
| Payment reconciliation | every 10 min (GitHub Actions) · daily 02:00 UTC (Vercel) | `/api/v1/cron/reconcile-payments` | Idempotent. |
| Upload cleanup | daily 04:00 UTC (Vercel) | `/api/v1/cron/cleanup-uploads` | — |

**⚠️ OPEN OWNER ACTION — `CRON_SECRET` (baseline defect #4, triaged):** the GitHub Actions runs fail the fail-fast guard because the repository secret is not set (runs 138–142, same signature). The endpoints are protected by a secret whose value exists only in the Vercel environment (`CRON_SECRET ?? SETUP_KEY`). Fix: `gh secret set CRON_SECRET` (or Settings → Secrets → Actions) with the same value Vercel uses. Until then the daily Vercel crons keep the sweeps alive at reduced cadence (lease-expiry → uncertain and stale-device flips happen at most daily — set the secret to restore 5-minute cadence).

## 4. Realtime topology (ADR-6 — acceleration, never authority)

Production Vercel runs `REALTIME_PROVIDER=memory`: publishes are in-process no-ops, command delivery is poll-only (2–3 s agent cadence), dashboards poll at 30 s. This is a documented degraded mode, correct but slower. Deploying the Socket.IO relay (mini-services/realtime-service, ports 3003/3004, render.yaml topology) is an OPERATIONAL decision — the architecture requires no code change to enable it (set `REALTIME_PROVIDER=socketio-relay` + `REALTIME_EMIT_URL`). Until then: no kick events in production (revoked devices discover via the 401 poll path — verified working).

## 5. Incident playbooks

### Device rejected (`DEVICE_TOKEN_INVALID` on heartbeat)
1. Check the dashboard → device row exists? Deleted row = revoked (was the device deleted intentionally?). Rotation grace expiry (10 min window) resolves itself on the next agent tick.
2. RC2 (token hash matches no row) requires a production DB read — **gated on owner authorization** (documented, not performed).
3. Agent-side: the kill-switch has stopped ALL cloud work (Incident C closure); local queue keeps printing. Re-link from the Device Link page (session preserved — no password re-entry).

### Version discrepancy report from a shop
Check BUILD-INFO in the release vs `get_application_version` command output. CI-marked builds (`PrintEXE-ci-*`) should never be on a shop PC — if one is, reinstall from `releases/latest`.

### Local queue corruption on a shop PC
The agent quarantines + recreates automatically (classify → quarantine → recreate, JSONL journal), surfaces `RecoveryRequired`, keeps printing into the fresh queue. The quarantined copy path is in the agent log / diagnostics bundle. No remote action required; the shopkeeper can be told local queue history reset.

### Stale `needs_review` / `uncertain` jobs
Operator resolution only — `POST /shops/me/jobs/:id/resolve` (completed | failed, race-protected). Never requeued automatically; another physical attempt requires a fresh print request (the founding constraint).

## 6. Monitoring signals

- `GET /api/v1/ready` — database + storage health (verify after deploys).
- `GET /api/v1/metrics` — request/queue counters.
- CI status on both repos gates every merge (validate + audit + migrate-deploy on SaaS; full Windows solution + smoke on PrintEXE).
- Agent-side: the diagnostics bundle (log zip with DeviceTokenRedactor) is the evidence artifact for device-side incidents.

## 7. Gated owner actions (explicit, not performed by the program)

| Action | Why gated |
|---|---|
| Set `CRON_SECRET` in repo secrets (§3) | Value exists only in the Vercel environment. |
| RC2 production DB read | Requires owner authorization (Phase 0 §13). |
| Enable the relay in production (§4) | Operational/topology decision. |
| Acquire signing credentials + sign releases (§1) | Procurement + key custody. |
| `multi_device` entitlement policy per plan | Commercial decision (ADR-5). |
| Physical-hardware print verification (Phase 18) | Requires real Windows hardware + shop printers (see IMPLEMENTATION-REPORT §NOT-VERIFIED). |
