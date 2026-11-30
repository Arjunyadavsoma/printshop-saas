import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Integration program Phase 17 (migration-correction review) — REAL
 * `prisma migrate deploy` execution tests.
 *
 * These are NOT SQL-string inspections. Every test spawns the actual Prisma
 * CLI against a REAL PostgreSQL server and asserts on execution results:
 *
 *   1. FRESH INSTALLATION      — the complete migration history applies
 *                                cleanly from an empty database (the
 *                                pre-repair chain failed at 20251124000001
 *                                with 42P01 `relation "Printer" does not
 *                                exist`).
 *   2. FINAL SCHEMA CORRECTNESS— `prisma migrate diff` from the deployed
 *                                database to prisma/schema.prisma is EMPTY
 *                                (zero drift), and FK referential actions
 *                                match the datamodel (RESTRICT/SET NULL/
 *                                CASCADE) via direct pg_constraint queries.
 *   3. IDEMPOTENCY             — a second deploy is a no-op.
 *   4. EDITED-MIGRATION TOLERANCE — a database that recorded the ORIGINAL
 *                                (pre-repair) checksum for the edited
 *                                20251124000001 migration still deploys
 *                                (Prisma migrate deploy does not verify
 *                                checksums of already-applied migrations —
 *                                execution-proven with Prisma 6.19.2).
 *   5. EXISTING INSTALLATION   — a production-shaped database (`prisma db
 *                                push`, verified to have NO _prisma_migrations
 *                                — matching the Phase 6.6 production audit)
 *                                cannot deploy without baselining (P3005);
 *                                the documented baseline-adoption procedure
 *                                (migrate resolve --applied × N) makes
 *                                deploy a clean no-op with zero drift.
 *
 * Environment contract (matches scripts/pg-env.sh and .github/workflows
 * ci.yml's postgres service):
 *   - PostgreSQL at 127.0.0.1:5433 (override with MIGRATION_TEST_SERVER_URL).
 *   - The file SKIPS (does not fail) when the server is unreachable — the
 *     no-PG environments of the default unit tier keep passing; CI's
 *     migration-integrity workflow runs this file with a real PostgreSQL.
 */

import { Client } from 'pg';

const SERVER_URL =
  process.env.MIGRATION_TEST_SERVER_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5433/postgres';
const MIGRATIONS_DIR = join(process.cwd(), 'prisma', 'migrations');

/**
 * The recorded checksum of the ORIGINAL (pre-repair) 20251124000001
 * migration.sql — SHA-256 of the unedited file, captured from the failed
 * deploy's _prisma_migrations row during the Phase 17 correction review
 * (Prisma's checksum = plain sha256 of migration.sql — verified by
 * comparing the stored value against `sha256sum` of the file).
 * Any database that recorded this migration before the repair carries
 * exactly this checksum.
 */
const ORIGINAL_20251124000001_CHECKSUM =
  '96c6ca0bea102bc46b18931e866ff30c77ff665182912e597f2fe58e68a068c0';

async function serverReachable(): Promise<boolean> {
  let client: Client | null = null;
  try {
    client = new Client({ connectionString: SERVER_URL, connectionTimeoutMillis: 2000 });
    await client.connect();
    return true;
  } catch {
    return false;
  } finally {
    await client?.end().catch(() => {});
  }
}

const reachable = await serverReachable();
const d = reachable ? describe : describe.skip;

const SUFFIX = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const FRESH_DB = `migration_exec_fresh_${SUFFIX}`;
const PRODLIKE_DB = `migration_exec_prodlike_${SUFFIX}`;

function dbUrl(name: string): string {
  // The server URL points at the maintenance database; swap the db name.
  const url = new URL(SERVER_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

interface PrismaRun {
  status: number;
  output: string;
}

/** Spawn the real Prisma CLI with the given subcommand against a database. */
function runPrisma(args: string[], databaseUrl: string): PrismaRun {
  const res = spawnSync('bunx', ['prisma', ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: 'utf8',
    timeout: 220_000,
  });
  return { status: res.status ?? -1, output: `${res.stdout ?? ''}\n${res.stderr ?? ''}` };
}

/** Run one SQL statement against the maintenance/server database. */
async function serverSql(sql: string): Promise<unknown> {
  const client = new Client({ connectionString: SERVER_URL });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

/** Query a test database directly. */
async function dbQuery(databaseName: string, sql: string): Promise<Record<string, unknown>[]> {
  const client = new Client({ connectionString: dbUrl(databaseName) });
  await client.connect();
  try {
    const res = await client.query(sql);
    return res.rows;
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  if (!reachable) return;
  await serverSql(`CREATE DATABASE "${FRESH_DB}";`);
  await serverSql(`CREATE DATABASE "${PRODLIKE_DB}";`);
}, 60_000);

afterAll(async () => {
  if (!reachable) return;
  // WITH (FORCE) disconnects any lingering pooled connection (PG 13+).
  await serverSql(`DROP DATABASE IF EXISTS "${FRESH_DB}" WITH (FORCE);`).catch(() => {});
  await serverSql(`DROP DATABASE IF EXISTS "${PRODLIKE_DB}" WITH (FORCE);`).catch(() => {});
}, 60_000);

d('Phase 17 — real migrate-deploy execution tests', () => {
  it(
    'FRESH INSTALLATION: the complete history applies cleanly from an empty database',
    { timeout: 240_000 },
    async () => {
      const res = runPrisma(['migrate', 'deploy'], dbUrl(FRESH_DB));
      expect(res.status).toBe(0);
      expect(res.output).toContain('All migrations have been successfully applied');

      // Status reports up-to-date.
      const status = runPrisma(['migrate', 'status'], dbUrl(FRESH_DB));
      expect(status.status).toBe(0);
      expect(status.output).toContain('Database schema is up to date');
    },
  );

  it(
    'FINAL SCHEMA CORRECTNESS: zero drift vs prisma/schema.prisma + FK actions per datamodel',
    { timeout: 240_000 },
    async () => {
      // Zero drift: the SQL to move the deployed DB onto the datamodel is empty.
      const diff = runPrisma(
        ['migrate', 'diff', '--from-url', dbUrl(FRESH_DB), '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
        dbUrl(FRESH_DB),
      );
      expect(diff.status).toBe(0);
      expect(diff.output.trim()).toBe('-- This is an empty migration.');

      // FK referential actions match the datamodel (confdeltype:
      // r=RESTRICT, c=CASCADE, n=SET NULL).
      const fkRows = await dbQuery(
        FRESH_DB,
        `SELECT conname, confdeltype FROM pg_constraint
         WHERE conname IN (
           'PrinterPath_printerId_fkey','PrinterPath_agentId_fkey',
           'ShopGmailConnection_shopId_fkey','PaymentEvidence_shopId_fkey',
           'Order_customerId_fkey','UploadChunk_uploadId_fkey'
         ) ORDER BY conname;`,
      );
      const fkMap = Object.fromEntries(fkRows.map((r) => [r.conname as string, r.confdeltype]));
      expect(fkMap['PrinterPath_printerId_fkey']).toBe('r'); // RESTRICT (datamodel default for required relations)
      expect(fkMap['PrinterPath_agentId_fkey']).toBe('r');
      expect(fkMap['ShopGmailConnection_shopId_fkey']).toBe('r');
      expect(fkMap['PaymentEvidence_shopId_fkey']).toBe('r');
      expect(fkMap['Order_customerId_fkey']).toBe('n'); // SET NULL (optional relation)
      expect(fkMap['UploadChunk_uploadId_fkey']).toBe('c'); // CASCADE

      // The P1-14 objects the original chain could not create on a fresh DB.
      const printerUuid = await dbQuery(
        FRESH_DB,
        `SELECT column_name FROM information_schema.columns
         WHERE table_name='Printer' AND column_name='printerUuid';`,
      );
      expect(printerUuid).toHaveLength(1);

      const tables = await dbQuery(
        FRESH_DB,
        `SELECT to_regclass('public."UploadSession"') AS a, to_regclass('public."UploadChunk"') AS b;`,
      );
      // to_regclass returns mixed-case identifiers quoted ("UploadSession").
      expect(tables[0]?.a).toBe('"UploadSession"');
      expect(tables[0]?.b).toBe('"UploadChunk"');

      // The migration count is recorded — every directory in the folder.
      const rows = await dbQuery(
        FRESH_DB,
        `SELECT count(*)::int AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL;`,
      );
      const dirs = readdirSync(MIGRATIONS_DIR).filter((x) => !x.startsWith('migration_lock'));
      expect(rows[0]?.n).toBe(dirs.length);
    },
  );

  it(
    'IDEMPOTENCY: a second deploy is a no-op',
    { timeout: 240_000 },
    async () => {
      const res = runPrisma(['migrate', 'deploy'], dbUrl(FRESH_DB));
      expect(res.status).toBe(0);
      expect(res.output).toContain('No pending migrations to apply');
    },
  );

  it(
    'EDITED-MIGRATION TOLERANCE: a database that recorded the ORIGINAL checksum still deploys',
    { timeout: 240_000 },
    async () => {
      // Simulate a pre-repair database: overwrite the recorded checksum of the
      // repaired migration with the ORIGINAL file's checksum (sha256 of the
      // pre-repair SQL). `migrate deploy` must still succeed — it does not
      // verify checksums of already-applied migrations (execution-proven,
      // Prisma 6.19.2). This is what makes the guard-edit safe for every
      // existing database state.
      await dbQuery(
        FRESH_DB,
        `UPDATE _prisma_migrations SET checksum='${ORIGINAL_20251124000001_CHECKSUM}'
         WHERE migration_name='20251124000001_mobile_executor_queue_v2';`,
      );

      const res = runPrisma(['migrate', 'deploy'], dbUrl(FRESH_DB));
      expect(res.status).toBe(0);
      expect(res.output).toContain('No pending migrations to apply');
    },
  );

  it(
    'EXISTING INSTALLATION (prod-like db push): P3005 without baseline; baseline adoption succeeds with zero drift',
    { timeout: 420_000 },
    async () => {
      // 1. Production's actual mechanism: db push (verified in Phase 6.6 to
      //    leave NO _prisma_migrations table).
      const push = runPrisma(['db', 'push', '--skip-generate'], dbUrl(PRODLIKE_DB));
      expect(push.status).toBe(0);
      expect(push.output).toContain('in sync');

      const hasMigrationsTable = await dbQuery(
        PRODLIKE_DB,
        `SELECT to_regclass('public._prisma_migrations') AS t;`,
      );
      expect(hasMigrationsTable[0]?.t).toBeNull(); // db push records nothing

      // 2. Unbaselined deploy FAILS with P3005 — documented behavior that
      //    makes baselining mandatory for db-push databases.
      const naive = runPrisma(['migrate', 'deploy'], dbUrl(PRODLIKE_DB));
      expect(naive.status).not.toBe(0);
      expect(naive.output).toContain('P3005');

      // 3. Baseline adoption: mark every existing migration as applied.
      const dirs = readdirSync(MIGRATIONS_DIR)
        .filter((x) => !x.startsWith('migration_lock'))
        .sort();
      expect(dirs.length).toBeGreaterThan(0);
      for (const name of dirs) {
        const resolved = runPrisma(['migrate', 'resolve', '--applied', name], dbUrl(PRODLIKE_DB));
        expect(resolved.status).toBe(0);
      }

      // 4. Deploy after baseline: clean no-op.
      const deploy = runPrisma(['migrate', 'deploy'], dbUrl(PRODLIKE_DB));
      expect(deploy.status).toBe(0);
      expect(deploy.output).toContain('No pending migrations to apply');

      // 5. The db-push schema still matches the datamodel (zero drift) —
      //    baselining changed bookkeeping only, not the schema.
      const diff = runPrisma(
        ['migrate', 'diff', '--from-url', dbUrl(PRODLIKE_DB), '--to-schema-datamodel', 'prisma/schema.prisma', '--script'],
        dbUrl(PRODLIKE_DB),
      );
      expect(diff.status).toBe(0);
      expect(diff.output.trim()).toBe('-- This is an empty migration.');
    },
  );
});
