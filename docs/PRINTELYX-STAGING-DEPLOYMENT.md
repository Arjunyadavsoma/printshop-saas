# PRINTELYX STAGING DEPLOYMENT

> Feature 6.2 (created) · Feature 6.3 (updated with access discovery + verification results) · Staging NOT deployed

## 0. Access discovery + deployment status (Feature 6.3)

### Access verified (Phase 1)

| Service | Access | Can deploy via this session? |
|---|---|---|
| Vercel | **NO** — `VERCEL_MCP_LIST_TEAMS` returns empty, `GET_GIT_DEPLOYMENT_CONTEXT` returns empty. Vercel MCP tools are read-only (no project creation, no env var configuration, no deploy trigger). | **NO** |
| Supabase | **NO** — no MCP tool | **NO** |
| Clerk | **NO** — no MCP tool | **NO** |
| Google Cloud | **NO** — no MCP tool | **NO** |
| Payment providers | **NO** — no MCP tool | **NO** |
| DNS | **NO** — no MCP tool | **NO** |
| GitHub | **YES** — authenticated as `Arjunyadavsoma` | **YES** (can push `staging-release` — but NOT pushing until staging config is ready per instruction) |

### Deployment verification (Phase 8 — NOT RUN)

| Check | Status |
|---|---|
| Deployment URL | **NOT VERIFIED** — no staging deployment exists |
| Commit SHA | **NOT VERIFIED** — nothing deployed |
| Build status | **NOT VERIFIED** — no Vercel project |
| Database connectivity | **NOT VERIFIED** — no staging DB |
| Migration status | **NOT VERIFIED** — no staging DB (P1-14 also unresolved) |
| Storage access | **NOT VERIFIED** — no staging bucket |
| Authentication configuration | **NOT VERIFIED** — no Clerk staging |
| API health | **NOT VERIFIED** — no staging URL |
| Runtime logs | **NOT VERIFIED** — no Vercel deployment |

**Staging is NOT deployed. None of the Phase 8 verification checks have been run.** Deployment requires Vercel team access (not available) + Supabase staging project (not provisioned) + Clerk staging instance (not provisioned) + Google OAuth staging client (not provisioned).

### STOP conditions triggered

- Required dashboard access unavailable (6 of 7 services)
- Migration safety uncertain (P1-14 unresolved)
- OAuth configuration incomplete (no Clerk/Google staging)
- Payment sandbox unavailable (no provider access)

**This session STOPS at the deployment boundary.** Exact manual steps to complete the deployment are in §2 below and in `PRINTELYX-FEATURE-6-3-RELEASE-REPORT.md` §5.

## 1. Prerequisites

Before deploying, ALL of the following must be provisioned (see `PRINTELYX-FEATURE-6-2-STAGING-INFRASTRUCTURE.md` §3 dependency checklist):

| # | Prerequisite | Status |
|---|---|---|
| D1 | Vercel staging project created | **BLOCKED** (no Vercel team access) |
| D2 | Staging domain DNS configured | **BLOCKED** (no DNS access) |
| D3 | Supabase staging project (database) created | **BLOCKED** (no Supabase access) |
| D4 | Supabase staging storage bucket created | **BLOCKED** (no Supabase access) |
| D5 | Clerk staging instance created | **BLOCKED** (no Clerk access) |
| D6 | Google OAuth staging client created | **BLOCKED** (no Google Cloud access) |
| D7 | Clerk webhook configured | **BLOCKED** (no Clerk access) |
| D8 | OAuth callback URLs whitelisted | **BLOCKED** (no Clerk/Google access) |
| D9-D11 | Payment sandbox credentials | **BLOCKED** (no provider access) |
| D12-D14 | JWT/payment/cron secrets generated | **READY** (can generate locally) |

**If any prerequisite is BLOCKED, do NOT proceed with deployment.** Staging cannot be deployed until D1-D11 are provisioned by someone with dashboard access.

## 2. Deployment procedure

### Step 1: Push the clean release branch

```bash
# From the local repo (staging-release branch is already clean + verified)
git push origin staging-release
```

This does NOT touch `main` or production. Vercel auto-deploys from the configured production branch of the staging project (which should be set to `staging-release`, NOT `main`).

### Step 2: Configure the Vercel staging project env vars

In the Vercel dashboard → `printelyx-staging` project → Settings → Environment Variables, set ALL variables from `PRINTELYX-STAGING-ENVIRONMENT.md` §2. Mark `NEXT_PUBLIC_*` and `APP_BASE_URL` as Public; mark all others as Encrypted.

**Critical:** Use STAGING-specific values for every secret. Never copy production values.

### Step 3: Vercel auto-builds + deploys

Vercel will run `bash scripts/vercel-build.sh` (the build command from `vercel.json`):
1. `bun install --frozen-lockfile`
2. `bunx prisma generate`
3. `bunx prisma migrate deploy` (30s timeout — may fail on fresh DB due to P1-14; the script continues with surgical SQL + `db push` fallback)
4. Surgical SQL: `ensure-upload-tables.sql`, `ensure-customer-tables.sql`, `ensure-refund-tables.sql`, `ensure-gmail-reconciliation-tables.sql`
5. `bunx prisma db push --skip-generate` (additive schema sync)
6. `bunx next build`

### Step 4: Verify the deployment

After Vercel reports "Ready", verify:

```bash
STAGING_URL="https://staging.printelyx.cc.cd"  # or the Vercel preview URL

# 2a. Correct branch + commit
curl -sI "$STAGING_URL/" | grep -i x-vercel

# 2b. Build success (Vercel dashboard → Deployments → latest → Status: Ready)

# 2c. Database connectivity (API returns data from PG, not in-memory)
curl -s "$STAGING_URL/api/v1/shops" | jq '.success'  # should be true with shops array

# 2d. Migration success (check the build log for "Migrations applied" or "Schema in sync")

# 2e. Storage connectivity (upload a test file via the API — needs a staging shop)

# 2f. Authentication configuration (Clerk keys present)
curl -s "$STAGING_URL/auth/login" | grep -o 'clerk[^"]*' | head -3  # Clerk SDK should load

# 2g. API health
curl -s -o /dev/null -w "%{http_code}" "$STAGING_URL/api/v1/shops"  # 200
curl -s -o /dev/null -w "%{http_code}" "$STAGING_URL/api/shops/nearby?lat=19.076&lng=72.8777"  # 200

# 2h. Runtime logs (Vercel dashboard → Deployments → latest → Logs)
# Check for: no FATAL errors, no 5xx, container initialised with db:prisma, storage:supabase
```

### Step 5: Run the staging test suite

Once the deployment is live:

1. **Seed staging data** — register 2 test shops via the API:
   ```bash
   curl -X POST "$STAGING_URL/api/v1/auth/register" -H "Content-Type: application/json" -d '...'
   ```

2. **Run the API lifecycle suite** — adapt `tmp/run-api-tests.ts` to point at `$STAGING_URL` instead of `http://localhost:3000`. This tests upload reliability, pricing, checkout, tracking, and shopkeeper sync against the deployed staging.

3. **Test Google OAuth round-trip** — use a controlled Google test account:
   - Navigate to `$STAGING_URL/auth/login`
   - Click "Continue with Google"
   - Complete the OAuth flow
   - Verify the customer session is created (role isolation: customer JWT, not shopkeeper)

4. **Test payment sandbox** — if PhonePe/Razorpay/ToroPay sandbox is configured:
   - Place a test order
   - Submit a test UTR
   - Verify the webhook round-trip (payment status transitions correctly)
   - **Never use real money or live credentials.**

5. **Responsive sweep** — run the 9-viewport browser sweep against `$STAGING_URL` (same as the production sweep in Feature 6.1).

## 3. Rollback procedure

If the staging deployment fails or has issues:

1. **Vercel redeploy:** Vercel dashboard → Deployments → previous known-good → "Redeploy"
2. **Git revert:** `git revert <commit>` on the `staging-release` branch → push → Vercel auto-redeploys
3. **DB rollback:** staging DB is disposable — `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` → re-run migrations
4. **Do NOT roll back production** — production is untouched by staging work.

## 4. Current status

| Check | Status |
|---|---|
| Correct branch + commit | **NOT VERIFIED** (staging not deployed) |
| Build success | **NOT VERIFIED** (staging not deployed) |
| Database connectivity | **NOT VERIFIED** (staging DB not provisioned) |
| Migration success | **NOT VERIFIED** (staging DB not provisioned) |
| Storage connectivity | **NOT VERIFIED** (staging bucket not provisioned) |
| Authentication configuration | **NOT VERIFIED** (Clerk staging not provisioned) |
| API health | **NOT VERIFIED** (staging not deployed) |
| Runtime logs | **NOT VERIFIED** (staging not deployed) |

**Staging is NOT deployed. None of the above checks have been run against a deployed staging environment.**

## 5. Do NOT promote to production

- The `staging-release` branch is NOT pushed to `origin`.
- `origin/main` (production) remains at `0595201`.
- Promotion to production requires:
  1. Staging deployed + all verification checks pass
  2. External staging tests pass (OAuth round-trip, real storage, payment sandbox)
  3. Explicit authorization to promote
  4. Merge `staging-release` → `main` (or push `staging-release` to `origin/main`)
