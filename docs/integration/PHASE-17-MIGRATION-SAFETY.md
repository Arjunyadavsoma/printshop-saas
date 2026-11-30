# Phase 17 — Database & Migration Safety Report (Migration-Correction Review)

> **Revision 2 — 2026-11-30.** This revision replaces the earlier report.
> The first remediation attempt (commit `d690240` — the
> `20261130120000` shim alone) was **correctly rejected** by review: a
> later-running migration cannot resolve a failure inside an earlier one.
> This revision is based on **real `prisma migrate deploy` execution against
> a disposable PostgreSQL 17.12**, not SQL string inspection.
>
> **Status: COMPLETE for fresh-install and existing-installation paths.**
> No production database was modified. No `migrate reset`. No migration
> records deleted. The single edited applied migration is justified and
> execution-proven safe below (§4).

---

## 1. Complete migration reading (lineage map)

All 28 migration directories were read in full. Table-creation lineage:

| Migration (sorted order) | Creates / materially touches |
| --- | --- |
| `20251107000000_init` | Shop, User, Order, PrintFile, PrintJob, PrintAgent, Subscription, AuditLog (+ indexes/FKs) |
| `20251107000001`–`20251119000000` (10 migrations) | Additive columns/tables: WebhookInbox, DeviceSyncState, Customer, PrintDeliveryAttempt, FileCleanupTask, PaymentAttempt, PaymentEvent, PairingTicket, DeviceCommand, PasswordResetToken, agent-token rotation columns |
| **`20251124000001_mobile_executor_queue_v2`** | PrintAgent/PrintJob queue-v2 columns, **PrinterPath table**, Printer-dependent statements (see §3) |
| `20261015172034_init` | **NO-OP** (`SELECT 1;`) — the accidentally-SQLite-dialect duplicate init, neutralized in Phase 6.8 (name kept for DBs that recorded it) |
| `20261015172035` | PaymentAttempt/PaymentEvent FKs (DO-guarded) |
| `20261120093000`–`20261129120000` (10 migrations) | PrintFile.sha256, **Printer + PrintSpec + PriceRule + Addon + Payment + OrderEvent + Notification** (product phase 1), order customer name, multi-task (drops PrintJob_active_file_unique), copies, shop location, clerkId, CustomerAccount, Refund, ShopGmailConnection + PaymentEvidence, taskPdfSha256 |
| `20261130120000_printerpath_forward_compat` | (Phase 17 shim — see §4) |
| `20261130130000_chain_schema_convergence` | (Phase 17 repair — see §5) |

## 2. Disposable PostgreSQL provision

Per the documented user-space recipe (`scripts/pg-env.sh`, Debian 13
trixie packages, no root):

```
apt-get download postgresql-17 postgresql-client-17 libllvm19 libpq5 ... (19 debs)
dpkg-deb -x → /tmp/pg-install/pgroot
initdb -D /tmp/pgdata --auth=trust --no-locale -E UTF8
pg_ctl start (127.0.0.1:5433, jit=off, unix_socket_directories=/tmp)
CREATE ROLE postgres LOGIN SUPERUSER; + scratch databases
```

Prisma CLI: **6.19.2** (via bunx).

## 3. Exact fresh-deploy failure (execution evidence)

`prisma migrate deploy` on the completely empty database `printshop_fresh`
with the pre-repair history (including the `20261130120000` shim):

```
Applying migration `20251107000000_init`
... (12 migrations apply cleanly) ...
Applying migration `20251124000001_mobile_executor_queue_v2`
Error: P3018
Migration name: 20251124000001_mobile_executor_queue_v2
Database error code: 42P01
Database error: ERROR: relation "Printer" does not exist
  (SqlState(E42P01), file namespace.c, routine RangeVarGetRelidExtended)
```

Confirmed facts:
- The first failure is exactly `20251124000001` at the unguarded
  `ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"` —
  `ADD COLUMN IF NOT EXISTS` guards the **column**, not the table.
- The deploy **stops** at the first failure; `20261130120000` (the shim)
  never executed — validating the review's rejection of the shim-only fix.
- No other migration fails before it.

## 4. The repair — guard-edit of `20251124000001` (+ retained shim)

### 4.1 What changed

The three Printer-dependent statements in
`20251124000001_mobile_executor_queue_v2` are now guarded on table
existence (`to_regclass('public."Printer"') IS NOT NULL`):

1. `ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"` (+ its index)
2. `ADD CONSTRAINT "PrinterPath_printerId_fkey" ... REFERENCES "Printer"`

On a fresh chain they are **skipped** (Printer is created later by
`20261121000000`); on any database where Printer exists they execute exactly
as before (no-op when the objects exist). Everything else in the migration
is untouched. The `20261130120000` shim (running after Printer creation)
then adds the printerUuid column + index + PrinterPath→Printer FK on fresh
chains; `20261130130000` (§5) converges the FK actions to the datamodel.

### 4.2 Why editing a recorded migration is PROVEN safe (policy rule 8)

Deployment status and compatibility implications, both execution-proven:

1. **Production does not run `migrate deploy` at all.** The Vercel build
   applies schema via `prisma db push` + surgical `ensure-*.sql` scripts
   (`scripts/vercel-build.sh`); `pg-migrate-prod.sh` uses `migrate diff`.
   Production's `_prisma_migrations` was verified **EMPTY** (Phase 6.6,
   `docs/payments/PHASE_6_6_INDEPENDENT_PAYMENT_AUDIT.md`). Migration-file
   edits cannot affect the production deploy path.
2. **No database can have recorded `20251124000001` via a successful fresh
   `migrate deploy`**: the pre-repair chain always fails at this migration
   before `20261121000000` (the chain's only Printer creator) can run — a
   logical impossibility, now also execution-observed. Any
   `_prisma_migrations` row for this name was written by
   `migrate resolve --applied` (which stores the CURRENT file checksum) or
   direct SQL.
3. **`migrate deploy` does not verify checksums of already-applied
   migrations.** Execution proof (Prisma 6.19.2): on a fully-deployed
   database, the recorded checksum of `20251124000001` was set to the
   ORIGINAL pre-repair value
   (`96c6ca0bea102bc46b18931e866ff30c77ff665182912e597f2fe58e68a068c0`)
   and deploy ran against the edited file:
   `No pending migrations to apply.` — exit 0. (Checksum format itself
   verified: Prisma's stored checksum == `sha256sum migration.sql`.)
   This is encoded as a permanent regression test
   (`EDITED-MIGRATION TOLERANCE`).
   Caveat: `prisma migrate dev` (not used by any sanctioned flow here —
   dev/staging/prod use db push, deploy, or resolve) does detect edits;
   developers must not `migrate dev` against shared databases regardless.
4. **The edited file converges in every database state**: all edited
   statements are existence-guarded → no-op-or-correct whether Printer
   exists, is absent, or the DB is mid-migration.

### 4.3 Execution results after the repair

| Path | Command | Result |
| --- | --- | --- |
| Fresh install (empty DB) | `migrate deploy` | **"All migrations have been successfully applied."** exit 0 — all 28 migrations |
| Status | `migrate status` | "Database schema is up to date!" |
| Idempotency | `migrate deploy` (2nd) | "No pending migrations to apply." exit 0 |
| Schema correctness | `migrate diff --from-url --to-schema-datamodel` | **"-- This is an empty migration."** (zero drift) |

## 5. Pre-existing drift discovered + convergence migration

The zero-drift target required a **new** migration,
`20261130130000_chain_schema_convergence`, because the fresh-deploy schema
(pre-existing chain defects, none introduced by this repair) drifted from
`schema.prisma` in 10 ways, all execution-quantified via `migrate diff`:

1. `UploadSession`/`UploadChunk` were **never in any migration** (prod gets
   them from `ensure-upload-tables.sql`) — a chain-fresh DB could not accept
   uploads. → created (guarded, exact datamodel shape).
2. `PrinterPath` FKs had `ON DELETE CASCADE` (from `20251124000001` +
   shim) vs datamodel's default **RESTRICT** for required relations. →
   converged to RESTRICT.
3. `ShopGmailConnection.shopId` / `PaymentEvidence.shopId` FKs CASCADE
   (from `20261128000000`) vs datamodel RESTRICT. → converged.
4. `PrinterPath.updatedAt` carried a DB-side DEFAULT vs `@updatedAt`
   client-side. → default dropped.
5. `CustomerAccount.clerkId` @@index missing (only the UNIQUE existed). →
   added.
6. `Order.customerId` FK to `CustomerAccount` never enforced. → added
   (SET NULL).
7–10. `PaymentEvidence`/`Refund` **partial** unique indexes vs the
   datamodel's full `@@unique`. → replaced with full uniques (PostgreSQL
   full uniques permit multiple NULLs, preserving the partial's semantics;
   matches a db-push database exactly).

The convergence migration is fully guarded and non-destructive (no DROP
TABLE / DROP COLUMN / TRUNCATE / DELETE; FK/index replacements are
same-name DROP IF EXISTS + guarded re-ADD inside the migration's single
transaction). On the production baseline-adoption path (§6) every statement
is already satisfied → no-op.

Post-convergence: **zero drift** (execution-verified, and locked in CI).

## 6. Existing-installation compatibility (execution-proven)

### 6.1 Production-shaped database (db push, empty `_prisma_migrations`)

Production's actual mechanism (`db push`) was simulated exactly:

1. `prisma db push --skip-generate` → "Your database is now in sync" —
   and `_prisma_migrations` **does not exist** (matches the Phase 6.6
   production audit).
2. Naive `migrate deploy` → **fails `P3005` — "The database schema is not
   empty"** — baselining is mandatory; this is documented behavior, now
   execution-locked as a regression test.
3. **Baseline adoption runbook** (the sanctioned path for pointing an
   existing production at `migrate deploy`):
   `for dir in prisma/migrations/*/; do bunx prisma migrate resolve --applied "$(basename $dir)"; done`
   → 28 migrations recorded.
4. `migrate deploy` → "No pending migrations to apply." exit 0.
5. Drift check → empty (baselining changed bookkeeping only).

### 6.2 Databases that recorded the ORIGINAL (pre-repair) checksums

Covered by the edited-migration-tolerance proof (§4.2.3): deploy skips
recorded migrations by **name** without checksum verification → exit 0.

## 7. Automated tests (the durable gates)

| Test | File | Runs against |
| --- | --- | --- |
| FRESH INSTALLATION (deploy from empty; status up-to-date) | `src/lib/queue/migration-execution.test.ts` | Real PostgreSQL (spawns the actual Prisma CLI); skips gracefully when no PG |
| FINAL SCHEMA CORRECTNESS (zero-drift diff + FK actions via pg_constraint + printerUuid/UploadSession presence + recorded-migration count) | same | same |
| IDEMPOTENCY (second deploy no-op) | same | same |
| EDITED-MIGRATION TOLERANCE (original recorded checksum still deploys) | same | same |
| EXISTING INSTALLATION (db-push shape: P3005; resolve --applied baseline → no-op; zero drift) | same | same |
| Static guard-rails (repair guards; shim + convergence idempotency; non-destructiveness) | `src/lib/queue/migration-safety.test.ts` | No DB (fast structural layer) |
| CI: real PostgreSQL 16 service running the full execution suite + an independent fresh-install/diff smoke | `.github/workflows/migration-integrity.yml` | GitHub Actions, on every prisma/** change |

Local execution run (PG 17.12): **5/5 execution tests pass** (34s), plus
the static layer.

## 8. Deployment paths summary

| Environment | Mechanism | State after this change |
| --- | --- | --- |
| Fresh install / staging replica / DR rebuild | `prisma migrate deploy` | **Works end-to-end, zero drift** (was: hard failure P3018/42P01) |
| Existing migrate-deploy databases | `prisma migrate deploy` | Unchanged behavior; edited-migration tolerance execution-proven |
| **Production** | `prisma db push` + ensure-*.sql (Vercel build) | **Completely unaffected** (migration files not consulted; `_prisma_migrations` empty) |
| Production → future `migrate deploy` adoption | resolve --applied baseline (§6.1) | Runbook tested; requires an authorized maintenance window |

## 9. Remaining external verification (explicitly not claimed)

- [ ] CI green run of `migration-integrity.yml` (will trigger on this push —
      verify on GitHub Actions after merge).
- [ ] Production `_prisma_migrations` re-verification (read-only, authorized
      connection) — the Phase 6.6 evidence is the latest available.
- [ ] The prod-vs-datamodel drift (ensure-scripts' CASCADE FKs + partial
      uniques vs schema.prisma's RESTRICT + full uniques) is a **separate,
      pre-existing production inconsistency** — documented here, out of
      Phase 17 scope, requires an authorized prod migration decision.

## 10. Verdict

**Phase 17 is COMPLETE**: the fresh-install path is repaired and
execution-proven end-to-end (all 28 migrations, zero drift, idempotent);
the existing-installation paths (migrate-deploy databases and the
production db-push shape with its tested baseline runbook) are both
defensible and covered by permanent automated gates in CI.
