# PRINTELYX STAGING SECURITY CHECKLIST

> Feature 6.2 · Security isolation + secrets + webhooks · Staging NOT yet operational

## 1. Isolation verification

### 1.1 Database isolation

| Check | Requirement | Status |
|---|---|---|
| Staging DB is a separate Supabase project | Production and staging NEVER share the same PostgreSQL instance | **NOT PROVISIONED** (D3 blocked) |
| `DATABASE_URL` on staging Vercel points to the staging project | No production DB credentials on staging | **NOT VERIFIED** (staging not deployed) |
| No production DB credentials in staging env vars | Staging uses its own connection string | **NOT VERIFIED** |
| Staging DB has its own schema (not a schema on the production DB) | Separate `public` schema on a separate project | **NOT PROVISIONED** |

### 1.2 Storage isolation

| Check | Requirement | Status |
|---|---|---|
| Staging storage bucket is separate | `SUPABASE_STORAGE_BUCKET` = `printelyx-staging-uploads` (NOT the production bucket) | **NOT PROVISIONED** (D4 blocked) |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are staging-specific | No production Supabase credentials on staging | **NOT VERIFIED** |
| Customer documents uploaded to staging NEVER reach production storage | Separate bucket + separate project | **GUARANTEED by isolation** (once provisioned) |
| Storage bucket is private (signed URLs only) | No public read access to customer documents | **NOT VERIFIED** (bucket not created) |

### 1.3 Auth isolation

| Check | Requirement | Status |
|---|---|---|
| Clerk staging instance uses TEST keys (`pk_test_`/`sk_test_`) | Never live keys on staging | **NOT PROVISIONED** (D5 blocked) |
| Google OAuth staging client has separate redirect URIs | No production OAuth client on staging | **NOT PROVISIONED** (D6 blocked) |
| JWT secrets are unique to staging | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DEVICE_TOKEN_PEPPER` generated fresh | **READY** (generate via `openssl rand`) |
| Role isolation (customer vs shopkeeper) | Separate session-exchange endpoints touch separate tables | **CODE-VERIFIED** (Feature 6.1) |

### 1.4 Payment isolation

| Check | Requirement | Status |
|---|---|---|
| Payment credentials are sandbox/test only | Never live payment keys on staging | **NOT PROVISIONED** (D9-D11 blocked) |
| `PAYMENT_ENCRYPTION_KEY` is unique to staging | Encrypts per-shop credentials at rest | **READY** (generate via `openssl rand -base64 32`) |
| UTR is NEVER proof of payment | Server-side verification required (shopkeeper confirms) | **CODE-VERIFIED** (Feature 6.1 C3-C5 tests) |
| No real money moves on staging | Manual UPI + UTR with test UPI ID, or provider sandbox | **BY DESIGN** (manual UPI is the default) |

### 1.5 Webhook isolation

| Check | Requirement | Status |
|---|---|---|
| Payment webhooks point to staging URLs | `https://staging.printelyx.cc.cd/api/v1/payments/{provider}/webhook` | **NOT CONFIGURED** (D9-D11 blocked) |
| Clerk webhook points to staging URL | `https://staging.printelyx.cc.cd/api/v1/webhooks/clerk` | **NOT CONFIGURED** (D7 blocked) |
| Webhook signing secrets are staging-specific | `CLERK_WEBHOOK_SECRET`, provider webhook secrets | **NOT PROVISIONED** |
| Webhook payloads are signature-verified | Server verifies HMAC signature before processing | **CODE-VERIFIED** (existing webhook routes) |

## 2. Secrets management

### 2.1 Never committed to git

| Secret type | Where it lives | Gitignored? |
|---|---|---|
| `.env` file | Local filesystem only | ✓ (`.env` in `.gitignore`) |
| `tmp/` scratch files | Local filesystem only | ✓ (`tmp/` in `.gitignore`) |
| Staging env vars | Vercel project settings (encrypted) | N/A (never in repo) |
| Payment provider credentials | Encrypted in the DB (`PAYMENT_ENCRYPTION_KEY`) | N/A (never in env vars or repo) |

### 2.2 Verification

- `git log --all --full-history --source -- .env` → no commits touch `.env` (gitignored since repo creation)
- `git log --all --full-history --source -- tmp/` → no commits touch `tmp/` (gitignored)
- No secret values appear in any commit message, source file, or doc
- The accidental screenshot commit `c977a7b` contains NO secrets (just a JPG) and is EXCLUDED from the release branch

### 2.3 Secret rotation

- JWT secrets: regenerate per environment via `openssl rand -hex 48`
- Payment encryption key: regenerate via `openssl rand -base64 32` (NOTE: rotating this on an existing DB with encrypted credentials would make them unreadable — only set on a fresh staging DB)
- Clerk keys: rotate via the Clerk dashboard (generate new keys, update Vercel env vars, redeploy)
- Supabase service role key: rotate via Supabase dashboard (Project Settings → API → regenerate)

## 3. Production safety

| Check | Requirement | Status |
|---|---|---|
| `origin/main` unchanged | Production deployment untouched | ✓ (at `0595201`) |
| `staging-release` not pushed to `origin` | No accidental production deploy | ✓ (local only) |
| No production data mutations | All testing was read-only or against local staging | ✓ |
| No production env var changes | Production Vercel project untouched | ✓ |
| No force-push | History preserved, recoverable | ✓ |
| Feature 7 not started | Scope maintained | ✓ |

## 4. CSP + security headers

### Production (verified in Feature 6.1 smoke)

| Header | Value | Present? |
|---|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | ✓ |
| `X-Content-Type-Options` | `nosniff` | ✓ |
| `X-Frame-Options` | `DENY` | ✓ |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline' https://clerk.printelyx.cc.cd https://cdn.pro...` | ✓ (note: `unsafe-inline` in script-src — Next.js-typical) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | ✓ |

### Staging (when deployed)

Staging must have the same security headers (configured in `vercel.json` — applies to all deployments). Additionally:
- Clerk CSP: add the staging Clerk domain (`clerk-staging.printelyx.cc.cd` or the Clerk staging instance's domain) to `script-src`
- Google OAuth: the Google identity services domain is already in the production CSP

## 5. Vulnerability surface

### 5.1 Order number enumeration (mitigated)

- Order numbers are 4 digits (~6000 possible) — enumerable alone
- **Mitigation (Feature 6):** `POST /api/v1/o/lookup` requires BOTH `orderNumber` (3-6 digits) AND `phone` (10 digits) — uniform 404 prevents distinguishing wrong-order from wrong-phone
- Rate limited: 20 requests/min per IP
- **Verified:** Feature 6.1 tests T2-T8 all pass

### 5.2 Upload session expiry (mitigated — Feature 6.1 S7 fix)

- Expired sessions now rejected in real-time (both DB + legacy memory paths)
- No 24h window where expired sessions accept chunks
- **Verified:** Feature 6.1 tests S7, E1, E4 all pass

### 5.3 Payment auto-marking (NOT possible by design)

- A customer-entered UTR is NEVER proof of payment
- Order stays `payment_submitted` until shopkeeper explicitly confirms
- No server-side auto-confirmation of payment
- **Verified:** Feature 6.1 tests C3-C7 all pass

### 5.4 Cross-customer / cross-shop data access (mitigated)

- Shopkeeper order list is tenant-scoped (`listByShop(shopId)`)
- Order detail is tenant-scoped (`findByIdAndShop(id, shopId)`)
- Tracking lookup requires the correct phone (uniform 404 on mismatch)
- **Verified:** Feature 6.1 tests K4, T3, T7 all pass

## 6. Staging-specific security notes

- Staging uses TEST Clerk keys (`pk_test_`/`sk_test_`) — these are safe for staging but must NEVER reach production
- Staging payment sandbox credentials are test-only — no real money
- Staging data is disposable — the DB can be wiped and re-seeded at any time
- Staging webhooks receive test payloads only — do NOT process real payment events on staging
- The staging Clerk instance should have a limited set of test users — do NOT connect it to production user data

## 7. Checklist for going live with staging

- [ ] D1: Vercel staging project created (production branch = `staging-release`)
- [ ] D2: Staging domain DNS configured (`staging.printelyx.cc.cd`)
- [ ] D3: Supabase staging project created (separate from production)
- [ ] D4: Staging storage bucket created (`printelyx-staging-uploads`, private)
- [ ] D5: Clerk staging instance created (test mode)
- [ ] D6: Google OAuth staging client created (separate redirect URIs)
- [ ] D7: Clerk webhook configured (staging URL)
- [ ] D8: OAuth callback URLs whitelisted (4 URLs on staging domain)
- [ ] D9-D11: Payment sandbox credentials obtained (if using provider beyond manual UPI)
- [ ] D12-D14: JWT/payment/cron secrets generated and set as Vercel env vars
- [ ] All env vars from `PRINTELYX-STAGING-ENVIRONMENT.md` set on the staging Vercel project
- [ ] `staging-release` branch pushed to origin
- [ ] Vercel auto-deploy succeeds (build status: Ready)
- [ ] Database migration applied (migrate deploy + surgical SQL)
- [ ] API health check passes (200 on key routes)
- [ ] No FATAL errors in runtime logs
- [ ] Google OAuth round-trip tested with a controlled test account
- [ ] Payment sandbox round-trip tested (if provider configured)
- [ ] Responsive viewport sweep passes on staging URL
- [ ] API lifecycle suite passes against staging URL

**None of the above are checked. Staging is NOT operational.**
