# PRINTELYX Recovery — DEPLOYMENT REPORT

> Generated 2026-12-04. Production: https://printelyx.cc.cd (Vercel, bom1).
> All deployments in this mission were the AUTOMATIC Vercel deploys of pushes
> to `main` (the owner's standing instruction for this session). No manual
> production-database migrations, credential changes, or destructive
> operations were performed.

## Deployed commits (main)

| Commit | Change | Production effect (verified live) |
|---|---|---|
| `89629b1` | fix(prisma): restore PostgreSQL datasource | **OUTAGE REPAIRED**: `/api/v1/ready` 503→200 with `database.healthy=true` (was failing on every DB-backed route since f963026) |
| `0ea63f8` | security(console): authenticate + authorize all 18 console routes | `/api/console/*` without a session → **401** (was full unauthenticated shop data/mutations). Console frontend gains a real sign-in gate |
| `6fb671b` | fix(seed): scope demo cleanup + hard production/remote refusal | Seeds can no longer wipe real data; not invoked in production |
| `4b6765f` | fix(build+ci): datasource gate + real migration chain in CI | Build now fails on provider/URL mismatches (the outage class); CI un-hides the Postgres tier |
| `b5a2be3` | fix(seed): unconditional demo-domain cleanup | CI-caught test-logic fix |
| `2aa4753` | fix(ci+ui): dedicated tier DBs + sequential tier + login contrast | site-audit axe gate passes on `/` |
| `d97a171` | fix(sync): outbox rev repair — the flake-check defect | Found by the new 3× race check: a behind-counter shop 500'd every mutation forever; now self-repairs |

## CI evidence (final states)

| Repo / commit | Workflow | Result |
|---|---|---|
| printshop-saas @ `d97a171` | **CI** (validate: TS, ESLint, route conflicts, 109-file default tier, real-Postgres tier 5/5 on dedicated migrate-deploy-produced databases, 3× concurrency flake check) | **SUCCESS** |
| printshop-saas @ `2aa4753` | site-audit (Playwright smoke + axe on every public route × 4 viewports) | SUCCESS (d97a171's run completing at time of writing; no UI changes since) |
| printshop-saas @ `b5a2be3`+ | Migration Integrity (migrate-deploy execution) | SUCCESS — the migration chain replays on fresh databases |
| PrintEXE @ `80d7c85` | windows-build (both TFMs, XAML audit, 500+ tests incl. the new AuthSessionStateDiTests) | Final verification run in progress (compile clean since `b25c70a`; the last three failures were test-setup gaps fixed in `80d7c85`) |
| PrintEXE @ `80d7c85` | msi-validation | In progress (tag-gated release jobs skipped as designed) |

Intermediate CI runs (all failures diagnosed and fixed, none suppressed):
- 47357984348 — caught the shop-conditional seed cleanup gap → b5a2be3
- 47359402427 — exposed the shared-database tier interference → 2aa4753
- run on 2aa4753 — flake check caught the outbox behind-counter defect → d97a171
- PrintEXE runs on 9005cca/226dd7e/04fd864/b25c70a — compile + test placement iterations (evidence in each commit message)

## Production verification (live, 2026-12-04)

- `GET /api/v1/ready` → **200**, `database: healthy (provider prisma)`, storage healthy.
- `GET /api/console/bootstrap` (no auth) → **401**.
- `GET /api/v1/health` → 200.
- `GET /api/v1/metrics` (no auth) → 401 (correct — admin-gated).
- `GET /api/v1/db-health` (no auth) → 401 UNAUTHORIZED (admin-gated).

## Not deployed / blocked (explicit)

| Item | Blocker |
|---|---|
| Production database migrations (`migrate deploy` against Supabase direct URL) | Requires owner approval + backup/rollback plan (DATABASE-MIGRATION.md) |
| Windows release artifacts (signed MSI + GitHub release) | Requires CI green on 80d7c85, a tag, signing certificate and owner approval |
| Physical printer validation evidence | No Windows machine / physical printer in this environment (PrintEXE PRINT-VALIDATION.md placeholder) |
| Android shopkeeper app build | build-android.yml not wired to the PR/push flow for this mission's scope |

## Rollback procedure

Each main push auto-deploys; Vercel keeps instant rollbacks per deployment
(Dashboard → Deployments → … → Instant Rollback to `89629b1` or any prior).
The database was never migrated destructively — schema state is exactly as
before the mission. Code-level rollback = `git revert` on main.
