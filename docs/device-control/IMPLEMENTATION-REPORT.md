# Implementation Report — Unified Multi-Device Control

**Program:** PRINTELYX — Unified Multi-Device Control, Windows Print Agent, Printer Management, Synchronization and Production Release
**Repos / branches:** `Arjunyadavsoma/printshop-saas` @ `feat/unified-device-control` (PR #24) · `Arjunyadavsoma/PrintEXE` @ `feat/unified-device-control` (PR #5)
**Report date:** 2026-12-03 · **Status:** all program phases delivered; PRs ready for review (release gates + owner authorization per the runbook)

---

## 1. Phase-by-phase delivery

| Phase | Deliverable | SaaS evidence | PrintEXE evidence |
|---|---|---|---|
| 0 | Baseline audits (no changes; evidence-gathering) | `46e7fe0` — BASELINE-AUDIT.md (repo/production/incidents A–D) | `87c7fd8` — Windows-side baseline (17-state gap, Incident C/D residuals, 10 open items) |
| 1 | Open-source research (source-verified, 16 dimensions) | `34fe563` — OPEN-SOURCE-RESEARCH.md | — (shared doc) |
| 2 | ADRs + threat model (review gate) | `285957b` (15 ADRs: 8 KEEP / 4 EXTEND / 0 replace) + `1dc36db` (23 threats, gate satisfied) | — (shared docs) |
| 6 | Durable command system (ADR-7) | `90e0fac` — 23-type registry, per-type zod, capability gate, cancellation route, `deliveries` counter + migration/deploy-guard | `0a4d36a` — commands.v2 wire set, 16 handlers, `872c76e`/`c752ec6`/`aa57570` CI repairs |
| 5/9/10 | Printer inventory, CUPS vocabulary, desired-state, presence (ADR-8/9/10) | `a5a1792` + `0f10dc5` — printers API, PATCH rename, device-config author/pull/ack (versioned, monotonic), `connectedToControl` | `0a4d36a` — desired-state client (`GetDeviceConfigRawAsync`/`AckDeviceConfigAsync`) |
| 11 | Website printer page | `8fce2d4` — `/shop/printers` (device→printer tree, desired-config editor, remote actions, freshness labels, offline-gating) | — |
| 12 | Incident C closure (kill-switch) | — (behavior verified via device routes) | `0a4d36a` — `CloudWorkGate` gates PrinterSync/SyncEngine; auth-verdict-only trips; success clears |
| 13 | Incident D closure + auth-surface consistency + state-machine extensions | `5f65a8d` — jobs/resolve → `withAuth`; DeviceCommand comment fix; sync FREEZE banners; cron triage + canonical domain | `dab66b6` guard correction; `3113de2` — Updating/Offline/RecoveryRequired (T23–T30) + App wiring |
| 14 | ADR-11 job-execution extensions | `ada582a` — delivery backoff ladder (30s/2m/5m/15m, cap 5 → terminal-with-reason), per-device in-flight cap (5) across both claim paths, pending-offer slice, migration + deploy guard | `dab66b6` — `JobProcessor.IsProcessing` in-flight signal |
| 15 | Safe-restart wiring + client delta sync (ADR-14.4/15.5) | — (server cursor pre-existed; ISO path frozen in 13) | `dab66b6` — `RequestApplicationRestart` host hook (never mid-print; detached Wait-Process relaunch); `GetShopSnapshotDeltaAsync` client + `ApplyOrderDelta` + cursor self-heal + bounded catch-up |
| 15b | Credential-format consolidation (baseline open item #7) | — | `3113de2` — JSON bundle = single format; **defect chain fixed** (bundle-read-as-raw → 401 → spurious re-pair); merge-preserving writes; legacy raw migrates on read |
| 16 | Documentation set | this docs/device-control/ set: README, COMMAND-REFERENCE, DEVICE-STATE-MACHINE, API-CONTRACTS, OPERATIONS-RUNBOOK, IMPLEMENTATION-REPORT (+ the four Phase 0–2 gate documents) | shared docs referenced from the SaaS repo |

## 2. Test evidence

**SaaS (printshop-saas):** full vitest suite **1366 passed / 32 skipped** — includes 60 new program tests: 47 command-system + 13 printer-config (Phase 6/9/10) + 17 ADR-11 (ladder math + claim-path integration) + defect-closure regressions (operator-resolve suite green after the `withAuth` migration). 3 pre-existing real-PostgreSQL files require `TEST_DATABASE_URL` (environment-gated, unchanged). Typecheck clean; ESLint 0 errors (22 pre-existing warnings in unrelated files). CI on the branch head `5f65a8d`: **CI ✓ · Migration Integrity ✓ · site-audit ✓**.

**PrintEXE (Windows CI = the compile+test evidence; no .NET SDK in the dev sandbox):** last full-suite baseline 383+24+107 passed; this program adds **36 new tests**: 10 CommandExecutor (allowlist completeness, version report, queue summary, printer status, set-default success/failure, apply-config persistence, honest not-wired failures, wired restart) + 7 SyncEngineDelta (full-establishes-cursor, delta upserts/deletes, failure self-heal, server-directed full, hasMore paging, rejection category) + 8 DeviceLinkStateExtension (T23–T30) + 5 credential-consolidation (writer interop, merge preservation, legacy migration, session-only unpaired, malformed never-a-token) + registry drift-guard updates (23-type lockstep both sides) + contract-fix regressions (SyncEngine ctor, CS7036/CS9035/CS0029 class). Windows CI runs the full solution on both TFMs + real-WPF `--ci-smoke` + UIA probe + fatal-path fail-closed + XAML audit + MSI install matrix.

## 3. Incidents (§3.3 closure status)

| Incident | Status |
|---|---|
| A — unknown device token (heartbeat 401) | Server root causes fixed (prior program); RC2 data condition remains owner-gated (production DB read). Stable error codes + category logging shipped. |
| B — relink "Not signed in" | Fixed (prior program); regression-locked. |
| C — background services after rejection | **CLOSED** — `CloudWorkGate` stops printer-sync/sync-engine cloud retries on confirmed auth verdicts; local-only operation preserved by design; network errors never trip the gate. |
| D — version discrepancy | **CLOSED** — tag-only distribution with corrected guard semantics: branch/PR builds are CI identity (marked NOT-FOR-DISTRIBUTION, `-ci-` asset names), tag builds resolving to `0.0.N` hard-fail, updater reads `releases/latest` only. |

## 4. Schema migrations (additive, idempotent deploy guards)

`20261202120000_devicecommand_deliveries` · `20261202130000_printer_desired_state` · `20261203100000_printjob_delivery_ladder` — each mirrored by `scripts/ensure-*.sql`; the `migrate-deploy-execution` CI check gates every push.

## 5. NOT-VERIFIED (explicit, honest positions)

1. **Physical printing on real hardware** (Phase 18-class verification): spooler confirmation heuristics (Sumatra `-print-stat`), ESC/POS raw mode, and the full driver matrix remain unverified on real Windows hardware + shop printers. Everything short of that is unit/contract/CI-smoke verified.
2. **End-to-end against the live production backend**: the new agent capabilities (commands.v2 delivery, desired-config pull/ack, delta sync, credential bundle) are contract-tested against fakes and compile-verified by Windows CI, but a live production pairing exercise requires a real Windows device (owner action).
3. **RC2 production DB read** — gated on owner authorization.
4. **Relay in production** — documented degraded mode (poll-only) remains until the owner deploys the relay topology (no code change required).
5. **Code signing** — releases remain explicitly unsigned (program brief §18.5: do not claim signed releases until credentials exist).

## 6. Open owner actions (blocking production cadence, not code)

1. Set `CRON_SECRET` in repo secrets to match the Vercel value (restores the 5-minute GitHub Actions scheduler; runs 138–142 document the failure signature).
2. Merge PRs (#24 SaaS, #5 PrintEXE) — both draft, awaiting the program's release gates + explicit authorization.
3. Tag the PrintEXE release (`v1.0.2`) after merge — the tag-only release job produces the distributable artifacts.
4. Commercial decision: `multi_device` entitlement policy (ADR-5 — architecture supports unlimited; the gate is a plan limit).

## 7. Compatibility statement (ADR-15)

Installed agents (v0.0.318+) keep working unchanged: bearer-token auth untouched; legacy 7 command types ungated; all schema changes additive; capability gating means old agents never receive new command types; the credential bundle format migrates transparently on read; the frozen ISO-cursor sync path remains functional. SaaS deploys first, agents follow whenever released — no synchronized deployment required.
