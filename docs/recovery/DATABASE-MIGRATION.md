# PRINTELYX Recovery — DATABASE MIGRATION status

> Generated 2026-12-04. PostgreSQL is the ONLY production datasource.

## Canonical state (verified)

- `prisma/schema.prisma` provider: **postgresql** (restored by 89629b1 after
  the sqlite incident; guarded by the vercel-build gate and a source comment).
- `prisma/migrations/migration_lock.toml`: postgresql — consistent.
- 31 migration directories (2025-11-07 → 2026-12-01), PostgreSQL dialect.
- Local sandbox development uses a gitignored derived clone
  (`prisma/dev-local-sqlite.prisma` via `scripts/dev-sqlite.mjs`,
  `bun run dev:generate` / `dev:push`) — never the canonical schema.

## The 2026-12-04 incident (R-001)

Commit f963026 shipped `provider = "sqlite"`. Vercel generated a SQLite
client and deployed it; the production `postgresql://` DATABASE_URL was
rejected by the client on EVERY query ("the URL must start with the protocol
file:") — a full production database outage. Remediation chain:

1. `89629b1` — provider restored; dev-local override mechanism added.
2. `4b6765f` — `scripts/vercel-build.sh` now hard-fails when the schema
   provider is not postgresql, when a production-class build lacks
   DATABASE_URL, or when the URL protocol disagrees with the provider.
   Migration failures are CLASSIFIED (validation → hard fail; Supabase
   pooled-connection timeout → documented continue with the direct-URL
   remediation command).

## Chain replay (R-007 — resolved)

The "P1-14: migration chain cannot replay on a fresh database" blocker was
STALE: the misdated `20251124000001_mobile_executor_queue_v2` (references
the `Printer` table created by the later-dated `20261121000000_*`) was
repaired 2025-11-30 with `to_regclass` guards. Proof chain:

1. Static ordering audit (this mission): all 31 migrations scanned — every
   CREATE TABLE tracked; every unguarded ALTER/REFERENCES on a
   not-yet-created table flagged — **zero findings**.
2. CI (4b6765f+) now runs `prisma migrate deploy` on a FRESH postgres:16
   service database — the standing proof. The Migration Integrity workflow
   passed on b5a2be3 (idempotent second deploy, edited-migration tolerance,
   existing-installation baseline adoption).

## The payment-concurrency index (R-004)

`PaymentAttempt_active_order_unique ON ("orderId") WHERE "status" = 'created'`
exists ONLY in migration `20251110000000` — Prisma's schema DSL cannot
express partial indexes, so `prisma db push` NEVER creates it. CI previously
provisioned with `db push`, making the five real-Postgres suites fail by
design — hidden behind `continue-on-error: true`, which is how the
concurrency defect (10 active attempts where 1 was expected) shipped
invisibly on PR #24. CI now deploys REAL migrations, removed
continue-on-error, and runs the concurrent-checkout race 3× per run.

## Production migration strategy (unchanged, documented)

Production (Supabase) migrations are applied by the Vercel build's
`migrate deploy` (30s timeout against the pooled connection — classified as
warn+continue) plus idempotent `ensure-*.sql` scripts. For a proper
controlled deployment, run with a DIRECT (non-pooled) DATABASE_URL:

```
DATABASE_URL='postgresql://postgres:PASS@db.PROJECT.supabase.co:5432/postgres' \
  bunx prisma migrate deploy
```

**No production migrations were executed during this mission** (requires
explicit owner approval per the mission's safety rules). Drift check
before any future migration: compare `_prisma_migrations` rows against the
repository's migration directories; the known `Order.[shopId, customerToken]`
unique-constraint drift is documented in `scripts/vercel-build.sh`.

## Backup / rollback (pre-approval requirement)

Before ANY approved production migration: take a Supabase snapshot
(point-in-time restore window), record the current `_prisma_migrations`
state, and have the direct-URL rollback command ready. Do not rotate
`DEVICE_TOKEN_PEPPER` or delete device records as part of any migration.
