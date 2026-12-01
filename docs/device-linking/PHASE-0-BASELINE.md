# Phase 0 — Baseline: Authenticated PrintEXE Device Linking

**Date:** 2026-12-01 · **Scope:** `Arjunyadavsoma/printshop-saas` + `Arjunyadavsoma/PrintEXE` + production `https://printelyx.cc.cd`
**Purpose:** verified ground truth for the account-login → explicit Device-Link redesign, recorded BEFORE any modification. Every claim below was re-verified from the current source at the listed SHAs — historical reports were not trusted.

> **Canonical location:** this file is the full cross-repo baseline and lives in `printshop-saas`. `PrintEXE/docs/device-linking/PHASE-0-BASELINE.md` carries the PrintEXE-relevant subset.

---

## 1. Repository state (verified)

| Repo | Branch | HEAD SHA (verified = remote) | Working tree | CI on HEAD | Tags |
|---|---|---|---|---|---|
| printshop-saas | `main` | `ee13199c8a83381777a5a7686b180cfda140a9a2` | clean (0 staged/unstaged/untracked) | `CI` **success**, `site-audit` **success** (2026-12-01T14:34Z) | none |
| PrintEXE | `main` | `9b514f2691765e037ba3f7031b152927fbccee14` | clean | `windows-build` **success**, `msi-validation` **success** (2026-12-01T14:12Z) | `v1.0.1` (latest release), `Directory.Build.props` default version `1.0.2` (unreleased) |

- Both SHAs match the "previously observed baseline" reference points — **no drift, no unpushed work, no uncommitted user changes to preserve.**
- Android companion repo: **not present in this workspace** (schema supports `kind: MOBILE`, SaaS branch `feature/mobile-executor` exists). Out of scope until it is added.
- No force-push, reset, clean, or checkout performed. `git fetch` only.

## 2. Production deployment (verified, with one honest limitation)

- `GET https://printelyx.cc.cd/api/v1/health` → **200** `{"status":"ok","provider":"printshop-api"}` (0.6 s) — production healthy.
- Recently-added routes respond in production: `/api/v1/sync/status` → **401 UNAUTHORIZED envelope** (not 404), `/api/v1/db-health` → **401 "Admin authentication required"** — production runs a **recent** build that includes the Phase 6 sync-outbox routes.
- **Exact deployed commit SHA: NOT verified.** No Vercel connection is available in this environment (no teams visible; no `VERCEL_GIT_COMMIT_SHA`-exposing endpoint). No build-info endpoint exists. → *Phase 8 action item: verify deployment SHA via the Vercel dashboard or add a sanitized build-info field to `/api/v1/health`.*
- `vercel.json`: `bom1` region, memory cache provider, nightly crons (reconcile-payments 02:00, cleanup 03:00, cleanup-uploads 04:00).
- **No production writes were performed in Phase 0.** All probes were unauthenticated GETs (health 200; auth-gated routes 401).

## 3. Current device-auth & session architecture (SaaS @ `ee13199c`)

### 3.1 Account (human) identity — reuse-ready

| Path | File | Verified behavior |
|---|---|---|
| `POST /api/v1/auth/login` | `src/app/api/v1/auth/login/route.ts` | Rate-limit 20/min; constant-time compare (SHA-256 digest + `timingSafeEqual`); malformed JSON → 400 `VALIDATION_ERROR`; issues JWT access + single-use refresh |
| `POST /api/v1/auth/refresh` | `src/app/api/v1/auth/refresh/route.ts` | DB-backed rotation (`RefreshToken` table, `DbRefreshTokenStore` — serverless-safe, incident fix `56fdd95`); stable codes **`DEVICE_REFRESH_INVALID` / `DEVICE_REFRESH_REPLAYED` / `DEVICE_REFRESH_EXPIRED`** (all 401) |
| `POST /api/v1/auth/logout` | `…/logout/route.ts` | revokes jti row (every instance sees it) |

`withAuth` (`src/lib/api/with-auth.ts`) resolves `Principal { userId, shopId, role, email, user }`. **`User.shopId` is a single FK — the data model is one shop per owner today**, so "select shop if multiple" collapses to "resolve the owner's shop" (`repos.shops.getByOwner`). Multi-shop selection is not required by the current schema.

### 3.2 Device identity — issuance paths

| Path | File | Notes |
|---|---|---|
| `POST /api/v1/agents/register` | `src/app/api/v1/agents/register/route.ts` | **Account-authed** (`withAuth`). Entitlement: first device free, `multi_device` feature for more — pre-check **plus post-insert TOCTOU reconciliation** (over-limit device disabled + rejected). Token = 32-byte CSPRNG hex, only `v2:` HMAC hash stored, plaintext returned **once**. **Gaps:** no audit event on *success*, no idempotency/duplicate guard (same PC can mint two rows), create+update not one transaction |
| `POST /api/v1/companion/pairing/begin` | `…/companion/pairing/begin/route.ts` | Shopkeeper-authed; mints 64-hex single-use `PairingTicket` (SHA-256 hash stored, 5-min TTL) |
| `POST /api/v1/companion/pair` | `…/companion/pair/route.ts` | **Unauthenticated** (ticket is the auth); atomic consume (`status='active'` first-wins, 409 on race); 10/min rate limit; audit-logged; mints device token |
| `POST /api/v1/companion/token/rotate` | `…/companion/token/rotate/route.ts` | Authenticated rotation (writes `prevTokenHash` + 10-min grace) |

### 3.3 Device credential verification

`withDeviceAuth` (`src/lib/api/with-auth.ts:234`):
- Bearer device token → lookup by `v2:` hash, then legacy bare-hex hash, then `prevTokenHash` inside the 10-minute grace window (grace credential is **read-only**, `PREVIOUS_CREDENTIAL_ALLOWED` allowlist, code `TOKEN_OVERLAP_READ_ONLY`).
- Stable rejection codes: **`DEVICE_TOKEN_MISSING` / `DEVICE_TOKEN_INVALID` (401)**, **`DEVICE_DISABLED` (403)** — deliberately indistinguishable between deleted-row / pepper-rotated / grace-expired (no enumeration oracle); server logs the triage category (`unknown-token` / `device-disabled` / `token-overlap-read-only`), never token material.
- `POST /api/v1/agents/token` — device token → short-lived shop-scoped `staff` JWT for the Socket.IO mini-service.

### 3.4 Pepper & hashing

`src/lib/api/device-token.ts` — `v2:` = HMAC-SHA256(`DEVICE_TOKEN_PEPPER`, token); env pepper ≥16 chars, **fail-fast at container build in production** (`AUTH_CONFIGURATION_ERROR`, 500); legacy pepper only verifies pre-Phase-C hashes, never written by new code; timing-safe compare; migration path = authenticated rotate only.

### 3.5 Device lifecycle, sync, heartbeat

- **Heartbeat:** `POST /api/v1/agents/heartbeat` (device-authed) — presence + graded tiers + `syncHint { cursor, dirty }` (Phase 5 v2, commit `de201e94`).
- **Jobs:** `agents/jobs/pending`, `claim` (atomic lease + `claimVersion` stale-report rejection — Phase 7 step 1, commit `ee13199c`), `lease/renew`, `received`, `release`, `pullback`, `status`.
- **Sync:** `sync/pull|push|status` + `companion/shop-snapshot`; transactional `SyncEvent` outbox with per-shop monotonic `rev` cursor (`src/lib/sync/outbox.ts`); `DeviceSyncState` per `(shopId, deviceId)` with ISO cursor; stale-cursor → full snapshot fallback.
- **Revoke:** `DELETE /api/v1/agents/[id]` (owner-authed, tenant-checked): requeues `queued` jobs (`printing` jobs untouched), deletes `DeviceCommand` rows (FK RESTRICT), deletes the agent row → token hash gone = revoked. Same for `DELETE /api/v1/shops/me/devices/[deviceId]`. Audit-logged.
- **Device list:** `GET /api/v1/shops/me/devices` (owner-authed).
- **MISSING (gap G-1):** no current-device status endpoint — no `GET /api/v1/agents/me` and `GET /api/v1/agents/[id]` does not exist (only DELETE).

### 3.6 Database schema (`prisma/schema.prisma`, verified lines)

- `PrintAgent` (:365) — `tokenHash`, `prevTokenHash`, `tokenRotatedAt`, `lastSeenAt`, `isOnline`, `isEnabled`, `kind PC|MOBILE`, `platform`, `appVersion`, `capabilities JSON`, `agentName`.
- `PairingTicket` (:403) — single-use, `ticketHash @unique`, `status active|consumed|expired|revoked`, TTL.
- `RefreshToken` (:184) — `jti` PK, `expiresAt`, swept by cron (serverless replay guard).
- `DeviceCommand` (:425), `DeviceSyncState` (:573), `SyncEvent` (:595), `AuditLog` (:461), `Subscription` (entitlement source).
- **No `deviceId`/machine-identity column** on `PrintAgent` (gap G-3: nothing prevents the same physical PC accumulating multiple rows; nothing marks "this is the row this PC minted" server-side).

## 4. Current implementation (PrintEXE @ `9b514f26`)

### 4.1 Login UX today (`src/PrintShopCompanion.App/ViewModels/LoginViewModel.cs`)

Three paths, in current priority order:
1. **Pairing-ticket paste (current default/recommended):** 64-hex ticket from the web dashboard → `POST /companion/pair`. Deep-link `printshop://pair?ticket=…` pre-fills only (never auto-consumed).
2. **Paste device token (legacy fallback):** validate + DPAPI-store.
3. **Email + password (labeled "legacy, NOT recommended for PrintEXE"):** `HttpShopBackend.LoginAsync` → `/api/v1/auth/login`, merges session into the stored credential bundle, starts local pipeline only.

**The redesign inverts exactly this priority order** — email/password becomes the primary journey; ticket/token paste becomes an explicitly-labeled recovery path. Cross-field input classification already exists (`PairingInputClassifier`, `PairingSecretSanitizer`).

### 4.2 Credential persistence

`src/PrintShopCompanion.Infrastructure/Storage/DeviceTokenStore.cs` (implements `ICredentialStore`):
- DPAPI `CurrentUser` scope, `%LocalAppData%\PrintShop\Companion\Security\device.dat` (+ v0.4.7→v0.5 auto-migration).
- Atomic write: temp file → `.bak` of existing → same-volume rename → round-trip decrypt verify → restore `.bak` on failure.
- `StoredCredentials { Session, DeviceToken }` — **one bundle, two independent fields**; save paths use merge semantics (`existing with { Session = … }`) so saving a session never wipes the device token and vice versa. Independent *logical* lifetime; single physical file.

### 4.3 Backend clients

- `HttpShopBackend` (`Infrastructure/Backend/HttpShopBackend.cs`): `LoginAsync` (:83), **`RefreshAsync` (:108, single-flight keyed by token — incident fix `e4c3456`)**, **`RegisterDeviceAsync(machineName, os, version)` — the account-authed `/api/v1/agents/register` client ALREADY EXISTS** (today used only by auto-repair), session restore, device-list calls.
- `HttpPrintShopBackend`: `PairWithDeviceTokenAsync` (validate + DPAPI-persist before returning), `PairWithTicketAsync`, `RestoreAsync` + `LastRestoreWasAuthRejection` (distinguishes 401-rejection from network failure), `ServerAgentId` capture, `DeviceTokenRejectedException` (v1.0.2 typed rejections).
- `DeviceSlotRecovery.DisableOfflineRowsAsync` — disables *offline* device rows via the API.

### 4.4 Startup sequence (`src/PrintShopCompanion.App/App.xaml.cs:321–458`)

Window shows first → background restore task:
1. Device-token restore (`HttpPrintShopBackend.RestoreAsync`).
2. Legacy session restore (if no device token).
3. **Auto-repair re-pair (`TryAutoRepairPairingAsync`, :1110):** on *confirmed 401* (never network/5xx; never `DEVICE_DISABLED`) + valid session (auto-refreshed if expired) → disable this machine's stale offline rows (widening to ALL offline rows on `ENTITLEMENT_REQUIRED`, retry once) → `RegisterDeviceAsync` → validate + persist.
4. Navigate: paired → Overview; session-only → Overview (cloud services stay stopped, honest unpaired state); neither → stay on Login with reason.
5. `StartLocalPipelineAsync()` (local queue only) — then heartbeat/command-poll/Socket.IO **only if `devicePaired`** (endless-401 lesson). Mid-session 401 circuit breaker stops timers + clears dead credential + returns to pairing state.

**This auto-repair path is what the new spec retires as a *silent* behavior:** it disables other device rows and mints replacement devices without an explicit user decision. The same primitives (session → `RegisterDeviceAsync` → validate → persist) become the **explicit "Link this device" button** in the new Device Link page.

### 4.5 Navigation & views

`NavigationService` + `MainViewModel`; views: Login, Setup (3-step website-centric wizard: Welcome → "Pair with shop" (click Add this PC on the *website*) → done), Overview, Orders, OrderDetails, PrintQueue, Printers, Settings, SyncCenter, Diagnostics, Dashboard. **No Device Link view exists (gap G-6).**

### 4.6 Local durability (unchanged by this redesign, verified present)

SQLCipher queue (`SqlitePendingOpsQueue`, `SqlCipherInitializer`), `SyncEngine` (REST authoritative + Socket.IO wake-up), `FileRetentionManager`, spooler watcher with P/Invoke export-name gates, SumatraPDF pipeline, `DeviceTokenRedactor` (secret redaction in logs).

## 5. Incident classification (2026-12-01 device-auth failure)

Full report: `docs/DEVICE-AUTH-INCIDENT-2026-12-01.md` (in-repo). Re-verified classification:

| Cause | Classification | Status |
|---|---|---|
| RC1 per-instance refresh replay guard (serverless) | **CONFIRMED** — root cause of session deaths, blocked auto-repair | Fixed `56fdd95` (DB-backed `RefreshToken`), deployed; live-session migration cost = one fresh login per session (documented) |
| RC2 device token hash matched no `PrintAgent` row (deleted by dashboard / pepper change / grace expiry) | **UNKNOWN for the affected device** — not determinable from code; requires authorized production DB read (NOT available in this environment — only `.env.example` exists locally, no production `DATABASE_URL`) | Client-side handling correct; with RC1 fixed, recovery is now possible. *Phase 8 action: read-only `PrintAgent` inspection for shop `e5229d39-b9d6-4c32-a4bf-efd1ea5c7c04` via authorized access.* |
| RC3 no single-flight refresh | **CONFIRMED** | Fixed `e4c3456` |
| RC4 `WinspoolClosePrinter` P/Invoke entry point | **CONFIRMED** | Fixed `6832701` + export-name gate in CI |
| RC5 sync semantics hid failures; DiagnosticsService not in DI | **CONFIRMED** | Fixed `46fdab3` + `a01d395` |
| Scope | RC1 was **production-wide** (every session, web + PrintEXE, died at first 15-min refresh); RC2 device-specific | — |

Honest verification limits (carried from the incident report, still true): live pairing on a real Windows machine, physical printing, and in-place upgrades were **not** exercised in this Linux environment — Windows CI (build + MSI validation) is green on HEAD.

## 6. Gap analysis vs. target Device-Link UX (drives Phases 2–5)

| # | Gap | Repo | Phase |
|---|---|---|---|
| G-1 | No current-device status endpoint (`GET /api/v1/agents/me`) — Device Link needs server-validated link status, last heartbeat, credential status | SaaS | 2 |
| G-2 | Register route: no success audit event; create+update not transactional; no idempotency | SaaS | 2 |
| G-3 | No stable machine identity on `PrintAgent` — same PC can silently accumulate rows; no way to mark "this row belongs to this PC" for dedupe/re-link | SaaS + PrintEXE | 2/3 |
| G-4 | Login journey inverted: ticket/token paste is default; email/password is "legacy" | PrintEXE | 3 |
| G-5 | No Device Link page (States A–E), no shop/device/connection status surface, no explicit Link/Unlink/Reconnect actions | PrintEXE | 3 |
| G-6 | Silent auto-repair registers replacement devices and disables other rows without an explicit user decision — must become an explicit, confirmed action | PrintEXE | 3/4 |
| G-7 | No explicit authentication state machine (`SignedOut/Authenticating/AuthenticatedUnlinked/LinkingDevice/Linked/Reconnecting/SessionExpired/DeviceRejected/DeviceDisabled/NetworkUnavailable`) — current logic uses implicit boolean flags in `App.xaml.cs` | PrintEXE | 4 |
| G-8 | Sign-out vs unlink semantics not surfaced in UI (sign-out must preserve device credential; unlink must revoke server-side first, then clear local) | PrintEXE | 3/4 |
| G-9 | Production deployment SHA unverifiable from this environment | Ops | 8 |

**Already satisfied by the existing implementation (no rework needed):** two-identity model (account JWT ≠ device token), CSPRNG token + hash-only storage + return-once, DPAPI CurrentUser persistence with atomic writes, stable auth error codes on both sides, DB-backed refresh rotation + single-flight client, entitlement enforcement with TOCTOU reconciliation, tenant isolation on every device route, heartbeat/sync/lease/claim infrastructure, audit on revoke, secret redaction.

## 7. Baseline decision record (for Phase 1–2 architecture)

1. **Reuse, don't rebuild:** the account-authed registration endpoint and its client already exist; the Device Link flow is an explicit UX over `/api/v1/agents/register` — no new auth provider, no second password system.
2. **One shop per owner today** (`User.shopId` FK) — shop selection UI is conditional (render only if the account model ever becomes multi-shop); `getByOwner` remains the resolver.
3. **Pairing-ticket flow stays** as an explicitly-labeled recovery/migration path (backward compatible), demoted from default.
4. **Auto-repair is retired as a silent behavior** and re-born as the explicit "Link this device" action with confirmation; slot-freeing (disabling stale offline rows) requires visible consent.
5. **Authority boundaries unchanged:** SaaS owns shop/device/order/job/payment state; PrintEXE owns local queue, printer config, execution evidence. A local job is never "authorized to print" without server-side payment verification (already enforced by claim eligibility + lease).

## 8. Safety record for this phase

- Read-only probes against production (200/401 responses only) — **no production writes**.
- No repository resets, force-pushes, or discarded work (both trees were and remain clean).
- No secrets printed, committed, or logged (env inspection listed variable NAMES only; the GitHub token in remote URLs was never echoed).
- No CI status claimed without inspection: both mains' latest runs listed in §1.

## 9. Next phase

Phase 1 — open-source architecture research (MeshCentral, Syncthing, CUPS, NATS, **Tailscale, RustDesk** — the last two are new requirements beyond the prior `docs/engineering/OPEN_SOURCE_SYNC_RESEARCH.md` which covered the first four) → `docs/device-linking/OPEN-SOURCE-RESEARCH.md` (originally `OPEN-SOURCE-ARCHITECTURE-RESEARCH.md`, renamed post-merge) → architecture, API contracts, threat model, and state-machine documents.

---

## 10. Post-merge re-verification addendum (2026-12-01T22:10Z, fresh baseline)

Recorded after the program's merge, re-verifying every §1 datum against the live state (the discipline this document was written under, applied again):

| Datum | Post-merge state (verified) |
|---|---|
| SaaS `main` | `8ab9f191b24c2fad46b0c6ea9e9f47c0b2863217` — squash merge of PR #23 (head `b249a8c`, 5 commits, 16 files, +1813/−74), merged 2026-12-01T21:48:00Z |
| PrintEXE `main` | `6fd6cc1eefd9130a2e819a42f3839c2440931464` — squash merge of PR #4 (head `877a538`, 8 commits, 21 files, +2719/−100), merged 2026-12-01T21:48:16Z |
| SaaS post-merge CI on `8ab9f19` | **all green**: `CI` (validate) ✓, `site-audit` ✓, `Migration Integrity` ✓ (push event, 21:48:03Z) |
| PrintEXE post-merge CI on `6fd6cc1e` | **all green**: `windows-build` ✓ (run 46752909046); `msi-validation` ✓ (run 46752909030 — MSI build ×2 + error-1606 preflight + installation matrix A–J + launch + metrics + secret scan, completed 22:11:40Z) |
| Production `https://printelyx.cc.cd` | **live and healthy**: `GET /` 200 (Vercel `hkg1`); `GET /api/v1/ready` → `ready:true`, database (Prisma) + storage (Supabase) both healthy; **`GET /api/v1/agents/me` (unauthenticated) → 401 `{code:"DEVICE_TOKEN_MISSING"}`** — the Phase-2 endpoint is deployed (behavioral proof the merged code is live; the endpoint and this error code did not exist before this merge); `POST /api/v1/agents/register` (unauthenticated) → 401 `UNAUTHORIZED` (account gate live) |
| Gap G-9 (deployment SHA unverifiable) | **Resolved behaviorally**: the new endpoint + new error codes answering in production prove the `8ab9f19` code is deployed; a direct Vercel-deployment-SHA query remains unavailable from this environment (no Vercel API token) — recorded as the honest residual |
| Local working trees | SaaS worktree + PrintEXE clone clean at merge SHAs; primary clone rebased onto `8ab9f19` (local checkpoint commit preserved, rebase not force-push) |
| Production data | untouched — probes were 200/401 responses only; no writes, no device rows created or revoked, no pepper or secret changes |

All original gaps G-1…G-9 are closed by the merged implementation (per-phase evidence: `IMPLEMENTATION-REPORT.md`; release gates: `RELEASE-VALIDATION.md`).
