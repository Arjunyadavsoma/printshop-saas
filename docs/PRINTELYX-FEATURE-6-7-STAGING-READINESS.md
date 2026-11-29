# PRINTELYX FEATURE 6-7 STAGING READINESS

> Generated: 2026-11-29 · Feature 6.7 · Staging NOT operational

## 1. Current staging state

The `staging-release` branch was pushed to `origin/staging-release` (cfba789) in Feature 6.5. Vercel auto-deployed a preview deployment — the **build succeeded** and **page routes render** (HTTP 200). However, **API routes return `INTERNAL_ERROR`** because the Vercel project's environment variables are NOT configured for the Preview environment.

**Preview URL:** `https://printshop-saas-git-st-4e88cd-arjunyadav35763-gmailcoms-projects.vercel.app`
**Build status:** Success ("Deployment has completed")
**API status:** FAIL (`/api/v1/shops` returns `{"success":false,"error":{"code":"INTERNAL_ERROR"}}`)

## 2. Infrastructure dependencies (unchanged from F6.3/6.5)

| # | Resource | Access | Status |
|---|---|---|---|
| D1 | Vercel staging project env vars | **NO** (403 Forbidden via MCP) | **BLOCKED** — env vars not set for Preview environment |
| D2 | Staging domain DNS | **NO** | **BLOCKED** |
| D3 | Supabase staging project | **NO** | **BLOCKED** |
| D4 | Supabase staging storage bucket | **NO** | **BLOCKED** |
| D5 | Clerk staging instance | **NO** | **BLOCKED** |
| D6 | Google OAuth staging client | **NO** | **BLOCKED** |
| D7 | Clerk webhook | **NO** | **BLOCKED** |
| D8 | OAuth callback URLs | **NO** | **BLOCKED** |
| D9-D11 | Payment sandbox | **NO** | **BLOCKED** |
| D12-D14 | JWT/payment/cron secrets | **YES** (can generate) | **WAITING** for Vercel project to exist |
| D15 | `.env.example` Clerk vars | **YES** | **WAITING** (documentation fix) |

**11 of 15 dependencies are BLOCKED on dashboard access.** This is unchanged from Feature 6.3 and 6.5.

## 3. What changed in Feature 6.7

Feature 6.7 focused on **code-level improvements** (design tokens, dashboard timezone fix) that do NOT require external infrastructure:

| Change | Impact on staging | Requires staging? |
|---|---|---|
| Shopkeeper design token palette (Steel Blue #334E68 + Violet Accent #5B4BC4) | Improves visual identity on ALL shopkeeper pages | NO — CSS token change, works on any deployment |
| Dashboard timezone fix (`isToday()` uses shop.timezone) | Correct "today" metrics across browser timezones | NO — code fix, works on any deployment |
| F6.6 audit doc cherry-picked | Documentation available on the branch | NO |

**These changes are on the `feature/6-7-shopkeeper-revamp` branch (local, NOT pushed).** They would need to be cherry-picked to `staging-release` and redeployed to take effect on the Vercel preview.

## 4. Required actions to make staging operational

### Step 1: Configure Vercel Preview env vars (BLOCKED — needs dashboard access)
1. Go to https://vercel.com/arjunyadav35763-gmailcoms-projects/printshop-saas
2. Settings → Environment Variables
3. For each variable in `docs/PRINTELYX-STAGING-ENVIRONMENT.md` §2:
   - Set the value (staging-specific)
   - Select the **Preview** environment
   - Mark secrets as Encrypted
4. Redeploy the latest preview deployment

### Step 2: Provision Supabase staging (BLOCKED — needs Supabase dashboard)
1. Create a separate Supabase project (`printelyx-staging`)
2. Create a storage bucket (`printelyx-staging-uploads`)
3. Get the connection strings + service-role key
4. Set `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` on the Vercel Preview env

### Step 3: Provision Clerk staging (BLOCKED — needs Clerk dashboard)
1. Create a Clerk test-mode application
2. Enable Google social connection
3. Get `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET`
4. Set on Vercel Preview env

### Step 4: Resolve P1-14 (BLOCKED — needs owner decision)
1. Rename `prisma/migrations/20251124000001_mobile_executor_queue_v2` → `20261122000000`
2. Verify no production DB has the old name in `_prisma_migrations`
3. Test `migrate deploy` on the fresh staging DB

### Step 5: Cherry-pick F6.7 changes to staging-release
```bash
git checkout staging-release
git cherry-pick 748ed91  # design tokens + dashboard timezone fix
git push origin staging-release
```

### Step 6: Verify staging
After Steps 1-5:
```bash
STAGING="https://printshop-saas-git-st-4e88cd-*.vercel.app"
curl -s "$STAGING/api/v1/shops" | jq '.success'  # should be true
curl -s -o /dev/null -w "%{http_code}" "$STAGING/shop/dashboard"  # should be 200
```

## 5. STOP boundary

**Staging is NOT operational.** The preview deployment builds but the API fails (no env vars). The 11 blocked dependencies require dashboard access that is unavailable in this session.

**Do not claim staging is operational.** HTTP 200 on page routes does NOT establish application health — the API returns INTERNAL_ERROR.

## 6. Security note

The GitHub PAT exposed in the previous chat must be treated as compromised. **Revoke it immediately** at https://github.com/settings/tokens. Do not reuse it. This session used the Vercel MCP (which has its own authentication) and GitHub MCP (separate from the PAT) — the PAT was not used in Feature 6.7.
