# PRINTELYX FEATURE 6-2 — STAGING INFRASTRUCTURE PROVISIONING

> Generated: 2026-11-29 · Branch: `staging-release` (clean, based on `origin/main` @ `0595201`)

## 1. Executive summary

Feature 6.1 completed local validation (40/40 API, 1066 unit, 4/4 edge, 36/36 browser, production build clean). Feature 6.2 establishes the clean release branch and prepares the staging architecture for deployment.

**Git release branch `staging-release` is prepared and verified.** It is based on `origin/main` (`0595201`) with exactly 4 cherry-picked commits (3 Feature 6.1 commits + 1 type-fix), excluding the accidental screenshot commit `c977a7b`. All tests pass on the clean branch (82/82 test files, 1066 tests, 0 failures, production build 135/135 pages).

**External staging infrastructure is NOT provisioned.** Provisioning requires dashboard access to Vercel, Supabase, Clerk, Google Cloud Console, payment providers, and DNS management — none of which are available in this session. This document provides the complete architecture + exact manual setup instructions for each blocked dependency.

**Production is untouched.** `origin/main` remains at `0595201`. No pushes, no deployments, no data mutations.

## 2. Git release audit (Phase 1)

### Commit inspection (actual contents verified, not assumed from messages)

| Commit | Message | Files changed | Classification | In release? |
|---|---|---|---|---|
| `c977a7b` | `7facf9cf-1775-4e56-8b89-8133dd3a650c` (UUID) | 1 file: `upload/Screenshot_20261128_203726_PrintShop Companion.jpg` (423KB binary) | **ACCIDENTAL** — platform auto-commit of a chat screenshot into the customer upload dir | **EXCLUDED** |
| `a798722` | `fix: Feature 6.1 staging validation — 3 defects fixed + 9 validation docs` | 4 source files (`upload-sessions.ts`, `complete/route.ts`, `order.repository.ts`, `order.ts`) + 9 doc files | **INTENDED** — S7/S9/K2 fixes + Feature 6.1 documentation | **INCLUDED** (cherry-picked as `32b9071`) |
| `e8127d7` | `fix: tsconfig exclude tmp/ (production build) + add realtime expiry/janitor tests` | `tsconfig.json` (exclude `tmp/`) + `src/lib/pipeline/upload-sessions-realtime.test.ts` (new, 174 lines) | **INTENDED** — production build fix + edge-case tests | **INCLUDED** (cherry-picked as `b9e1ae2`) |
| `feda5dc` | `docs: updated Feature 6.1 release report` | `docs/PRINTELYX-FEATURE-6-1-RELEASE-REPORT.md` (245 insertions, 108 deletions) | **INTENDED** — updated release report with separate test-level results | **INCLUDED** (cherry-picked as `52a1870`) |

### Clean staging branch

```
staging-release branch history:
52a1870  docs: updated Feature 6.1 release report
8f6e0e3  fix: NODE_ENV type assertion in realtime test (read-only property)
b9e1ae2  fix: tsconfig exclude tmp/ + add realtime expiry/janitor tests
32b9071  fix: Feature 6.1 staging validation — 3 defects fixed + 9 validation docs
0595201  fix: Feature 6 — all 15 customer-journey defects stabilized + marketplace polish  ← origin/main
```

- **Base:** `origin/main` (`0595201`) — verified via `git merge-base staging-release origin/main`
- **Commits:** 4 on top of origin/main (3 cherry-picked + 1 type-fix amendment)
- **c977a7b excluded:** verified via `git log --oneline | grep 7facf9cf` (no match)
- **Screenshot file absent:** verified via `git ls-files | grep Screenshot` (no match)
- **Original `main` branch preserved:** local `main` still has all 5 commits (c977a7b + a798722 + e8127d7 + feda5dc + the type-fix) — fully recoverable
- **No force-push:** `origin/main` unchanged at `0595201`; `staging-release` not pushed

### Tests on the clean branch (verified)

| Check | Result |
|---|---|
| `tsc --noEmit` (source only) | 0 errors |
| `bun run lint` | 0 errors, 8 pre-existing warnings |
| `bun run test` (unit suite) | 82/82 test files pass, 1066 tests pass, 4 skipped, 0 failures |
| Edge tests (`upload-sessions-realtime.test.ts`) | 4/4 PASS (E1-E4: real-time expiry, janitor, idempotent re-finish, legacy path) |
| `bunx next build` (production) | ✓ Compiled successfully, 135/135 pages, exit 0 |
| `prisma validate` | Valid |

## 3. Infrastructure dependency checklist (Phase 2)

### Inspection summary

| Component | Inspected | Key findings |
|---|---|---|
| Vercel config (`vercel.json`) | ✓ | Region `bom1`, buildCommand `bash scripts/vercel-build.sh`, 3 crons, security headers. No staging/preview config. |
| Supabase config | ✓ | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` — used by `SupabaseStorageAdapter` (`packages/adapters/src/storage/supabase.adapter.ts`). Production project only. |
| Prisma schema (`prisma/schema.prisma`) | ✓ | `provider = "postgresql"`, `url = env("DATABASE_URL")`. 26 migrations. P1-14: `20251124000001_mobile_executor_queue_v2` is misdated (references `Printer` table from a later migration). Two `init` migrations (`20251107000000` + `20261015172034`) suggest a chain reset. |
| Storage adapters | ✓ | `SupabaseStorageAdapter`, `R2StorageAdapter`, `S3StorageAdapter`, `LocalDiskStorageAdapter`, `InMemoryStorageAdapter`, `DisabledStorageAdapter`. Production fails fast if `STORAGE_PROVIDER=memory`. |
| Clerk config (`src/lib/clerk.ts`) | ✓ | `isClerkEnabled()` requires both `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY`. `CLERK_WEBHOOK_SECRET` for webhooks. **NOT in `.env.example`** (documentation gap). |
| Google OAuth | ✓ | `signIn.sso({ strategy: 'oauth_google', redirectCallbackUrl: '/sso-callback?for=customer', redirectUrl: '/profile?clerk=1' })`. Customer vs shopkeeper role isolation via separate session-exchange endpoints. |
| ToroPay/payment | ✓ | 5 adapters in registry: `PhonePe`, `Paytm`, `UpiDeepLink` (manual UPI + UTR, default), `Razorpay`, `ToroPay`. Webhook routes: `/api/v1/payments/{phonepe,razorpay,toropay}/webhook`, `/api/v1/payments/paytm/callback`. `PAYMENT_ENCRYPTION_KEY` encrypts per-shop credentials. |
| Webhook routes | ✓ | 3 payment webhooks + Clerk session-exchange routes. No Clerk user-event webhook route found (may need creating if Clerk user sync is required). |
| GitHub Actions (`.github/workflows/ci.yml`) | ✓ | Runs on push/PR to main. PostgreSQL 16 service container (`printshop_ci`). tsc, eslint, db push, vitest. Does NOT deploy. |
| Env-var requirements (`.env.example`) | ✓ | 14 vars listed. **Missing:** `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET`, `STORAGE_PROVIDER`, `DATABASE_PROVIDER`. |

### Dependency checklist

| # | Resource | Dashboard / service | Required configuration | Environment variable names | Credentials available? | Exact manual action required |
|---|---|---|---|---|---|---|
| D1 | Vercel staging project | Vercel dashboard (team access) | New project `printelyx-staging`, linked to GitHub repo, production branch = `staging-release`, region `bom1` | `APP_BASE_URL`, all env vars below | **NO** (no team access via `VERCEL_MCP_LIST_TEAMS`) | Create the project in the Vercel dashboard → Settings → Git → connect repo → set production branch to `staging-release` |
| D2 | Staging domain | DNS management for `printelyx.cc.cd` | CNAME `staging.printelyx.cc.cd` → `cname.vercel-dns.com` | `APP_BASE_URL=https://staging.printelyx.cc.cd` | **NO** (no DNS access) | Add CNAME record in the DNS provider for `printelyx.cc.cd` |
| D3 | Supabase staging project (database) | Supabase dashboard | New project `printelyx-staging`, region `ap-south-1`, PostgreSQL 15+ | `DATABASE_URL` (direct + pooled connection strings) | **NO** (no Supabase access) | Create project → Settings → Database → copy connection strings (direct + pooled) |
| D4 | Supabase staging storage bucket | Supabase dashboard | New private bucket `printelyx-staging-uploads` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` | **NO** | Create bucket in Storage → set private → create service role key in Project Settings → API |
| D5 | Clerk staging instance | Clerk dashboard | New Clerk application `printelyx-staging` (test mode), enable Google social connection | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_test_`), `CLERK_SECRET_KEY` (`sk_test_`), `CLERK_WEBHOOK_SECRET` | **NO** (no Clerk access) | Create application → User & Authentication → Social → Google → configure → record keys → set up webhook |
| D6 | Google OAuth staging client | Google Cloud Console | New OAuth 2.0 Client ID, redirect URIs = Clerk's Google callback URL for the staging instance | (configured in Google Cloud Console, referenced by Clerk) | **NO** (no Google Cloud access) | APIs & Services → Credentials → Create OAuth 2.0 Client ID → Authorized redirect URIs = Clerk staging Google callback URL |
| D7 | Clerk webhook (user events) | Clerk dashboard | Webhook endpoint `https://staging.printelyx.cc.cd/api/v1/webhooks/clerk`, events `user.created`, `user.updated`, `session.created` | `CLERK_WEBHOOK_SECRET` | **NO** | Clerk dashboard → Webhooks → Add endpoint → set URL + events → record signing secret |
| D8 | OAuth callback URLs | Clerk + Google | Whitelist: `/sso-callback`, `/sso-callback?for=customer`, `/profile?clerk=1`, `/shop/login?clerk=1` on the staging domain | (configured in Clerk + Google dashboards) | **NO** | Add the 4 URLs to Clerk's Allowed Redirect URIs + Google's Authorized redirect URIs |
| D9 | Payment sandbox (PhonePe) | PhonePe dashboard | Staging/test merchant credentials | `PHONEPE_WEBHOOK_USERNAME`, `PHONEPE_WEBHOOK_PASSWORD` | **NO** | Register for PhonePe test environment → record test merchant ID + keys → configure webhook URL |
| D10 | Payment sandbox (Razorpay) | Razorpay dashboard | Test mode keys + webhook | (per-shop credentials, encrypted with `PAYMENT_ENCRYPTION_KEY`) | **NO** | Razorpay dashboard → Settings → API Keys → Test mode → generate keys → configure webhook URL |
| D11 | Payment sandbox (ToroPay) | ToroPay dashboard | Sandbox credentials + webhook | (per-shop credentials, encrypted with `PAYMENT_ENCRYPTION_KEY`) | **NO** | Contact ToroPay for sandbox access → record test credentials → configure webhook URL |
| D12 | JWT secrets | Generated locally | 64+ char random hex per environment | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DEVICE_TOKEN_PEPPER` | **YES** (can generate) | `openssl rand -hex 48` for each → set as Vercel env vars on the staging project |
| D13 | Payment encryption key | Generated locally | 32-byte base64 | `PAYMENT_ENCRYPTION_KEY` | **YES** (can generate) | `openssl rand -base64 32` → set as Vercel env var |
| D14 | Cron + realtime secrets | Generated locally | 32+ char random | `CRON_SECRET`, `REALTIME_EMIT_SECRET` | **YES** (can generate) | `openssl rand -hex 32` for each → set as Vercel env vars |
| D15 | Clerk env vars in `.env.example` | Documentation fix | Add Clerk key placeholders | (documentation only) | **YES** | Add `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_REPLACE`, `CLERK_SECRET_KEY=sk_test_REPLACE`, `CLERK_WEBHOOK_SECRET=whsec_REPLACE` to `.env.example` |

**STOP boundary:** D1-D11 require dashboard access that is NOT available. D12-D15 can be done locally. Staging cannot be deployed until D1-D11 are provisioned.

## 4. Staging architecture (Phase 3)

### Isolation requirements

| Concern | Staging | Production | Shared? |
|---|---|---|---|
| Vercel deployment | `printelyx-staging` project (branch `staging-release`) | `printshop-saas` project (branch `main`) | **NO** — separate projects |
| PostgreSQL database | Supabase staging project (`printshop_staging` schema) | Supabase production project | **NO** — separate projects |
| Supabase storage bucket | `printelyx-staging-uploads` (private) | Production bucket | **NO** — separate buckets |
| Clerk instance | `printelyx-staging` (test mode, `pk_test_`/`sk_test_`) | Production (`pk_live_`/`sk_live_`) | **NO** — separate instances |
| Google OAuth client | Staging Google OAuth client (separate redirect URIs) | Production Google OAuth client | **NO** — separate clients |
| Payment credentials | Sandbox/test keys (PhonePe/Razorpay/ToroPay test mode) OR manual UPI + UTR with test UPI ID | Live payment credentials | **NO** — sandbox only |
| Webhook configuration | Staging webhook URLs (`https://staging.printelyx.cc.cd/api/v1/...`) | Production webhook URLs | **NO** — separate URLs |
| Domain | `staging.printelyx.cc.cd` (or Vercel preview URL) | `printelyx.cc.cd` | **NO** — separate domains |
| JWT secrets | Unique per staging (generated) | Unique per production | **NO** — never shared |
| Storage provider | `supabase` (staging project) OR `memory` for ephemeral preview | `supabase` (production project) | **NO** |

**Production and staging NEVER share mutable database or storage resources.** The `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` are all staging-specific on the staging Vercel project.

## 5. Database and migration strategy (Phase 4)

### Migration history

- **26 migrations** in `prisma/migrations/`
- **Two `init` migrations** (`20251107000000_init` + `20261015172034_init`) — suggests a migration chain reset
- **P1-14 blocker:** `20251124000001_mobile_executor_queue_v2` is dated 2025-11-24 but references the `Printer` table created by `20261121000000_product_phase1_models` (dated 2026-11-21). `prisma migrate deploy` aborts on a fresh DB with `P3018: relation "Printer" does not exist`.
- **Production uses `prisma db push`** (via `scripts/vercel-build.sh`) because `migrate deploy` fails on the existing production DB (schema drift + P1-14).

### Staging migration procedure

**Do NOT use `prisma db push` as a replacement for the established production migration strategy.** The production strategy uses `migrate deploy` (with timeout + fallback to surgical SQL) per `scripts/vercel-build.sh`. Staging should follow the same strategy.

1. **Resolve P1-14 first** (owner decision required):
   - Option A: Rename `20251124000001_mobile_executor_queue_v2` to a date AFTER `20261121000000` (e.g. `20261122000000_mobile_executor_queue_v2`) so the migration chain is linear.
   - Option B: Merge the migration into `20261121000000_product_phase1_models`.
   - Until P1-14 is resolved, `migrate deploy` will fail on a fresh staging DB.

2. **Apply migrations to staging DB** (with a DIRECT, non-pooled `DATABASE_URL`):
   ```bash
   DATABASE_URL='postgresql://postgres:<staging_pw>@db.<staging-project>.supabase.co:5432/postgres' \
   bunx prisma migrate deploy
   ```

3. **Apply the surgical SQL scripts** (idempotent — same as production):
   ```bash
   bun scripts/run-sql-file.mjs scripts/ensure-upload-tables.sql
   bun scripts/run-sql-file.mjs scripts/ensure-customer-tables.sql
   bun scripts/run-sql-file.mjs scripts/ensure-refund-tables.sql
   bun scripts/run-sql-file.mjs scripts/ensure-gmail-reconciliation-tables.sql
   ```

4. **Verify schema consistency:**
   ```bash
   # Compare staging schema to Prisma schema
   bunx prisma migrate status --schema prisma/schema.prisma
   # Check partial indexes exist
   psql -c "SELECT indexname FROM pg_indexes WHERE schemaname='public' AND indexname LIKE '%unique%';"
   ```

5. **Seed staging data** via the real registration API (tests the Feature 6 default-price-rules fix):
   ```bash
   # Register 2 staging shops via the API
   curl -X POST https://staging.printelyx.cc.cd/api/v1/auth/register ...
   ```

### Required extensions + indexes

- **Partial unique index:** `PaymentAttempt_active_order_unique` ON `PaymentAttempt(orderId) WHERE status='active'` — created by migration `20251110000000` but NOT by `db push`. Must be applied via the migration or manually.
- **No PostgreSQL extensions required** (no `pgcrypto`, `uuid-ossp`, etc. — UUIDs are generated in the application layer).

## 6. STOP boundary

**External staging infrastructure provisioning is BLOCKED on dashboard access (D1-D11).**

This session CANNOT:
- Create a Vercel staging project (no team access)
- Create a Supabase staging project (no dashboard access)
- Create a Clerk staging instance (no dashboard access)
- Create a Google OAuth staging client (no Google Cloud access)
- Get payment sandbox credentials (no provider dashboard access)
- Configure DNS for a staging subdomain (no DNS access)

**Precise manual instructions for each blocked configuration are in §3 (dependency checklist).**

**Staging is NOT operational. It has NOT been deployed or verified. Do NOT claim staging is live.**
