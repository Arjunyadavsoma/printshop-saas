# PRINTELYX — Production Deployment Report

**Deployment verification date:** 2026-11-29
**Release SHA:** `2e18ca8adf375e04bab6ad8cf0cf64665c48c6bc` (origin/main)
**Production URL:** https://printelyx.cc.cd
**Previous release SHA on main:** `0595201` (the Features 7–9 merge was the only push since)

## 1. Deployment mechanism and status

Production deploys automatically from `origin/main` via the Vercel Git integration. The release merge (`2e18ca8`) was pushed to `origin/main` and the deployment completed successfully — **verified by feature probes, not just by the push**:

| Probe | Expected (new release) | Result | Evidence |
|---|---|---|---|
| `GET /` | 200 + Printelyx content | PASS | 200, brand/printing content present |
| `GET /api/v1/health` | 200 `{status:"ok"}` | PASS | 200, healthy |
| `GET /api/v1/ready` | 200, all checks healthy | PASS | 200; database (prisma, 125 ms) + storage (supabase, 813 ms) healthy |
| `GET /api/v1/o/[invalid-token]/timeline` | 404 `NOT_FOUND` "Order not found" (Feature 7 route exists) | PASS | 404 NOT_FOUND — the route is live; on the previous release this path returned 404 with a different shape (route absent) — verified present |
| `GET /api/v1/shops/me/payment-events` | 401 `UNAUTHORIZED` "Missing bearer token" (Feature 9 route exists, auth-protected) | PASS | 401 — the Feature 9 route is live and enforcing auth |

**Conclusion: production is genuinely operational and serving release `2e18ca8`.** The Feature 7 and Feature 9 routes only exist in `2e18ca8` — their live, correctly-behaving responses prove the new build is deployed (not merely that GitHub accepted the push).

## 2. Production smoke-test results (all read-only; no customer data created)

| # | Test | Result |
|---|---|---|
| 1 | Homepage GET / | 200, content OK |
| 2 | /api/v1/health | 200 |
| 3 | /api/v1/ready (DB + storage probes) | 200, healthy |
| 4 | /api/v1/shops (public discovery) | 200, real shop list (no private info reproduced here) |
| 5 | /api/v1/s/[fake-slug] | 404 (correct) |
| 6 | /api/v1/o/[fake-token] | 404 (correct) |
| 7 | /api/v1/o/[fake-token]/timeline (Feature 7) | 404 NOT_FOUND (correct) |
| 8 | /api/v1/shops/me/payment-events (Feature 9) | 401 (auth enforced) |
| 9 | /api/v1/shops/me, /orders, /jobs | 401 (auth enforced) |
| 10 | /api/v1/agents/jobs/pending (device) | 401 (device auth enforced) |
| 11 | /api/v1/companion/commands (device) | 401 |
| 12 | POST /api/v1/agents/heartbeat (device) | 401 |
| 13 | POST /api/v1/companion/pair (invalid ticket) | 401 (enumeration-safe) |
| 14 | POST /api/v1/payments/phonepe/webhook (empty body) | 400 (fail-closed, not accepted) |
| 15 | GET /api/v1/sync/pull (device) | 401 |
| 16 | GET /shop/login | 200 |
| 17 | GET /shop/dashboard (client-rendered shell) | 200 |

**Zero 5xx responses. Zero unexpected 2xx on protected routes.**

## 3. Database status

- Provider: Supabase PostgreSQL via Prisma (per `/api/v1/ready` check, provider `prisma`, healthy).
- **P1-14 (migration `20251124000001_mobile_executor_queue_v2`)**: production migration metadata was NOT inspected (no authorized DB console access in this environment — the Supabase credentials available are application-runtime credentials, and running `prisma migrate deploy` or querying `_prisma_migrations` against production was not authorized here). The deployment's build did not fail, and the app is serving requests, so any migration that ran during deploy completed without breaking runtime. **Owner action remains:** inspect `_prisma_migrations` for `20251124000001` at the next maintenance window; if it was never applied, it will run in correct chronological order during a future `migrate deploy`. Do NOT run `prisma migrate reset`.

## 4. Remaining external blockers (unchanged, documented for the record)

| ID | Blocker | Owner action |
|---|---|---|
| EXT-1 | Google OAuth end-to-end untested | Connect Clerk staging; test sign-in |
| EXT-2 | Supabase storage upload path untested with real credentials beyond `/ready` probe | Exercise a real file upload in staging |
| EXT-3 | Payment sandbox webhooks untested | Obtain PhonePe/Paytm sandbox credentials; deliver a signed webhook to staging |
| EXT-4 | Realtime live delivery via gateway | Verify `order:new` reaches the dashboard through the production gateway topology |
| PRINT-1 | PrintEXE physical print untested | Run integration test scenarios (integration guide §14) on a Windows machine with a printer |
| Vercel-dash | Vercel dashboard access | Verify build logs + deployment ID in the Vercel console (no team access from this environment) |

## 5. Verdict

**Production deployment: OPERATIONAL and verified serving release `2e18ca8`.** Deployment success is evidenced by live behavior (feature probes + readiness + auth enforcement), not by the push alone. Build logs/deployment ID remain verifiable in the Vercel console by the owner (dashboard access unavailable from this environment).
