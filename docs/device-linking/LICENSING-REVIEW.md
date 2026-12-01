# Licensing Review — Device Linking Program

**Date:** 2026-12-01 · Scope: every external project studied during Phase 1 research (`OPEN-SOURCE-RESEARCH.md`) and every mechanism adopted into the shipped device-linking implementation.
**Bottom line:** no code, configuration, or substantive snippet from any studied project enters either Printelyx repository (`Arjunyadavsoma/printshop-saas`, `Arjunyadavsoma/PrintEXE`). All adoption is at the architecture/semantics level — independently reimplemented. **No license obligations are triggered.**

## 1. Per-project licensing table (licenses verified at the inspected commits)

| Project | License (verified) | Commit inspected | What was taken | Obligation triggered? |
|---|---|---|---|---|
| **MeshCentral** | Apache-2.0 | `0befd04` | Concepts only: classified rejection codes, 4xx-never-retry triage, per-IP registration hygiene, device-count caps | **No** — no code copied; Apache-2.0 would additionally require attribution/LICENSE notice for copied material, which does not exist |
| **Syncthing** | MPL-2.0 | `76540b6` | Concepts only: graded presence tiers with 3× timeout margin, reconnect cooldown reasoning; the keypair *rejection* argument (cost-benefit table) | **No** — no code copied; MPL-2.0 obligations attach to copied source files (file-level copyleft), none copied |
| **CUPS / OpenPrinting** | Apache-2.0 | `cb30cf8` | Semantics context only (job-state discipline is owned by the pre-existing sync program; the linking program consumes, not copies, that state machine) | **No** |
| **NATS (JetStream)** | Apache-2.0 | `eb880ab` | *Negative* adoption: the verdict that PostgreSQL suffices; delivery-semantics vocabulary (ack/visibility-timeout/max-deliver) used to specify conditions C-1..C-6 in the sync program | **No** |
| **Tailscale** | BSD-3-Clause | `54a4feca` | Concepts only: explicit client state-machine shape, revocation dual-path + kill-switch, quadratic-jitter backoff pattern, two-tier key lifecycle reasoning | **No** — no code copied. Where design docs reference a mechanism we name the source, e.g. "concept from tailscale/tailscale (BSD-3-Clause) `util/backoff`" |
| **RustDesk** (client + server) | **AGPL-3.0** (both; the `hbb_common` submodule has **no license file** — treated as AGPL-contaminated) | `e78e6ab` / `a04cdde` | **Architectural inspiration only**, reimplemented from the architectural description in our own expression: provisioning-gate semantics, machine-fingerprint-at-link, registration hygiene | **No** — zero code copied, ever; the *detailed* RustDesk research notes deliberately remain in the research workspace and are **not** committed to product repositories |

## 2. AGPL-3.0 analysis (RustDesk — the only restrictive license in the set)

- **What AGPL requires:** source disclosure of derivative works *and* network-use triggers the same copyleft as distribution. Copying RustDesk code (or substantial portions) into either repository would force both the SaaS and the Windows companion toward AGPL compliance.
- **What actually happened:** only behavioral patterns were studied and re-expressed — the provisioning gate (a device row does not exist until an authenticated, entitled registration creates it), the machine-identity hint column, and rate-limit/audit hygiene. None of these are copyrightable expression; they are functional designs observed from protocol behavior and source reading.
- **Contamination controls applied:** (a) no RustDesk source, config, or snippets exist in either repo (verifiable by search); (b) research notes quoting RustDesk source stay out of product repos; (c) reimplementations were written from the architectural summary, not ported.
- **Residual risk:** negligible. Should any future contribution copy RustDesk code, this review must be redone with counsel — the standing rule in `SECURITY-LESSONS.md` and the research doc forbids it outright.

## 3. Third-party components *shipped* by the products (context, unchanged by this program)

| Component | License | Use |
|---|---|---|
| .NET 10 / WPF | MIT | PrintEXE runtime |
| SumatraPDF (bundled renderer) | GPLv3 (with the documented console-mode exception) | Invoked as a separate process with `-print-to` arguments — process isolation, not linking; the invocation pattern and exception terms are documented in PrintEXE's `THIRD-PARTY-NOTICES.txt` / build docs |
| WiX v5 (MSI tooling, build-time only) | MS-RL | Installer build; not distributed |
| Atkinson Hyperlegible / Nunito fonts (bundled) | SIL OFL 1.1 | Acknowledged in `THIRD-PARTY-NOTICES.txt` |
| Next.js / Prisma / Socket.IO & SaaS dependencies | MIT/BSD/ISC (per `package.json`) | SaaS runtime |

This program added **no new runtime dependencies** to either repository (a program invariant: "no new infrastructure").

## 4. Standing rule

If any future design document quotes a mechanism by name, cite the source project and license — e.g. "concept from tailscale/tailscale (BSD-3-Clause) `util/backoff`". Any future *code* reuse from Apache-2.0/BSD-3 projects requires attribution; any from AGPL projects is forbidden without legal review.
