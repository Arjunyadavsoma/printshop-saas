# PRINTELYX STAGING DEPLOYMENT VERIFICATION

> Feature 6.1 · Generated 2026-11-29 · Baseline commit `0595201` + Feature 6.1 fixes (S7/S9/K2)

## 1. Environments verified

| Environment | URL / host | Database | Status |
|---|---|---|---|
| Production | `https://printelyx.cc.cd` (Vercel, region `bom1`) | Supabase PostgreSQL (production project) | Live, serving commit `0595201` — verified via HTTP |
| Local staging | `http://localhost:3000` (dev server, Next 16.1.3 Turbopack) | Local PostgreSQL 17 (`127.0.0.1:5433/printshop_staging`, user-space, loopback-only, `--auth=trust`) | Live for Feature 6.1 testing |
| External staging | NOT PROVISIONED | NOT PROVISIONED | Blocked — see `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md` §10 (dashboard access required) |

**Isolation confirmed:** the local staging PostgreSQL (`/tmp/pgdata`) has zero connection to the production Supabase project. No production database credentials, storage buckets, OAuth secrets, or payment credentials are used locally. Storage = `InMemoryStorageAdapter` (no Supabase credentials). Auth = JWT only (Clerk not configured locally — `isClerkEnabled()` returns false). Payments = manual UPI + UTR (no real money, no payment provider credentials).

## 2. Production deployment verification (read-only smoke)

**No destructive or state-changing actions were taken against production.**

| Check | Method | Result |
|---|---|---|
| Deployment of `0595201` live | `curl https://printelyx.cc.cd/` + check Feature-6 markers in HTML | PASS — footer `/find-a-shop` link present, `/track` order-number mode present, `/s/qa-shop-1795101062` renders phone-as-text + opening hours + address |
| HTTP status sweep (11 routes) | `curl -s -o /dev/null -w "%{http_code}"` | All 200 — `/`, `/find-a-shop`, `/track`, `/auth/login`, `/auth/signup`, `/s/qa-shop-1795101062`, `/pricing`, `/how-it-works`, `/terms`, `/shops/...` (client redirect), `/orders` (client-gated) |
| API sweep | `curl` GET/POST | `/api/v1/shops` 200, `/api/shops/nearby` 200, `/api/v1/o/lookup` negative test → uniform 404 envelope |
| 5xx errors | Route sweep | Zero 5xx encountered |
| Security headers | `curl -sI` | `strict-transport-security`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `content-security-policy` all present |
| Latency | `curl -w "%{time_total}"` | `/s/<slug>` 3.16s (slowest — SSR shop fetch), `/api/v1/shops?query=` 2.74s — monitoring opportunity, not a failure |

**Feature 6 markers live on production:**
- Footer "Find a shop" → `/find-a-shop` ✓
- `/track` order-number mode ✓ (with phone verification field)
- Shop page: phone as text + `tel:` link, opening hours ("9:00–21:00 · Sun closed"), full address ✓
- Pricing displayed (₹2 B&W / ₹6 color), retention "files deleted 24 hours after pickup" ✓

## 3. Local staging deployment verification

| Check | Method | Result |
|---|---|---|
| PostgreSQL 17 running | `pg_isready -p 5433` | `127.0.0.1:5433 - accepting connections` (user-space install at `/tmp/pg-install/pgroot`, PGDATA `/tmp/pgdata`) |
| Schema applied | `bunx prisma db push --skip-generate` | "Your database is now in sync with the Prisma schema" — all tables created |
| DATABASE_URL isolation | `.env` contains `postgresql://z@127.0.0.1:5433/printshop_staging?schema=public` | Local PG only — no production credentials |
| Dev server starts | `bun run dev` (Turbopack, Next 16.1.3) | `✓ Ready` — HTTP 200 on `/` |
| API routes respond | `curl /api/v1/shops` | `{"success":true,"data":{"shops":[],...}}` — Prisma confirmed hitting PG via `prisma:query` logs |
| Container init | dev.log `container initialised` | `db:prisma, storage:memory, payment:googlepay, realtime:socketio-relay, cache:memory, queue:memory, auth:jwt` |
| Database migrations | `prisma db push` (NOT `migrate deploy` — P1-14 blocks migration chain replay on fresh DB) | Schema in sync; the surgical SQL scripts (`ensure-upload-tables.sql`, etc.) are not needed locally because `db push` creates all tables |
| Startup errors | dev.log scan | None — no 500s, no exceptions, no font errors (after `.next` cache clear) |

### Known local staging limitations (documented, not blockers)
1. **Turbopack `next/font/google` cold-compile race** — intermittently emits `Module not found: Can't resolve '@vercel/turbopack-next/internal/font/google/font'` on first compile, causing page routes (`/`, `/o/<token>`, `/track`) to return HTTP 500. API routes are unaffected (they don't import fonts). **Mitigation:** `rm -rf .next` before `bun run dev` clears the stale font-module cache. Production (Vercel) does not exhibit this — it's a sandbox Turbopack cold-compile issue. The production smoke confirmed all page routes return 200.
2. **Memory storage** — uploaded files live in process memory and are lost on dev server restart. File content is not persisted. This is fine for API-level testing (file status is verified via the API). Real Supabase storage testing requires the external staging (blocked on dashboard access).
3. **No Clerk keys** — Google OAuth round-trip cannot be tested locally (`isClerkEnabled()` returns false → Clerk buttons don't render). Role isolation is verified at code level.
4. **Dev server process reaper** — the sandbox kills background processes when the calling shell exits. The dev server must be started and used within a single shell session (or subagent session). PG persists across sessions (true daemon).

## 4. Environment variables (names only, no secrets)

### Production (Vercel env — not readable without dashboard access)
`APP_BASE_URL`, `DATABASE_URL` (Supabase PostgreSQL), `DATABASE_PROVIDER=prisma`, `STORAGE_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DEVICE_TOKEN_PEPPER`, `PAYMENT_ENCRYPTION_KEY`, `PHONEPE_WEBHOOK_USERNAME`, `PHONEPE_WEBHOOK_PASSWORD`, `REALTIME_EMIT_SECRET`, `CRON_SECRET`, `CACHE_PROVIDER=memory`, `REALTIME_PROVIDER=memory`, `NEXT_PUBLIC_API_BASE=/api/v1`.

**Gap:** Clerk keys (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SECRET`) are NOT listed in `.env.example` — documentation gap, recommend adding them as placeholders.

### Local staging (`.env`)
`DATABASE_URL=postgresql://z@127.0.0.1:5433/printshop_staging?schema=public` (only var set; all others fall back to dev defaults or are absent).

## 5. CI (GitHub Actions)

`.github/workflows/ci.yml` runs on push/PR to `main`:
- PostgreSQL 16 service container on `127.0.0.1:5433` (`printshop_ci` DB)
- Steps: install (bun), system deps (poppler-utils, ghostscript, libreoffice for pipeline tests), prisma generate, route-conflict check, `tsc --noEmit`, eslint, `prisma db push`, vitest default tier, vitest postgres tier (continue-on-error due to P1-14)
- **Does NOT deploy** — Vercel auto-deploys from `main` via GitHub integration.

## 6. Verdict

- **Production:** deployed, serving `0595201`, all smoke checks pass, zero 5xx, Feature 6 markers live.
- **Local staging:** fully operational (PG + dev server), isolated from production, sufficient for API-level + browser E2E testing.
- **External staging:** NOT provisioned — blocked on Vercel/Supabase/Clerk/payment dashboard access. See `PRINTELYX-FEATURE-6-1-STAGING-PLAN.md` for exact manual setup instructions.
