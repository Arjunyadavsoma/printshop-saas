# PRINTELYX STAGING ENVIRONMENT

> Feature 6.2 (created) · Feature 6.3 (updated with access discovery) · Names + descriptions only — NO secret values

## 0. Access discovery (Feature 6.3, Phase 1)

Before provisioning staging environment variables, verify dashboard access to each service:

| Service | MCP tool available? | Access verified? | Can set env vars automatically? |
|---|---|---|---|
| Vercel | YES (read-only: list/get/search) | **NO** — `VERCEL_MCP_LIST_TEAMS` returns `{"teams":[]}`, `GET_GIT_DEPLOYMENT_CONTEXT` returns `{"teams":[]}` | **NO** — no team access, no project-creation capability in MCP |
| Supabase | NO | **NO** — no MCP tool | **NO** |
| Clerk | NO | **NO** — no MCP tool | **NO** |
| Google Cloud Console | NO | **NO** — no MCP tool | **NO** |
| Payment providers | NO | **NO** — no MCP tool | **NO** |
| DNS provider | NO | **NO** — no MCP tool | **NO** |
| GitHub | YES (full CRUD) | **YES** — authenticated as `Arjunyadavsoma` | **N/A** (GitHub doesn't hold staging env vars) |

**Result:** Only GitHub is accessible. Staging environment variables CANNOT be set from this session — they must be configured manually in the Vercel staging project dashboard by someone with team access.

The env var template below (§2) defines WHAT to set. The manual steps to set them are in `PRINTELYX-FEATURE-6-3-RELEASE-REPORT.md` §5 Step 5.

## 1. Purpose

This document defines every environment variable required to run the Printelyx staging environment. It contains **variable names and descriptions only** — it does NOT contain secret values, credentials, or connection strings. Use this as a checklist when provisioning the staging Vercel project.

## 2. Environment variable template

### 2.1 Database

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string for the staging Supabase project. Format: `postgresql://<user>:<pw>@<host>:<port>/<db>?schema=public`. Use the POOLED connection (PgBouncer) for runtime; use the DIRECT connection for migrations. | YES | YES — staging project only, never production |
| `DATABASE_PROVIDER` | Set to `prisma`. Hardcoded in `vercel.json` env. | YES | NO — same as production |
| `TEST_DATABASE_URL` | Connection string for the test database (used by the postgres test tier). Format same as `DATABASE_URL`. | NO (for tests only) | YES — staging test DB |

### 2.2 Storage

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `STORAGE_PROVIDER` | Set to `supabase` (matches production). Alternatives: `r2`, `s3`, `local`, `memory` (ephemeral — NOT for persistent staging), `disabled`. | YES | NO — same value, different credentials |
| `SUPABASE_URL` | The staging Supabase project URL. Format: `https://<staging-project-ref>.supabase.co`. | YES (if `STORAGE_PROVIDER=supabase`) | YES — staging project only |
| `SUPABASE_SERVICE_ROLE_KEY` | The staging Supabase project's service role key. Used for server-side storage operations (put, get, delete). | YES (if `STORAGE_PROVIDER=supabase`) | YES — staging project only, never production |
| `SUPABASE_STORAGE_BUCKET` | The staging storage bucket name. Recommended: `printelyx-staging-uploads`. | YES (if `STORAGE_PROVIDER=supabase`) | YES — separate bucket |

### 2.3 Authentication — Clerk (Google OAuth for customers)

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key for the staging instance. Must be a TEST key (`pk_test_...`), never a live key. Exposed to the client. | YES (for Google OAuth) | YES — staging Clerk instance |
| `CLERK_SECRET_KEY` | Clerk secret key for the staging instance. Must be a TEST key (`sk_test_...`). Server-side only. | YES (for Google OAuth) | YES — staging Clerk instance |
| `CLERK_WEBHOOK_SECRET` | Signing secret for the Clerk webhook endpoint (`/api/v1/webhooks/clerk`). Used to verify webhook payloads. | YES (if Clerk webhooks configured) | YES — staging webhook |

**NOTE:** These 3 Clerk variables are NOT in `.env.example` — a documentation gap. They must be added manually to the staging Vercel project.

### 2.4 Authentication — JWT (shopkeepers, email+password)

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `JWT_ACCESS_SECRET` | Secret used to sign JWT access tokens. Must be 32+ chars, unique to staging. Generate: `openssl rand -hex 48`. | YES | YES — unique to staging, never production |
| `JWT_REFRESH_SECRET` | Secret used to sign JWT refresh tokens. Must be 32+ chars, unique to staging. Generate: `openssl rand -hex 48`. | YES | YES — unique to staging |
| `DEVICE_TOKEN_PEPPER` | Pepper for hashing device tokens. Must be 32+ chars, unique to staging. Generate: `openssl rand -hex 32`. | YES | YES — unique to staging |

**Fail-safe:** In `NODE_ENV=production`, the container throws `FATAL: <key> is missing or still the dev default` if any of these is missing or still set to the dev default (`dev-access-secret-change-me`, etc.).

### 2.5 Payments

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `PAYMENT_ENCRYPTION_KEY` | 32-byte base64 key used to encrypt per-shop payment provider credentials at rest. Generate: `openssl rand -base64 32`. | YES | YES — unique to staging |
| `PHONEPE_WEBHOOK_USERNAME` | Username for PhonePe webhook authentication (basic auth). Only if PhonePe is enabled for a staging shop. | NO | YES — sandbox credentials |
| `PHONEPE_WEBHOOK_PASSWORD` | Password for PhonePe webhook authentication. Only if PhonePe is enabled. | NO | YES — sandbox credentials |

**Payment sandbox notes:**
- The default payment adapter is `UpiDeepLinkPaymentAdapter` (manual UPI + UTR) — it needs NO provider credentials and is inherently sandbox (no money moves).
- Razorpay/ToroPay credentials are per-shop (stored encrypted in the DB with `PAYMENT_ENCRYPTION_KEY`), NOT environment variables. They are configured via the shopkeeper settings API.
- **Never use live payment credentials on staging.**

### 2.6 Realtime + Cron

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `REALTIME_PROVIDER` | Set to `memory` (matches production). Hardcoded in `vercel.json` env. | YES | NO — same value |
| `REALTIME_EMIT_SECRET` | Secret for signing realtime emit events. 32+ chars, unique to staging. Generate: `openssl rand -hex 32`. | YES | YES — unique to staging |
| `CACHE_PROVIDER` | Set to `memory` (matches production). Hardcoded in `vercel.json` env. | YES | NO — same value |
| `CRON_SECRET` | Secret protecting `/api/v1/cron/*` endpoints. 32+ chars, unique to staging. Generate: `openssl rand -hex 32`. | YES | YES — unique to staging |

### 2.7 Application

| Variable | Description | Required | Staging-specific? |
|---|---|---|---|
| `APP_BASE_URL` | The staging application URL. Used in email links, OAuth redirects. Format: `https://staging.printelyx.cc.cd` (or the Vercel preview URL if no custom domain). | YES | YES — staging URL |
| `NEXT_PUBLIC_API_BASE` | Set to `/api/v1`. Hardcoded in `vercel.json` env. Exposed to the client. | YES | NO — same value |
| `NODE_ENV` | Set to `production` (Vercel sets this automatically). Required so the fail-fast guards activate — staging must boot with the same strictness as production. | YES (auto) | NO — same value |

## 3. Fail-safe behavior

The application fails fast (throws on boot) when required staging variables are missing or invalid:

| Check | Behavior if missing/invalid |
|---|---|
| `STORAGE_PROVIDER=memory` in production | `FATAL: STORAGE_PROVIDER=memory in production — customer documents would be lost on restart` |
| `DATABASE_PROVIDER=memory` in production | `FATAL: DATABASE_PROVIDER=memory in production` |
| `DATABASE_URL` starts with `file:` (SQLite) in production | `FATAL: SQLite URL in production` |
| `JWT_ACCESS_SECRET` missing or dev-default | `FATAL: JWT_ACCESS_SECRET is missing or still the dev default` |
| `JWT_REFRESH_SECRET` missing or dev-default | `FATAL: JWT_REFRESH_SECRET is missing or still the dev default` |
| Clerk not configured (`isClerkEnabled()=false`) | Clerk buttons don't render, ClerkProvider not mounted — app runs without Google OAuth (graceful degradation, not a crash) |

**Staging must NOT fail-fast** — all required variables must be set with staging-specific values before the first deployment.

## 4. Variable generation commands (safe to run locally)

These generate random values — they do NOT access any external service or secret:

```bash
# JWT secrets (unique to staging)
echo "JWT_ACCESS_SECRET=$(openssl rand -hex 48)"
echo "JWT_REFRESH_SECRET=$(openssl rand -hex 48)"
echo "DEVICE_TOKEN_PEPPER=$(openssl rand -hex 32)"

# Payment encryption key
echo "PAYMENT_ENCRYPTION_KEY=$(openssl rand -base64 32)"

# Cron + realtime secrets
echo "CRON_SECRET=$(openssl rand -hex 32)"
echo "REALTIME_EMIT_SECRET=$(openssl rand -hex 32)"
```

**Do NOT generate these until the Vercel staging project exists** (D1) — they must be set as Vercel env vars, not stored in files.

## 5. Allowed origins + OAuth callbacks

For the staging domain `staging.printelyx.cc.cd`:

| Service | Allowed origins / redirect URIs |
|---|---|
| Clerk (Allowed Redirect URIs) | `https://staging.printelyx.cc.cd/sso-callback`, `https://staging.printelyx.cc.cd/sso-callback?for=customer`, `https://staging.printelyx.cc.cd/profile?clerk=1`, `https://staging.printelyx.cc.cd/shop/login?clerk=1` |
| Google OAuth (Authorized redirect URIs) | Clerk's Google callback URL for the staging instance (visible in Clerk dashboard → Google connection settings) |
| Payment webhooks (PhonePe/Razorpay/ToroPay) | `https://staging.printelyx.cc.cd/api/v1/payments/{provider}/webhook` |
| Clerk webhook | `https://staging.printelyx.cc.cd/api/v1/webhooks/clerk` |

If using a Vercel preview URL instead of a custom domain, add the preview URL variants too.

## 6. What this template does NOT contain

- No secret values (all keys are placeholders or generated locally)
- No production credentials (staging uses separate everything)
- No payment provider live keys (sandbox only)
- No Clerk live keys (`pk_live_`/`sk_live_` — staging uses `pk_test_`/`sk_test_`)
- No Supabase production project URLs or keys
