# PRINTELYX FEATURE 6.1 — STAGING SETUP PLAN

> Generated: 2026-11-29 · Branch: `main` · Baseline commit: `0595201` (Feature 6) + local screenshot artifact commit `c977a7b`
> Author: Feature 6.1 staging validation

## 0. Executive summary

**A dedicated, externally-isolated staging environment does NOT currently exist for Printelyx.** The only deployed environment is production (`https://printelyx.cc.cd`, Vercel, region `bom1`, auto-deployed from `origin/main` on every push). There is no Vercel staging/preview project, no staging subdomain, no separate Supabase project, no separate Clerk instance, and no payment sandbox configured.

**This is a release blocker for Feature 6.1** because the validation mandate requires testing against real staging infrastructure that is fully isolated from production — never reusing production database credentials, storage buckets, OAuth secrets, or payment credentials.

This document defines the staging architecture, enumerates every required resource/env var/dashboard action, and provides exact manual setup instructions. **Provisioning of external infrastructure (Vercel project, Supabase project, Clerk instance, payment sandbox) requires dashboard access that is NOT available in this validation session** — see §10 (Blockers). Until those are provisioned, the only isolated staging available is the **local in-container PostgreSQL staging** documented in §9, which uses zero production credentials and is sufficient for code-level integration tests, browser E2E, upload reliability, pricing, checkout, tracking, and security tests — but is NOT sufficient for Google OAuth round-trip (needs Clerk keys), real Supabase storage (needs Supabase project), or real payment settlement (which the manual-UPI+UTR flow avoids by design).

**Production is untouched by this plan.** No pushes, no migrations, no env-var changes, no data mutations against `printelyx.cc.cd` or its Supabase/Cl/payment backing services.

---

## 1. Current production topology (verified)

| Layer | Provider | Resource | Configured via |
|---|---|---|---|
| Hosting | Vercel | Project linked to `github.com/Arjunyadavsoma/printshop-saas`, region `bom1`, auto-deploy from `main` | Vercel dashboard (no `.vercel/` in repo, no team access via MCP — `VERCEL_MCP_LIST_TEAMS` returns `[]`) |
| Domain | Vercel + custom domain | `printelyx.cc.cd` | Vercel dashboard |
| Database | Supabase (PostgreSQL) | Production project (id not readable without dashboard access); pooled connection via PgBouncer | `DATABASE_URL` (Vercel env, secret) |
| Storage | Supabase Storage | Production bucket | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` (Vercel env, secrets) |
| Customer auth (Google OAuth) | Clerk | Production instance (`pk_live_…` / `sk_live_…`) | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET` (Vercel env, secrets — **NOT listed in `.env.example`, gap**) |
| Shopkeeper auth | Custom JWT (email+password) | `JwtAuthAdapter` against `Shopkeeper`/`Shop` tables | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DEVICE_TOKEN_PEPPER` (Vercel env, secrets) |
| Payments | Manual UPI + UTR (default `UpiDeepLinkPaymentAdapter`); PhonePe, Paytm, Razorpay, ToroPay adapters registered but per-shop opt-in | Per-shop `paymentMethods` config + `PAYMENT_ENCRYPTION_KEY` | `PAYMENT_ENCRYPTION_KEY`, `PHONEPE_WEBHOOK_USERNAME`, `PHONEPE_WEBHOOK_PASSWORD` (Vercel env, secrets) |
| Realtime | In-process (`SocketIoRelayRealtimeAdapter` bound to the same Next.js process; `REALTIME_PROVIDER=memory` in `vercel.json`) | — | `REALTIME_EMIT_SECRET` (Vercel env, secret) |
| Cache | In-process memory (`CACHE_PROVIDER=memory`) | — | — |
| Cron | Vercel Cron | 3 jobs: `reconcile-payments` (0 2 * * *), `cleanup` (0 3 * * *), `cleanup-uploads` (0 4 * * *) | `CRON_SECRET` (Vercel env, secret) |
| CI | GitHub Actions (`.github/workflows/ci.yml`) | `ubuntu-latest` + `postgres:16` service container on `127.0.0.1:5433` (`printshop_ci` DB); runs tsc, eslint, route-conflict check, `prisma db push`, vitest default tier, vitest postgres tier (continue-on-error due to P1-14). **Does NOT deploy.** | Repo |

### What the code enforces at boot (fail-fast, `src/lib/container.ts`)

In `NODE_ENV=production`:
- `STORAGE_PROVIDER=memory` → **FATAL** ("customer documents would be lost on restart")
- `DATABASE_PROVIDER=memory` → **FATAL**
- `DATABASE_URL` starting with `file:` (SQLite) → **FATAL**
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` missing or still the dev default (`dev-access-secret-change-me` etc.) → **FATAL**

These guards mean a staging deployment misconfigured to fall back to memory/SQLite will refuse to boot — staging MUST have real PostgreSQL + real storage + strong secrets, exactly like production.

---

## 2. Required staging resources (separate infrastructure)

| # | Resource | Staging value | Production value (do NOT reuse) |
|---|---|---|---|
| R1 | Vercel project | **NEW** project `printelyx-staging` (or preview deploys on the existing project with a staging git branch + staging env vars) | `printshop-saas` (production) |
| R2 | Vercel domain | `staging.printelyx.cc.cd` (NEW DNS CNAME → Vercel) OR the Vercel auto-generated `<project>-git-staging.vercel.app` preview URL | `printelyx.cc.cd` |
| R3 | Supabase project | **NEW** project `printelyx-staging` (separate region, separate DB, separate storage bucket) | Production Supabase project |
| R4 | Supabase database | `printshop_staging` schema on the staging project | `printshop` on production project |
| R5 | Supabase storage bucket | `printelyx-staging-uploads` (NEW, separate) | Production bucket |
| R6 | Clerk instance | **NEW** Clerk instance `printelyx-staging` (test mode, `pk_test_…` / `sk_test_…`) OR a separate "Staging" application in the same Clerk dashboard with its own redirect URIs | Production Clerk instance (`pk_live_…` / `sk_live_…`) |
| R7 | Payment sandbox | Manual UPI + UTR with a **test UPI ID** (e.g. `printelyx-staging@upi` — no real money moves; UTR is verified server-side, never auto-marks paid); OR PhonePe/Razorpay **test** keys if those providers are used | Production UPI ID / live payment keys |
| R8 | GitHub branch | `staging` branch (protected, deploys to staging project only) | `main` (deploys to production) |
| R9 | Cron | Vercel Cron on the staging project with the same 3 jobs but pointing at staging routes | Production cron |
| R10 | Secrets manager | Vercel env vars on the staging project (encrypted) — never committed to git | Vercel env vars on the production project |

---

## 3. Required environment variables (staging)

Every variable below MUST be set on the **staging** Vercel project with a **staging-specific value**. Values are never copied from production. Secret values are not listed here — only the variable names and the shape/constraints.

### 3.1 Database
| Var | Staging shape | Constraint |
|---|---|---|
| `DATABASE_URL` | `postgresql://<staging_user>:<staging_pw>@db.<staging-project-ref>.supabase.co:5432/postgres` (DIRECT, non-pooled — for migrations) AND a pooled variant `...@aws-0.<region>.pooler.supabase.com:6543/postgres?pgbouncer=true` for runtime | Supabase staging project connection string. **Must not match production.** |
| `DATABASE_PROVIDER` | `prisma` | (hardcoded in `vercel.json` env) |
| `TEST_DATABASE_URL` | `postgresql://...@<staging-project>:5432/printshop_staging_tests` | Used by the postgres test tier |

### 3.2 Storage
| Var | Staging shape | Constraint |
|---|---|---|
| `STORAGE_PROVIDER` | `supabase` | (could also be `r2`/`s3`/`local` if a separate staging bucket exists; `memory`/`disabled` only for ephemeral preview) |
| `SUPABASE_URL` | `https://<staging-project-ref>.supabase.co` | Staging Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJ...` (staging project service role key) | Staging project only |
| `SUPABASE_STORAGE_BUCKET` | `printelyx-staging-uploads` | Separate bucket |

### 3.3 Auth — Clerk (Google OAuth, customers)
| Var | Staging shape | Constraint |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `pk_test_...` (staging Clerk instance) | Test keys, never `pk_live_` |
| `CLERK_SECRET_KEY` | `sk_test_...` | Test keys, never `sk_live_` |
| `CLERK_WEBHOOK_SECRET` | `whsec_...` | From staging Clerk dashboard → Webhooks |

### 3.4 Auth — JWT (shopkeepers, email+password)
| Var | Staging shape | Constraint |
|---|---|---|
| `JWT_ACCESS_SECRET` | 64+ char random hex (`openssl rand -hex 48`) | Unique to staging, not the dev default |
| `JWT_REFRESH_SECRET` | 64+ char random hex | Unique to staging |
| `DEVICE_TOKEN_PEPPER` | 32+ char random | Unique to staging |

### 3.5 Payments
| Var | Staging shape | Constraint |
|---|---|---|
| `PAYMENT_ENCRYPTION_KEY` | 32-byte base64 (`openssl rand -base64 32`) | Unique to staging — encrypts payment provider credentials at rest |
| `PHONEPE_WEBHOOK_USERNAME` | staging webhook username | Only if PhonePe is enabled for a staging shop |
| `PHONEPE_WEBHOOK_PASSWORD` | staging webhook password | Only if PhonePe is enabled |

### 3.6 Realtime + Cron
| Var | Staging shape | Constraint |
|---|---|---|
| `REALTIME_PROVIDER` | `memory` (matches prod `vercel.json`) | Could be `socketio` if a staging relay is provisioned |
| `REALTIME_EMIT_SECRET` | 32+ char random | Unique to staging |
| `CRON_SECRET` | 32+ char random | Unique to staging — protects `/api/v1/cron/*` |
| `CACHE_PROVIDER` | `memory` (matches prod) | — |

### 3.7 App
| Var | Staging shape | Constraint |
|---|---|---|
| `APP_BASE_URL` | `https://staging.printelyx.cc.cd` (or the vercel preview URL) | Staging URL — used in email links, OAuth redirects |
| `NEXT_PUBLIC_API_BASE` | `/api/v1` | (hardcoded in `vercel.json` env) |
| `NODE_ENV` | `production` | Vercel sets this; required so the fail-fast guards activate (staging must boot with the same strictness as production) |

### 3.8 Gap: Clerk keys are NOT in `.env.example`
`.env.example` lists 14 vars but omits the 3 Clerk vars. This is a documentation gap — add them to `.env.example` (with placeholder values `pk_test_REPLACE`, `sk_test_REPLACE`, `whsec_REPLACE`) so future operators know they exist. **This is a documentation-only change, not a code change.**

---

## 4. Required dashboard configuration (step-by-step)

### 4.1 Vercel dashboard
1. Create a new Vercel project `printelyx-staging`, linked to the same GitHub repo `Arjunyadavsoma/printshop-saas` but with the **production branch set to `staging`** (not `main`). This ensures pushes to `staging` deploy to the staging project, pushes to `main` deploy to production.
2. Set the region to `bom1` (matches production for realistic latency).
3. Add ALL env vars from §3 as Vercel project env vars (mark secrets as "Encrypted"; mark `NEXT_PUBLIC_*` and `APP_BASE_URL` as "Public"). **Do not mark `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CLERK_SECRET_KEY`, `JWT_*`, `PAYMENT_ENCRYPTION_KEY`, `CRON_SECRET`, `REALTIME_EMIT_SECRET`, `DEVICE_TOKEN_PEPPER` as public.**
4. (Optional) Add a custom domain `staging.printelyx.cc.cd` via DNS CNAME to `cname.vercel-dns.com`.
5. Enable Vercel Cron for the staging project with the same 3 jobs from `vercel.json` (the staging `CRON_SECRET` protects them).

### 4.2 Supabase dashboard
1. Create a new Supabase project `printelyx-staging` in the same region as the Vercel project (`bom1` → `ap-south-1`).
2. In the SQL editor, run `scripts/ensure-upload-tables.sql`, `scripts/ensure-customer-tables.sql`, `scripts/ensure-refund-tables.sql`, `scripts/ensure-gmail-reconciliation-tables.sql` (idempotent — safe to run multiple times).
3. Run `prisma db push` with the DIRECT (non-pooled) staging `DATABASE_URL` (see §5).
4. Create a storage bucket `printelyx-staging-uploads` (private — signed URLs only).
5. Create a service role key for the staging project (Project Settings → API → `service_role` key).
6. Record the staging project's connection strings (Settings → Database → Connection string → URI, both direct and pooled).

### 4.3 Clerk dashboard
1. Create a new Clerk instance (or a new "Application" in the same dashboard) named `printelyx-staging`.
2. Enable Google as a social connection (Google → Configure → use a staging Google OAuth client — see §7).
3. Set the **Allowed Redirect URIs** to:
   - `https://staging.printelyx.cc.cd/sso-callback`
   - `https://staging.printelyx.cc.cd/sso-callback?for=customer`
   - `https://staging.printelyx.cc.cd/profile?clerk=1`
   - `https://staging.printelyx.cc.cd/shop/login?clerk=1`
   - (and the Vercel preview URL variants if not using a custom domain)
4. Record `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (`pk_test_…`), `CLERK_SECRET_KEY` (`sk_test_…`).
5. Set up a Clerk webhook → `https://staging.printelyx.cc.cd/api/v1/webhooks/clerk` with events `user.created`, `user.updated`, `session.created`; record `CLERK_WEBHOOK_SECRET`.

### 4.4 Payment provider dashboards (only if not using Manual UPI)
The default `UpiDeepLinkPaymentAdapter` (manual UPI + UTR) needs **no payment provider dashboard** — it shows a UPI ID and waits for the customer to submit a UTR, which the shopkeeper verifies server-side. This is the recommended staging payment mode because no real money moves.

If a provider-specific sandbox is needed (PhonePe/Razorpay/ToroPay):
- **PhonePe:** Use the PhonePe staging environment (test merchant ID + test keys from the PhonePe dashboard). Set `PHONEPE_WEBHOOK_USERNAME`/`PASSWORD` to staging values.
- **Razorpay:** Use Razorpay test mode (test key ID + secret). Webhook URL → `https://staging.printelyx.cc.cd/api/v1/webhooks/razorpay`.
- **ToroPay:** Use the ToroPay sandbox (if available) — confirm sandbox URL with the provider.

**Never use live payment credentials on staging. Never auto-mark an order paid based on a customer-entered UTR alone — the shopkeeper must verify.**

---

## 5. Database migration procedure (staging)

The migration chain has a known issue (BUG-LIST P1-14): migration `20251124000001_mobile_executor_queue_v2` is misdated and references the `Printer` table created by the later `20261121_*` migration, so `prisma migrate deploy` aborts on a fresh database. **Staging must use `prisma db push` instead of `prisma migrate deploy`** for the initial schema, then run the idempotent surgical SQL scripts for the partial indexes that `db push` doesn't create.

Procedure (run with the DIRECT, non-pooled staging `DATABASE_URL`):
```bash
# 1. Set the DIRECT staging DATABASE_URL (not pooled — db push needs a real connection)
export DATABASE_URL='postgresql://postgres:<staging_pw>@db.<staging-project-ref>.supabase.co:5432/postgres'

# 2. Generate Prisma client
bunx prisma generate

# 3. Push the schema (creates all tables — additive, no data loss)
bunx prisma db push --skip-generate

# 4. Run the idempotent surgical SQL scripts (creates partial indexes + any tables db push missed)
bun scripts/run-sql-file.mjs scripts/ensure-upload-tables.sql
bun scripts/run-sql-file.mjs scripts/ensure-customer-tables.sql
bun scripts/run-sql-file.mjs scripts/ensure-refund-tables.sql
bun scripts/run-sql-file.mjs scripts/ensure-gmail-reconciliation-tables.sql

# 5. Seed staging data (test shops with default price rules — Feature 6 fix)
#    Use the real registration API so the default-price-rules seeding is exercised:
#    POST https://staging.printelyx.cc.cd/api/v1/auth/register with test shopkeeper accounts
```

**Rollback:** staging DB is disposable — drop and re-push. Never run destructive migrations against production.

---

## 6. OAuth callback URLs

The Clerk Google OAuth flow uses these routes (verified in `src/app/profile/clerk-customer-signin.tsx` and `src/app/sso-callback/page.tsx`):

| Step | Customer flow | Shopkeeper flow |
|---|---|---|
| 1. Click "Continue with Google" | `signIn.sso({ strategy: 'oauth_google', redirectCallbackUrl: '/sso-callback?for=customer', redirectUrl: '/profile?clerk=1' })` | `signIn.sso({ strategy: 'oauth_google', redirectCallbackUrl: '/sso-callback', redirectUrl: '/shop/login?clerk=1' })` |
| 2. Google consent | Google OAuth consent screen | Google OAuth consent screen |
| 3. Clerk callback | `https://<staging>/sso-callback?for=customer` → `<SsoCallbackClient />` completes handshake → redirect to `/profile?clerk=1` | `https://<staging>/sso-callback` → redirect to `/shop/login?clerk=1` |
| 4. Session exchange | `POST /api/v1/auth/clerk-session/customer` (touches only `CustomerAccount` table; mints JWT with `role:'customer'`, `shopId:null`) | `POST /api/v1/auth/clerk-session` (touches `Shopkeeper`/`Shop`; mints JWT with `role:'owner'`) |

**Staging OAuth callback URLs to whitelist in Clerk + Google:**
- `https://staging.printelyx.cc.cd/sso-callback`
- `https://staging.printelyx.cc.cd/sso-callback?for=customer`
- `https://staging.printelyx.cc.cd/profile?clerk=1`
- `https://staging.printelyx.cc.cd/shop/login?clerk=1`
- (Vercel preview URL variants if no custom domain)

**Role isolation (verified in code):** the customer session-exchange endpoint (`/api/v1/auth/clerk-session/customer`) ONLY touches the `CustomerAccount` table and mints a JWT with `role:'customer'`, `shopId:null`. The same Google account can be both a shopkeeper and a customer — the two identities live in different tables. A customer sign-in can never create an owner account or change an owner's role.

---

## 7. Storage isolation

| Concern | Staging | Production |
|---|---|---|
| Supabase project | `printelyx-staging` (separate) | production project |
| Storage bucket | `printelyx-staging-uploads` (separate) | production bucket |
| Service role key | staging project's key (separate) | production project's key |
| Signed URL TTL | Same as prod (`downloadUrlsExpireSeconds: 900`) | `900` |
| File retention | Same as prod (`autoDeleteAfterCollectSeconds: 60`, `autoDeleteCronHours: 24`) | same |

**Customer documents uploaded to staging NEVER reach production storage.** The `SupabaseStorageAdapter` uses `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` + `SUPABASE_STORAGE_BUCKET` — all three are staging-specific on the staging Vercel project.

---

## 8. Payment sandbox setup

**Recommended for staging: Manual UPI + UTR (`UpiDeepLinkPaymentAdapter`, the default).** This requires:
- A staging UPI ID (e.g. `printelyx-staging@upi` — can be a real but unused UPI ID, or a clearly-labeled test ID). No real money should be sent to it.
- The shopkeeper verifies the UTR server-side in the shopkeeper dashboard. **A customer-entered UTR is NEVER proof of payment.** The order stays in `pending_verification` until the shopkeeper confirms receipt in their bank/UPI app.

This mode is inherently "sandbox" because:
1. No payment gateway is involved (no live or test API keys needed).
2. No money moves unless someone actually sends money to the UPI ID (which test runners must NOT do).
3. Server-side verification is the same code path as production.

**If a provider sandbox is required (PhonePe/Razorpay/ToroPay):** use the provider's test environment with test keys only. Never configure live payment credentials on staging. The `PAYMENT_ENCRYPTION_KEY` on staging must be unique (it encrypts per-shop provider credentials at rest).

**Test UTR handling:** test orders should use clearly-fake UTRs (e.g. `TESTUTR000000000`). The server must NOT auto-mark them paid. The shopkeeper (test operator) explicitly verifies or rejects them.

---

## 9. Local in-container staging (available now, isolated)

While external staging infrastructure is provisioned per §2–§8, the repo ships a **local in-container PostgreSQL staging** (`scripts/pg-env.sh`) that is fully isolated from production and sufficient for code-level integration tests + browser E2E:

- **PostgreSQL 17** user-space install at `/tmp/pg-install/pgroot`, `PGDATA=/tmp/pgdata`, bound to `127.0.0.1:5433` (loopback only, `--auth=trust`). No connection to any external DB.
- **Database:** `printshop_staging` (separate from production Supabase). Schema via `prisma db push` (not migrations, per P1-14).
- **Storage:** `InMemoryStorageAdapter` (no Supabase credentials — customer documents live in process memory and are lost on restart, which is fine for staging tests).
- **Auth:** `isClerkEnabled()` returns false (no Clerk keys) → Clerk buttons don't render, Google OAuth round-trip NOT testable locally. JWT auth (shopkeeper email+password) works. Customer checkout is guest (phone-based, no account).
- **Payments:** `UpiDeepLinkPaymentAdapter` (manual UPI + UTR) — no real money, server-side verification.
- **Dev server:** `bun run dev` on `http://localhost:3000` pointed at the local PG via `.env` `DATABASE_URL=postgresql://z@127.0.0.1:5433/printshop_staging?schema=public`.

**What this local staging CAN validate:** upload reliability (all scenarios), pricing (BW/color/single/double/min-order/copies), checkout (pending order, UTR submission, server-side verification, dup prevention), tracking (URL + order-number + phone verification, rate limiting, cross-customer/cross-shop isolation), shopkeeper sync, responsive viewports, PostgreSQL concurrency tests.

**What this local staging CANNOT validate:** Google OAuth end-to-end round-trip (needs Clerk keys + Google account), real Supabase storage (needs Supabase project), production Vercel runtime behavior (edge/lambda cold starts, Vercel cron).

**This local staging uses ZERO production credentials.** It is a legitimate isolated staging for the test categories above. The external infrastructure staging (§2–§8) is required to close the remaining gaps (OAuth, storage, prod-runtime).

---

## 10. Blockers — dashboard access required

The following provisioning steps require dashboard access that is **NOT available** in this validation session. I stop at each and provide exact manual instructions (above). I do NOT claim staging tests passed against external infrastructure that was not provisioned.

| Blocker | Required dashboard | What I cannot do | Manual instruction |
|---|---|---|---|
| B1 | Vercel dashboard (team access) | Create `printelyx-staging` project; set staging env vars; configure staging branch; add `staging.printelyx.cc.cd` domain; enable staging cron | §4.1 |
| B2 | Supabase dashboard | Create `printelyx-staging` project; create `printelyx-staging-uploads` bucket; get staging service role key + connection strings | §4.2 |
| B3 | Clerk dashboard | Create staging Clerk instance; enable Google; set redirect URIs; get `pk_test_`/`sk_test_`/`whsec_` keys | §4.3 |
| B4 | Google Cloud Console (OAuth client) | Create a staging Google OAuth client with staging redirect URIs | Configure in the Google Cloud Console → APIs & Services → Credentials → Create OAuth 2.0 Client ID → Authorized redirect URIs = Clerk's Google redirect URL for the staging instance |
| B5 | Payment provider dashboard (ONLY if not using Manual UPI) | Get PhonePe/Razorpay/ToroPay sandbox keys | §4.4 |
| B6 | DNS management for `printelyx.cc.cd` | Add `staging.printelyx.cc.cd` CNAME | Add `staging` CNAME → `cname.vercel-dns.com` in the `printelyx.cc.cd` DNS zone |

**Until B1–B6 are completed, external isolated staging is not available.** The Feature 6.1 test plan (§11) runs against the local in-container staging (§9) for the categories it can validate, and documents the remaining gaps as "not tested against external staging infrastructure."

---

## 11. Execution plan once staging is provisioned

1. **Provision** external staging per §4 (B1–B6).
2. **Push** the `staging` git branch → Vercel auto-deploys to `printelyx-staging`.
3. **Migrate** the staging DB per §5.
4. **Seed** staging data via the real registration API (test shopkeepers → verify 4 default price rules per shop — the Feature 6 fix).
5. **Run the Feature 6.1 test plan:**
   - Phase 3: Upload reliability (all scenarios) — §upload tests doc
   - Phase 4: Google OAuth round-trip with controlled test Google accounts (customer signup, existing account, callback, session creation, redirect, failed OAuth, cancelled OAuth, expired session, dup submission, role isolation)
   - Phase 5: Shop discovery (homepage, find-a-shop, search, radius, service filters, distance sort, dup removal, location denied, timeout, empty results, retry)
   - Phase 6: Pricing (BW/color/single/double/copies/paper/min-order/binding/taxes/discounts, server-side quote = payment amount)
   - Phase 7: Checkout & payment (pending order, UTR submission, UPI return, server-side verification, dup prevention, invalid UTR, refresh, retry, confirmation)
   - Phase 8: Order tracking & authorization (URL lookup, order-number+phone lookup, invalid phone, unknown order, rate limit, cross-customer, cross-shop)
   - Phase 9: Shopkeeper sync (customer confirmation ↔ history ↔ tracking ↔ shopkeeper order list/detail ↔ admin view)
   - Phase 10: Responsive 9-viewport sweep (320×720 … 1920×1080)
   - Phase 11: PostgreSQL concurrency tests (already runnable on local staging — §9)
   - Phase 12: Monitoring (server logs, browser console, failed requests, latency)
6. **Fix** defects found (root-cause only, no unrelated changes), rerun affected tests.
7. **Document** in the 9 required doc files.
8. **Verdict:** Production-ready / Ready for controlled staging / Not ready for staging.

---

## 12. Git hygiene

- **Production (`main`) is untouched.** No pushes, no migrations, no env changes.
- The local screenshot artifact commit `c977a7b` (UUID message, adds `upload/Screenshot_20261128_203726_PrintShop Companion.jpg`) is an **accidental platform auto-commit** — the file is a chat screenshot that was never intended to be part of the codebase and no longer exists in the working tree. It is harmless (a binary in `upload/`, which is the customer upload staging dir, not a source path) and is NOT pushed to `origin/main` (origin is at `0595201`). **Recommendation: leave it on the local branch (do not rewrite history); if a clean history is desired, `git revert c977a7b` on a throwaway branch and never push it.** Do not force-push.
- Any Feature 6.1 fixes go on a **separate focused commit** on `main` after validation, never deployed to production without explicit authorization.
- No credentials or staging secrets are ever committed.

---

## 13. Rollback procedure

- **Staging rollback:** redeploy a previous staging deployment via the Vercel dashboard (Deployments → ... → Redeploy). Or `git revert` the offending commit on the `staging` branch and push.
- **Staging DB rollback:** drop and re-push (staging data is disposable). `DROP SCHEMA public CASCADE; CREATE SCHEMA public; bunx prisma db push`.
- **Production rollback (NOT performed in this task):** Vercel dashboard → Production Deployments → Redeploy a previous production deployment. Requires explicit authorization.

---

## 14. Final note on this validation session

This plan is the deliverable for "prepare a staging setup plan." The Feature 6.1 test execution (Phases 3–12) proceeds against the **local in-container staging (§9)** for the categories it can validate, with honest documentation of what was and was not tested against external isolated infrastructure. The final verdict will distinguish:
- Implemented
- Unit-tested
- Integration-tested (local PostgreSQL)
- Browser-tested (local staging)
- Tested against real staging infrastructure (external — **NOT YET**, blocked on §10)
- Not tested
