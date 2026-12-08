# Production Repair + Auth Baseline (Phase 0)

**Date:** 2026-12-08
**Scope:** printshop-saas (SaaS) + PrintEXE (Windows companion) + printelyx.cc.cd
**Author:** Repair session following the production-repair-and-auth-revamp instruction.

---

## 1. Repository HEADs and deployment state

| Artifact | SHA / version | Source |
|---|---|---|
| SaaS `main` | `546a0e3418d1c88e809763adf5e5714032149d4f` | GitHub API, verified this session |
| SaaS PR #35 head (`fix/p0-schema-drift-and-security`) | `7f9284f9159b317dbb484d409277aebcb4a77522` | GitHub API, verified this session |
| PrintEXE `main` | `44a34ec50ada9ce7ad0bc3ee81594f162e79cc82` | GitHub API, verified this session |
| PrintEXE PR #6 head (`fix/physical-print-reliability`) | `8f1c80d03ed2fc0bbfe4c87619570262af8ece6c` | GitHub API, verified this session |
| PrintEXE latest release | v1.2.0 (ZIP + checksums; MSI asset gate added in PR #6 for v1.3.0) | Previous session, release page |
| Production deployment SHA (printelyx.cc.cd) | **Could not be verified** — the connected Vercel token has no teams/projects for this app | Vercel API returned an empty team list |

**Owner action required:** record the live production deployment SHA from the Vercel dashboard (or `vercel inspect`) and confirm which commit is serving production traffic. No production claim in this document depends on that value.

---

## 2. Open pull requests (inspected, not duplicated)

### SaaS PR #35 — `fix(p0/p1): schema drift, encryption fail-closed, payment integrity`
Contains, verified by reading the branch commits locally:
- Migration `20261208000000_admin_auth_and_support_ticket_tables` (AdminMfa, AdminBackupCode, AdminAuthChallenge, AdminSession, SupportTicket) — closes the CI #284 FINAL SCHEMA CORRECTNESS drift failure.
- `ensure-auth-critical.sql` + `verify-auth-schema.mjs` extended to hard-gate all five tables.
- `validateEncryptionKey()` fail-closed in production (no dev-key fallback).
- Crypto-random order/pickup identifiers, UTR normalization + P2002 backstop, support-ticket token hashing (SHA-256 at rest, raw token shown once, legacy plaintext transparent upgrade), WebhookInbox replay worker (bounded, idempotent, exponential backoff, dead-letter).
- **Found incomplete this session:** two TypeScript errors in the new code (see §4). Fixed in this session and pushed to the branch.

### PrintEXE PR #6 — `fix: physical-print reliability, shutdown safety, lease renewal, MSI release asset`
Contains: GDI stream lifetime fix (clone-while-alive), SumatraPDF cancellation kills the process tree, `SpoolerOutcomeUncertainException` never swallowed by renderer fallback, TestPrint honest spooler confirmation, shutdown completion tracking, AutoStart exit-code surfacing, MSI release asset gate, job lease renewer (20 s cadence against the existing SaaS renew endpoint). CI on Windows is the verifier; merge only when green.

No working changes from either PR were overwritten. All edits this session build on top of them.

---

## 3. Authentication architecture inventory (as inspected)

| Surface | Route | Backend | Status |
|---|---|---|---|
| Consumer login | `/auth/login` | `POST /api/v1/auth/customer/login` (CustomerAccount table only) | Working; unified shell |
| Consumer signup | `/auth/signup` | `POST /api/v1/auth/customer/register` | Working; unified shell |
| Consumer email verification | `/auth/verify` | OTP against customer account | Working |
| Consumer OAuth | Clerk `CustomerGoogleButton` (`signIn.sso`), gated on both Clerk keys | `/sso-callback` + `CustomerSessionSync` | Working when Clerk configured; honest "Continue with email" fallback otherwise |
| Consumer profile / session | `/profile` | `GET/PATCH /api/v1/customer/me`, `GET /api/v1/customer/orders` | Working |
| Shopkeeper login | `/shop/login` | `POST /api/v1/auth/login` (User table, roles owner/staff/admin) | Working; unified shell |
| Shopkeeper registration | `/shop/register` (4-step wizard) | `POST /api/v1/auth/register` | Working; wide-pane shell |
| Shopkeeper forgot/reset password | `/shop/forgot-password`, `/shop/reset-password` | `POST /api/v1/auth/forgot-password` (anti-enumeration), `POST /api/v1/auth/reset-password` (single-use 15-min token) | Working; verified anti-enumeration response in browser this session |
| Shopkeeper OAuth | Clerk `ClerkGoogleButton`, same gating | same | Working when configured; honest "Soon" + email fallback otherwise |
| Admin login | `/admin/login` | Admin MFA store (4 tables from PR #35) | **Out of scope for the UI redesign by instruction** — preserved as-is |
| Session refresh | `useApiClient` (access + refresh JWT in memory/localStorage, refresh rotation) | `/api/v1/auth/refresh` | Working |
| Role isolation | Server-side: customer endpoint reads CustomerAccount only; shopkeeper endpoint reads User only; role assigned server-side | — | Verified: cross-role credentials fail with "Invalid email or password" |

Token storage note: the app JWT pair is persisted in `localStorage` by `useApiClient`. The refresh-token rotation + revocation backend is real (`RefreshToken` store, migration `20261201120000`). Migrating to HttpOnly cookies is a recommended hardening item, not a defect introduced by this work.

---

## 4. Findings register

Classification key: Confirmed bug / Security vulnerability / Reliability risk / UI inconsistency / Untested behavior / Fixed and verified.

| # | Finding | Class | Evidence / action |
|---|---|---|---|
| 1 | `inbox-replay.service.ts` passed `source: 'inbox-replay'` not accepted by the payment-event source union → TypeScript error (CI) | Confirmed bug | Root cause: the union in `lifecycle.service.ts` predated the replay worker. **Fixed and verified:** union extended with `'inbox-replay'` (eventType is a free-form String column — no schema change needed); `tsc --noEmit` clean. |
| 2 | `support.repository.ts` passed a generic type argument to `findOne` which accepts none → TypeScript error (CI) | Confirmed bug | Root cause: base repository `findOne(filter)` returns the row type already. **Fixed and verified:** generic removed, comment documents why; repositories + payments suites pass (31/31). |
| 3 | 4-step register wizard stepper overflowed at 320px (4×64px min-width steps + 3×12px connectors = 292px > 280px available) | Confirmed bug (UI) | Reproduced in browser at 320px. **Fixed and verified:** below 480px steps flex proportionally with no minimum width; stepper renders all four labels unclipped at 320px (`anyClipped:false, stepperOverflow:false`). |
| 4 | Homepage hero had a persistent 7px horizontal overflow at 320px | Confirmed bug (UI) | Root cause: the hero grid used implicit auto tracks; the tracking card's nowrap `truncate` line ("24 pages · 1 copy · Mixed · A4") contributed its full width to the track's min-content (grid blowout; `min-w-0` on the item does not reduce min-content *contribution*). **Fixed and verified:** `grid-cols-1` (minmax(0,1fr) track) + `min-w-0` on both grid items; 320/320 across three fresh loads; screenshot `screenshots/homepage-320.png`. |
| 5 | Requested canonical auth component names (AuthPageLayout, AuthTabs, AuthLegalLinks, …) did not exist as a named surface | UI inconsistency | **Fixed and verified:** v3 canonical layer added to `src/components/auth/auth-ui.tsx` as thin aliases/composites of the SAME design system (no second visual language). All compile; shopkeeper login refactored to `GoogleAuthButton` + `AuthLegalLinks`. |
| 6 | All 7 auth pages × 10 widths (320→1920) must not overflow | Untested behavior | **Now verified:** 70/70 combinations measure `scrollWidth == clientWidth` (matrix in AUTHENTICATION-UI-IMPLEMENTATION.md). |
| 7 | Production encryption key fail-closed | Security vulnerability | Fixed in PR #35 (startup FATAL in production when missing/invalid). Local code inspected this session. |
| 8 | Migration drift (5 models without migrations) | Reliability risk | Fixed in PR #35 (migration + verify gates). CI #284's failing test was the detector. |
| 9 | UTR uniqueness / token hashing / crypto-random identifiers | Security vulnerability | Fixed in PR #35. |
| 10 | PrintEXE physical-print ambiguity could double-print | Reliability risk | Fixed in PR #6 (never fallback after ambiguous submission; uncertain outcomes parked for review). Awaits Windows CI green + owner merge authorization. |
| 11 | `CRON_SECRET` not configured in GitHub Actions secrets | Reliability risk | **Owner action** (cannot be fixed from the repo): set the same strong secret in GitHub Actions and Vercel; verify the 02:00/03:00/04:00 UTC cron jobs actually execute and alert on missed runs. |
| 12 | Production deployment SHA unverifiable from connected tooling | Untested behavior | Owner action: record from Vercel dashboard (see §1). |
| 13 | Real-PostgreSQL integration tests cannot run in this sandbox (no live DB) | Untested behavior | The 4 failing files are exactly the "real PostgreSQL" suites (`payment-connection-loss-phase4`, `payment-webhook-concurrency-phase3`, `upload-sessions-realtime`, `seed-safety`). They run in CI's dedicated postgres job. 1379 unit tests pass, 0 failures. |

---

## 5. Environment variables (names only — no values)

Inspected in `.env.example`, `vercel.json`, and workflow files: `DATABASE_URL`, `DIRECT_DATABASE_URL`, `PAYMENT_ENCRYPTION_KEY`, `CRON_SECRET`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `REALTIME_PROVIDER`, `CACHE_PROVIDER`. No secret values are printed anywhere in this document. The dev sandbox runs with dev-only values; production values live in Vercel project settings (owner-controlled).

## 6. Supabase / migration recovery (Phase 1 notes)

The failed production migration `20261204000000_phase_e_subscription_catalogue` was analyzed in the previous session's `docs/architecture/phase-3/PRODUCTION_DATABASE_RECOVERY.md` and `docs/recovery/DATABASE-MIGRATION.md`. The safe-recovery procedure (compare actual DB objects against intended state, converge with a guarded recovery migration, never blind `migrate resolve --applied`, never `db push` in production) is documented there and unchanged by this session. The migration-execution test suite (fresh install, upgrade path, drift, checksum, interrupted-recovery) is enforced in CI via PR #35's migration and gates.
