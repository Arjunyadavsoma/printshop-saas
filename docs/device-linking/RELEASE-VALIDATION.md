# Release Validation — Authenticated Device Linking

**Date:** 2026-12-01 · The release-gate evidence record for the device-linking program. Every entry was observed, not assumed; run URLs are given for independent verification. Nothing was deployed, merged, tagged, or released without the gates below.

## 1. What was released

| Repo | Channel | Commit | Merged |
|---|---|---|---|
| `Arjunyadavsoma/printshop-saas` | PR #23 → `main` | `8ab9f191b24c2fad46b0c6ea9e9f47c0b2863217` (squash of `feat/device-linking` @ `b249a8c`: dce259d, 9090faa, 76b5843, 517d738, b249a8c) | 2026-12-01T21:48:00Z |
| `Arjunyadavsoma/PrintEXE` | PR #4 → `main` | `6fd6cc1eefd9130a2e819a42f3839c2440931464` (squash of `feat/device-linking` @ `877a538`: 4bf9eac, 3374526, 8981b6d, 7ffcc53, 1cb9899, 1940617, 3259f84, 877a538) | 2026-12-01T21:48:16Z |

Scope of the release: authenticated device registration (machineId dedupe + audit + rate limit), new `GET /api/v1/agents/me`, additive `PrintAgent.machineId` migration + deploy guard, PrintEXE account-login → explicit Device Link journey (10-state coordinator, single-flight linking, bounded reconnect, revocation/disability handling), and the two test batteries. **No release tag was created and no GitHub Release published** (per program rules — versioning stays with the existing release process).

## 2. Pre-merge gates (PR head commits)

| Gate | Result |
|---|---|
| SaaS PR #23 checks (head `b249a8c`) | `CI` (validate) ✓ · `site-audit` ✓ · `Migration Integrity` ✓ · Vercel Preview ✓ — recorded in the merge commit message and re-verified via the PR timeline |
| SaaS full test suite | 106 files, **1330 passed / 4 skipped / 0 failed** (at `517d738`; skipped are named, long-standing DB-tier conditionals) |
| PrintEXE PR #4 checks (head `877a538`) | `windows-build` ✓ (build + tests both TFMs + XAML resource-graph audit + packaging) · `msi-validation` ✓ |
| PrintEXE tests | Infrastructure **369/373** (324 baseline + 45 linking; 4 Windows-only skips on the Linux leg) · Integration 23/24 · Queue 85/108 (skips are Windows/printer-only, pre-existing and named) — Windows CI re-executes everything on `net10.0-windows` with **real DPAPI** (45 linking tests × 2 TFMs = 90 executions) |
| Migration integrity | Full Prisma chain replays on a fresh PostgreSQL (29/29 migrations at the time of the RefreshToken work; the device-linking migration `20261201160000_printagent_machine_id` is ALTER-only + covered by the same workflow) |

## 3. Post-merge gates on `main` (the release-relevant runs)

| Repo | Workflow | Run | Result |
|---|---|---|---|
| printshop-saas | `CI` (push, `8ab9f19`) | created 21:48:03Z | **success** |
| printshop-saas | `site-audit` (push, `8ab9f19`) | created 21:48:03Z | **success** |
| printshop-saas | `Migration Integrity` (push, `8ab9f19`) | created 21:48:03Z | **success** |
| PrintEXE | `windows-build` (push, `6fd6cc1e`) | https://github.com/Arjunyadavsoma/PrintEXE/actions/runs/46752909046 | **success** |
| PrintEXE | `msi-validation` (push, `6fd6cc1e`) | https://github.com/Arjunyadavsoma/PrintEXE/actions/runs/46752909030 | **success** (completed 22:11:40Z) |

### 3.1 MSI validation detail (run 46752909030, both jobs green)

- **Job 1 — Build MSI (2 versions) + preflight guard:** two distinct MSIs built (A = `0.9.<run>`, B = A+1 for the upgrade test); the error-1606 pattern preflight (the historical installer-killing defect) passed on both; artifacts uploaded.
- **Job 2 — Installation matrix A–J + launch + metrics:** all ten scenarios passed on a clean Windows runner — **A** clean install · **B** install over an existing application directory · **C** install with no previous app data · **D** reinstallation after uninstall · **E** upgrade between two distinct versions · **F** upgrade with existing encrypted queue data (SQLCipher + DPAPI preserved — machine-verified snapshots) · **G** non-admin user refusal + app run · **H** administrator install · **I** interrupted setup (msiexec killed mid-install) + recovery · **J** uninstall with pending jobs (user-data preservation policy). Post-install application launch verified with the actual installed executable; operational metrics (durations, footprint, first-launch, working set) recorded; **secret scan of all captured MSI logs: clean**.

## 4. Production deployment verification (behavioral)

Vercel auto-deploys from `main` (the documented, previously-verified pipeline). Probes executed 2026-12-01T22:09Z, all read-only:

| Probe | Observed | Conclusion |
|---|---|---|
| `GET https://printelyx.cc.cd/` | HTTP 200 (edge `hkg1`) | Production up |
| `GET /api/v1/ready` | `{"ready":true,"checks":[{database… healthy},{storage… healthy}]}` | DB + Supabase storage healthy |
| `GET /api/v1/agents/me` (no auth) | HTTP 401 `{"error":{"code":"DEVICE_TOKEN_MISSING"}}` | **The new endpoint + new error code are live in production** — neither existed before this merge; this is the behavioral proof that the `8ab9f19` code is deployed |
| `POST /api/v1/agents/register` (no auth) | HTTP 401 `{"error":{"code":"UNAUTHORIZED","message":"Missing bearer token"}}` | The account-auth gate is live; no write occurred |

Honest residual: a direct Vercel-deployment-SHA query is unavailable from this environment (no Vercel API token); the behavioral evidence above stands in its place, and gap G-9 is closed on that basis.

## 5. Safety record for the release

- **No destructive production actions**: no customer device revoked, no pepper/secret rotation, no production DB writes, no physical printing triggered. All production probes were 200/401 responses.
- **No force-pushes, no discarded work**: both feature branches fast-forwarded their commits; squash merges performed by the repository owner through GitHub's normal flow.
- **No duplicate PRs**: one tracking PR per repo (#23, #4), closed by merge.
- **No tags/releases created**: installer artifacts remain CI artifacts (90-day retention), never published as releases.

## 6. Acceptance summary

The full acceptance checklist with per-item evidence lives in `IMPLEMENTATION-REPORT.md` (§3 scenario matrix, §5 honest limitations). Release-relevant headline: every automated gate on both `main` branches is green, the Windows installer matrix (clean/upgrade/interrupted/uninstall-with-data) is green, production serves the new contract, and the remaining unverified items are exactly the ones requiring hardware this environment does not have (a physical shop PC and printer operated by a human) — recorded, not hidden.
