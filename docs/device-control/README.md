# Unified Multi-Device Control — Program Documentation

**Program:** PRINTELYX — Unified Multi-Device Control, Windows Print Agent, Printer Management, Synchronization and Production Release
**Repos:** `Arjunyadavsoma/printshop-saas` (control plane) · `Arjunyadavsoma/PrintEXE` (Windows agent)
**Branch:** `feat/unified-device-control` (both repos) · **PRs:** printshop-saas#24 · PrintEXE#5
**Status:** implementation complete; see `IMPLEMENTATION-REPORT.md`

---

## Document map

| Document | Phase | What it certifies |
|---|---|---|
| [BASELINE-AUDIT.md](BASELINE-AUDIT.md) | 0 | Verified repository/production baseline: git SHAs, framework versions, the existing device/printer/job/command/sync flows, incidents A–D, known defects. No changes made in this phase. |
| [OPEN-SOURCE-RESEARCH.md](OPEN-SOURCE-RESEARCH.md) | 1 | 16-dimension comparison of 6 device-management systems (Tailscale, RustDesk, MeshCentral, Syncthing, Headscale, CUPS) re-verified at source level; licensing review (zero code reuse). |
| [ARCHITECTURE-DECISIONS.md](ARCHITECTURE-DECISIONS.md) | 2 | 15 ADRs grounded in Phase 0/1 evidence: 8 KEEP, 4 EXTEND, 0 rip-and-replace. |
| [SECURITY-THREAT-MODEL.md](SECURITY-THREAT-MODEL.md) | 2 | 23 threats (program brief §16.1 + program additions) with prevention/detection/recovery and residual risk; review gate satisfied. |
| [COMMAND-REFERENCE.md](COMMAND-REFERENCE.md) | 6 | The 23-type durable command registry: groups, TTLs, capability gating, server-side validation, retry-safety classification, prohibitions. |
| [DEVICE-STATE-MACHINE.md](DEVICE-STATE-MACHINE.md) | 13 | The device lifecycle model: fleet-side presence/verdict states and the agent-side 13-state link machine (T1–T30). |
| [API-CONTRACTS.md](API-CONTRACTS.md) | 5–11 | Every endpoint this program added or changed, both directions, with auth, payloads, and compatibility notes. |
| [OPERATIONS-RUNBOOK.md](OPERATIONS-RUNBOOK.md) | 14 | Release process, version guard, deployment order, cron scheduling, gated owner actions, incident playbooks. |
| [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md) | 15 | Phase-by-phase delivery record with evidence (commits, CI runs, test counts) and the honest NOT-VERIFIED list. |

## Program requirements → where they landed

| Requirement (program brief) | Delivered by |
|---|---|
| Unified remote command system (envelope, lifecycle, allowlist, prohibitions §9) | COMMAND-REFERENCE.md; `src/lib/commands/command-types.ts` (registry) + PrintEXE `CommandType`/`CommandExecutor` |
| Multi-device control surface (per-device printers, per-printer commands) | `GET/PUT /shops/me/printers*`, `/shop/printers` website page (Phase 11) |
| Desired-state configuration (versioned, ack-tracked §13) | `DeviceConfigState` model + `PUT /shops/me/devices/:id/config` + agent pull/ack (ADR-10) |
| Presence with reconnect grace + last-known-data honesty (§12.2) | `connectedToControl` (45s grace), freshness timestamps, "offline or not responding" language (ADR-8) |
| Printer identity: per-device scope, CUPS vocabulary, no destructive expiry (§8) | Printer CUPS columns + device-scoped identity + desired-vs-applied (ADR-9) |
| Job-safety: five state machines, uncertainty principle (§11) | Preserved (ADR-11 KEEP) + delivery backoff ladder + per-device in-flight cap (ADR-11 EXTEND) |
| Credential lifecycle: rotation overlap, revocation kill-switch (§7, §26) | Overlap model kept (ADR-12); Incident C closed via CloudWorkGate (ADR-13) |
| Installed-base compatibility (§19) | Additive schema + capability negotiation (`commands.v2`) + legacy-7 ungated (ADR-15) |
| Installer/versioning integrity (§18) | Incident D guard: tag-only distribution; CI artifacts explicitly marked NOT-FOR-DISTRIBUTION (ADR-14) |
| Sync consolidation (single cursor discipline) | ISO-cursor path FROZEN; rev-cursor outbox is the spine; agent client-delta sync implemented (ADR-15.5) |

## Reading order

1. `BASELINE-AUDIT.md` — where the system started
2. `ARCHITECTURE-DECISIONS.md` + `SECURITY-THREAT-MODEL.md` — the review-gated decisions
3. `COMMAND-REFERENCE.md` / `DEVICE-STATE-MACHINE.md` / `API-CONTRACTS.md` — the delivered contracts
4. `OPERATIONS-RUNBOOK.md` — how to run and release it
5. `IMPLEMENTATION-REPORT.md` — what shipped, with evidence
