# Printelyx — System Architecture

**Repository:** `Arjunyadavsoma/printshop-saas` · **Audited HEAD:** `ba30b6c` (clean tree) · **Date:** 2026-12-12
**Method:** read-only inspection. Every claim below is evidenced by file path; nothing is assumed. Companion documents: `DATABASE-RELATIONSHIP-MAP.md` (per-model audit), `DATA-OWNERSHIP.md` (invariants), `API-CONTRACTS.md` (surface inventory), `docs/security/SECURITY-REVIEW.md` (authorization audit).

---

## 1. Applications inventory

| # | Application | Location | Stack | State |
|---|---|---|---|---|
| 1 | Consumer website | `src/app` (public + `/o/*` + `/auth/*` + `/profile` + `/orders`) | Next.js 16 App Router, React 19, Tailwind 4, shadcn/ui | COMPLETE (Phase 0 §3.1-3.3) |
| 2 | Shopkeeper website | `src/app/shop/**` (+ `/console` legacy SPA) | same | COMPLETE; `/shop/staff` placeholder (P2-6) |
| 3 | Admin website | `src/app/admin/**` + `/console` (platform ops) | same; Edge HMAC cookie gate `src/middleware.ts:51-72` | COMPLETE; users page read-only (P2-8) |
| 4 | Consumer Android (RN) | `mobile-apps/apps/consumer` | React Native 0.76.9 / Expo SDK 52 | Shipped v1.0.0 (tag); Google sign-in return path broken (P1-3) |
| 5 | Shopkeeper Android (RN) | `mobile-apps/apps/shopkeeper` | same | Shipped v1.0.0 (tag) |
| 5b | Legacy Capacitor wrapper | `android-app/` | Capacitor 6 WebView of `https://printelyx.cc.cd` | LIVE — the only app marketed on `/download-app`; superset of RN consumer today |
| 6 | PrintEXE Windows desktop | `desktop-app/` ("Printelyx Companion") | .NET 10 WPF, CommunityToolkit.Mvvm 8.4, SumatraPDF, DPAPI token store | Live; claims via legacy `/status`, not v2 lease (§6) |
| — | Bun reference print agent | `mini-services/print-agent` | Bun CLI daemon | Dev/reference; no CI |
| — | Node native-printer service | `mini-services/native-printer` | Node loopback :32192 + IPP | **What `/download-app` actually serves as "PrintEXE Desktop Agent"** (`src/app/api/v1/downloads/native-printer/route.ts`) |

**Duplication register (owner decisions open):** two consumer Android apps (Capacitor vs RN — P1-5), two shopkeeper web surfaces (`/console` vs `/shop`), three print agents (WPF vs Bun vs Node), two packages named `core` (`@platform/core` server vs `@printelyx/core` mobile SDK). Full analysis in `docs/audit/ARCHITECTURE-AND-DATABASE-AUDIT.md` §5.

---

## 2. Backend APIs

- **205 route files / 230 handlers** under `src/app/api/v1/**` (+ unversioned `/api/shops*` public discovery family; two versioning regimes coexist — see `API-CONTRACTS.md`).
- **Adapter architecture invariant** (verified in `src/lib/container.ts`): business logic imports only `@platform/core` interfaces; concrete adapters in `@platform/adapters`; composition at boot:
  - **Storage:** in-memory, local-disk, R2, S3, Supabase, disabled (`packages/adapters/src/storage/`)
  - **Payment:** UPI deep-link (default), Razorpay, PhonePe, Paytm, ToroPay
  - **Email:** Resend, stub (dev)
  - **Cache:** in-memory, Upstash
  - **Realtime:** in-memory, socket.io relay (`mini-services/realtime-service` :3003, `/emit` :3004)
- **Route guards:** `withAuth` (JWT + DB user reload + stale-shop defense), `withDeviceAuth` (hashed device token), `withAdminGate` (permission registry), `withOrderAccess` (constant-time customer token), `withConsoleAuth`. Two verified bypasses: `shops/me/jobs` + `jobs/[jobId]/resolve` (SECURITY-REVIEW §2).

## 3. PostgreSQL (Supabase)

- Production: Supabase project `duyharicyurufmsjyhgs` — direct host `db.duyharicyurufmsjyhgs.supabase.co:5432` is **IPv6-only (AAAA, no A)**; builders are IPv4-only → the historical P1001. Runtime uses the dual-stack pooled host (`aws-0-*.pooler.supabase.com`). `scripts/db-ready.mjs` (DIRECT→pooled precheck) is now a mandatory build gate (`scripts/vercel-build.sh`).
- **54 models / 42 migrations / 12 ensure-*.sql convergence scripts / `prisma/pg-constraints.sql`** — full audit in `DATABASE-RELATIONSHIP-MAP.md`. Headline: `_prisma_migrations` does NOT describe the real production database (P0-1 reconciliation runbook); `CustomerResetToken` verified missing in production 2026-12-12 09:19 UTC.

## 4. File storage

- Production: R2/S3 presigned URLs (900 s expiry, minted per job-claim — `src/lib/queue/claim-service.ts:107-118`); agent verifies SHA-256 of downloaded bytes before printing (`PrintFile.sha256`, task-level `taskPdfSha256`).
- Dev: local-disk / in-memory adapters; `storage/get` is dev-only + HMAC capability (`src/app/api/v1/storage/get/route.ts:24-33`).
- Retention: `FileCleanupTask` after_receipt (15-min grace) / after_collect / shop `retentionHours` (default 24 h); `docs/security/FILE_RETENTION_POLICY.md`. Uncollected/cancelled orders purge files; the DB row keeps the key for audit.

## 5. Authentication (three independent chains)

| Chain | Subjects | Credential | Revocation |
|---|---|---|---|
| Shopkeeper | `User` (owner/staff) | JWT access (15 min) + single-use refresh rotation (`RefreshToken` jti store, 30-day TTL) | refresh revoke on password change/reset; logout revokes jti |
| Consumer | `CustomerAccount` (separate table BY DESIGN — same Google account can be shopkeeper AND customer) | JWT + refresh; or 128-bit/6-char `customerToken` per order (the token IS the credential for `/api/v1/o/[token]/**`) | reset revokes customer refresh tokens; can never touch a User row |
| Admin | `User` with `isAdmin`/`isSuperAdmin` | password + TOTP 2FA (RFC 6238, AES-256-GCM secret, replay prevention) → DB-backed session cookie (jti = row id) + optional admin Bearer JWT | DB session delete (logout/password change); Edge middleware + in-route re-validation (layered) |

Devices authenticate separately: pairing ticket (single-use, 5-min, SHA-256) → long-lived device token (only HMAC hash stored; 10-min rotation grace); `POST /api/v1/agents/token` optionally exchanges it for a short-lived JWT (used by the Bun agent; the WPF app does not).

## 6. Print execution & device synchronization

- **Durable queue = `PrintJob` table.** v1 legacy claim: `POST /agents/jobs/[id]/status {status:'printing'}` (first-claim-wins, server-enforced state machine). v2 (mobile executor): `POST /agents/jobs/[id]/claim` with 60-s lease + optimistic `version`; `/lease/renew` every 15 s. **Lease expiry before PRINTED → UNCERTAIN (never auto-retried)** (`src/lib/queue/claim-service.ts:8, 275`). `recoverStaleJobs` moves stuck `printing` jobs to `needs_review`, never requeues (`src/lib/services/durable-queue.ts:33`).
- **Transactional outbox:** `SyncEvent` rows appended in the SAME transaction as the order/job mutation; per-shop monotonic `rev` from `Shop.syncRev` (atomic increment; `(shopId, rev)` UNIQUE is the monotonicity guarantee). Devices pull `GET /companion/shop-snapshot?cursor=R`; cursor older than the retained window → `deltaSafe:false` → full snapshot. Pruned by the daily cleanup cron.
- **Command channel:** `DeviceCommand` persisted → validated against `src/lib/commands/catalogue.ts` allowlist → delivered by poll; outcomes include `outcome_unknown` (honest uncertainty). Printer desired-config ack protocol: `desiredConfigRev` vs `configAckRev` — a server-accepted command never implies applied configuration.
- **PrintEXE specifics:** DPAPI token store (`%APPDATA%\Printelyx\token.bin`) — **no SQLCipher/SQLite anywhere in desktop-app** (the Phase 0 report's SQLCipher mention was wrong; evidence: grep for sqlite/SQLCipher in `desktop-app/` = zero hits, `TokenStore.cs:18-50`). Crash recovery: unreported outcomes persisted to `pendingReport.json`, replayed once on next start (`JobOrchestrator.cs:399-419`). Uncertain prints: the WPF app reports binary `completed|failed` — the 5-min SumatraPDF timeout is reported `failed` (a mislabel the server records as failed, not needs_review) — the "never auto-reprint" invariant holds because nothing auto-requeues; manual reprint is explicit from History.

## 7. Notifications

- In-app `Notification` rows per shop (`/api/v1/shops/me/notifications`); realtime fan-out via socket.io relay (`mini-services/realtime-service`); e-mail via Resend adapter (stub in dev). MessageChannel adapters (WhatsApp/SMS) are placeholders for later (`schema.prisma:1100-1101`).

## 8. Background jobs

| Job | Trigger | Semantics |
|---|---|---|
| Payment reconciliation | cron 02:00 UTC + GitHub scheduler (primary) | stale attempts >10 min; provider status API; `CRON_SECRET` bearer; fail-closed |
| Cleanup | cron 03:00 UTC | expired leases → uncertain (never auto-retried), stale devices → offline, SyncEvent pruning, quote-snapshot sweep + redemption release, RefreshToken TTL sweep |
| Upload janitor | cron 04:00 UTC | expired UploadSession/Chunk |
| Webhook inbox replay | reconciliation cron | matches verified callbacks to PaymentAttempts |
| Startup recovery | container boot | `recoverStaleJobsOnStartup` (once per instance; test-mode skip) |

## 9. Deployment infrastructure

- **Vercel** (region `bom1`), build `scripts/vercel-build.sh`: provider sanity → `db-ready.mjs` precheck (DIRECT→pooled, mandatory) → guarded `prisma migrate deploy` (**all failures FATAL since `6e67b16` — never silently skipped**) → idempotent ensure tier → `verify-auth-schema.mjs` hard gate → `next build`. `db push` removed from production.
- Production URL `https://printelyx.cc.cd` currently sits behind Vercel Attack Challenge (403 on scripted probes) — deployment state of `ba30b6c` UNVERIFIED from sandbox; P0-1 runbook pending owner action.
- Secondary targets: `render.yaml` (3 free-tier services incl. realtime), `docker-compose.yml` (local PG/redis/minio/mailpit).
- CI: 9 workflows (web CI, site-audit, migration-integrity, mobile-ci, consumer-build, shopkeeper-build, build-android, build-desktop, cleanup-cron).

## 10. Dependency rules (enforced invariants)

1. Business logic imports only `@platform/core` interfaces; adapters composed at boot (`src/lib/container.ts`).
2. Mobile apps consume only `@printelyx/mobile-sdk`-style shared core (`mobile-apps/packages/core`) — pricing stays server-authoritative; the RN consumer shows an estimate only ("real page count comes from backend after upload", `PrintStudioScreen.tsx:39-47`).
3. Devices never receive secrets: job payloads carry presigned URLs (900 s) + SHA-256; the device token never leaves the machine (WPF) or is exchanged for a short-lived JWT (Bun agent).
4. Web `localStorage` tokens vs RN SecureStore vs desktop DPAPI — three storage models, one refresh endpoint (`/api/v1/auth/refresh`); divergences documented in SECURITY-REVIEW/API-CONTRACTS (Capacitor-after-refresh persistence bug, `auth-context.tsx:222-223`).

## 11. Top architectural risks (from this audit)

1. **P0 — production database reconciliation** (`_prisma_migrations` ≠ real DB; `CustomerResetToken` missing).
2. **P2 — inline-auth bypass** on two job endpoints, amplified by refresh-rotation-without-user-read.
3. **P2 — cross-tenant job claim** (`agents/jobs/[id]/claim` does not scope by shopId — SECURITY-REVIEW §5).
4. **P1 — client duplication decisions** (two consumer Android apps, three print agents, two `core` packages).
5. **P2 — Gmail OAuth state trusts shopId from state** (cross-tenant config poisoning; becomes P2-active when the reconciliation engine ships).
