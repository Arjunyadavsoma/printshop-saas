# PRINTELYX Unified Shopkeeper Ecosystem — Program Documentation

**Program:** Transform PRINTELYX into one unified shop-management and printing
ecosystem — Windows PrintEXE as the complete shopkeeper desktop application
(and local physical printing engine), the website and Android app as fully
synchronized shopkeeper clients, and the SaaS backend as the shared source of
truth.

**Repos:** `Arjunyadavsoma/printshop-saas` (SaaS + web + android-app) ·
`Arjunyadavsoma/PrintEXE` (Windows) · Production: `https://printelyx.cc.cd`

**Branch:** `feat/unified-device-control` (both repos) ·
**PRs:** [printshop-saas#24](https://github.com/Arjunyadavsoma/printshop-saas/pull/24) ·
[PrintEXE#5](https://github.com/Arjunyadavsoma/PrintEXE/pull/5)

**Status:** Phase 0 audit complete (2026-12-03). Implementation in progress —
see `IMPLEMENTATION-ROADMAP.md` for the milestone ledger.

---

## Relationship to the predecessor program

This program extends — does not replace — the completed **Unified Multi-Device
Control** program (canonical record: [`docs/device-control/`](../device-control/))
and the merged **Device Linking** program (SaaS PR #23, PrintEXE PR #4, merged
2026-12-01). Device identity, pairing, the durable command system, printer
inventory, desired-state configuration, presence, and delta synchronization are
**delivered and in review**; this program builds the complete shopkeeper
experience on top of that substrate. No rip-and-replace.

## Document map

| Document | Phase | Purpose |
|---|---|---|
| [`BASELINE-AUDIT.md`](./BASELINE-AUDIT.md) | 0 | Verified repository/CI/production baseline with real SHAs, PR states and check runs; implementation inventories; defect ledger |
| [`FEATURE-GAP-MATRIX.md`](./FEATURE-GAP-MATRIX.md) | 0 | Feature-by-feature classification (Complete / Insufficiently tested / Partial / Missing / Owner-gated) with evidence and risk |
| [`IMPLEMENTATION-ROADMAP.md`](./IMPLEMENTATION-ROADMAP.md) | 0 | Milestone plan mapping the mission phases to concrete, sequenced, verifiable work items |

Documents added as implementation proceeds: `API-CONTRACTS.md` (companion +
shopkeeper surfaces), `COMMAND-REFERENCE.md` (extends the device-control
registry), `SYNC-ARCHITECTURE.md`, `TEST-STRATEGY.md`,
`IMPLEMENTATION-REPORT.md`, `PRODUCTION-VALIDATION.md`.

## Non-negotiable invariants (carried forward)

1. PostgreSQL is authoritative; real-time is acceleration only.
2. Physical printing is never claimed complete on delivery of a command;
   uncertain outcomes are reconciled, never blindly reprinted.
3. A rejected/revoked device fails closed; local data is preserved; no silent
   re-pairing.
4. Command surface is allowlisted and capability-gated; no arbitrary execution.
5. Documentation describes the actual implementation — intended features are
   never presented as completed.
