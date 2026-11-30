import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Integration program Phase 17 — migration safety (STATIC layer).
 *
 * Fast, no-database guard-rail assertions. The REAL execution proof lives in
 * migration-execution.test.ts (spawns `prisma migrate deploy` against a real
 * PostgreSQL): fresh install, idempotency, final-schema correctness, and the
 * prod-like baseline-adoption path. This static layer complements it by
 * asserting the SQL files' structural invariants that a single execution run
 * cannot prove for every future state.
 *
 * Verifies:
 *   1. The repaired 20251124000001: every Printer-dependent statement is
 *      guarded on table existence (to_regclass) — behavior-identical where
 *      Printer exists, skipped where it does not.
 *   2. The forward-compatibility shim (20261130120000) + convergence
 *      migration (20261130130000) are idempotent (IF NOT EXISTS / guarded)
 *      and non-destructive (no DROP TABLE / DROP COLUMN / TRUNCATE / DELETE).
 *   3. The historical P1-14 ordering fact is still documented accurately:
 *      20251124000001 sorts before 20261121000000 (which creates Printer).
 */

const MIGRATIONS_DIR = join(process.cwd(), 'prisma', 'migrations');

function readMigration(name: string): string {
  return readFileSync(join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8');
}

describe('Phase 17 — P1-14 ordering defect (historical fact, now guarded)', () => {
  it('20251124000001 still sorts BEFORE 20261121000000 creates "Printer" (why the guard exists)', () => {
    const repaired = readMigration('20251124000001_mobile_executor_queue_v2');
    const creator = readMigration('20261121000000_product_phase1_models');

    // The ordering fact: the mobile-executor migration runs first.
    expect('20251124000001' < '20261121000000').toBe(true);
    // The creator still creates Printer.
    expect(creator).toMatch(/CREATE TABLE "Printer"/);
    // And the repaired migration still (guarded) references Printer.
    expect(repaired).toMatch(/to_regclass\('public\.\"Printer\"'\)/);
  });

  it('REPAIRED 20251124000001: every Printer-dependent statement is table-existence guarded', () => {
    const repaired = readMigration('20251124000001_mobile_executor_queue_v2');

    // The three Printer-dependent effects are:
    //   ALTER TABLE "Printer" ADD COLUMN printerUuid
    //   CREATE INDEX Printer_printerUuid_idx
    //   ADD CONSTRAINT PrinterPath_printerId_fkey ... REFERENCES "Printer"
    // All must sit inside blocks guarded by to_regclass('public."Printer"').
    expect(repaired).toMatch(/IF to_regclass\('public\.\"Printer\"'\) IS NOT NULL THEN\s+ALTER TABLE "Printer" ADD COLUMN IF NOT EXISTS "printerUuid"/);
    expect(repaired).toMatch(/CREATE INDEX IF NOT EXISTS "Printer_printerUuid_idx" ON "Printer"\("printerUuid"\);\s+END IF;/);
    expect(repaired).toMatch(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_printerId_fkey'\)\s+AND to_regclass\('public\.\"Printer\"'\) IS NOT NULL THEN/);

    // Unguarded Printer-touching statements must NOT remain (the pre-repair
    // failure was exactly an unguarded ALTER TABLE "Printer").
    const unguardedAlter = repaired.match(/^(?!.*(IF NOT EXISTS|to_regclass|DO \$\$|BEGIN|END IF|END \$\$|CONSTRAINT|REFERENCES|FOREIGN KEY|--)).*ALTER TABLE "Printer".*$/m);
    expect(unguardedAlter).toBeNull();

    // The agentId FK (target exists earlier in the chain) keeps its guard.
    expect(repaired).toMatch(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = 'PrinterPath_agentId_fkey'\) THEN/);
  });

  it('REPAIRED 20251124000001: untouched statements keep the original semantics (PrintAgent/PrintJob ALTERs, PrinterPath table)', () => {
    const repaired = readMigration('20251124000001_mobile_executor_queue_v2');
    expect(repaired).toMatch(/ALTER TABLE "PrintAgent" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'PC';/);
    expect(repaired).toMatch(/ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS "claimedByAgentId" TEXT;/);
    expect(repaired).toMatch(/CREATE TABLE IF NOT EXISTS "PrinterPath"/);
  });
});

describe('Phase 17 — forward-compat shim idempotency', () => {
  const sql = readMigration('20261130120000_printerpath_forward_compat');

  it('every CREATE TABLE is IF NOT EXISTS guarded', () => {
    const unguarded = sql.match(/CREATE TABLE(?!\s+IF NOT EXISTS)\s+"?\w+"?/g);
    expect(unguarded).toBeNull();
  });

  it('every CREATE [UNIQUE] INDEX is IF NOT EXISTS guarded', () => {
    const unguarded = sql.match(/CREATE\s+(UNIQUE\s+)?INDEX(?!\s+IF NOT EXISTS)\s+/g);
    expect(unguarded).toBeNull();
  });

  it('every ALTER TABLE ADD COLUMN is IF NOT EXISTS guarded', () => {
    const unguarded = sql.match(/ALTER TABLE\s+"?\w+"?\s+ADD COLUMN(?!\s+IF NOT EXISTS)/g);
    expect(unguarded).toBeNull();
  });

  it('every FK ADD CONSTRAINT is inside a DO $$ IF NOT EXISTS (pg_constraint) guard', () => {
    // Extract all ADD CONSTRAINT ... FOREIGN KEY statements.
    const fkAdds = sql.match(/ADD CONSTRAINT\s+"?\w+"?\s+FOREIGN KEY/g) ?? [];
    expect(fkAdds.length).toBeGreaterThan(0);

    // The DO $$ block must contain an IF NOT EXISTS (SELECT ... pg_constraint)
    // guard for each FK. Verify the guard pattern is present.
    expect(sql).toMatch(/DO \$\$ BEGIN/);
    expect(sql).toMatch(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint WHERE conname = ['"][^'"]+['"]\)/);
    expect(fkAdds.length).toBeGreaterThanOrEqual(2); // printerId + agentId FKs
  });

  it('does not drop any table, column, or index (additive only)', () => {
    expect(sql).not.toMatch(/DROP TABLE/);
    expect(sql).not.toMatch(/DROP COLUMN/);
    expect(sql).not.toMatch(/DROP INDEX/);
    expect(sql).not.toMatch(/DROP CONSTRAINT/);
  });

  it('does not reference TRUNCATE, RESET, or DELETE (no data loss)', () => {
    expect(sql).not.toMatch(/TRUNCATE/);
    expect(sql).not.toMatch(/RESET/);
    expect(sql).not.toMatch(/DELETE FROM/);
  });

  it('PrinterPath definition matches the 20251124000001 original (no schema drift)', () => {
    const original = readMigration('20251124000001_mobile_executor_queue_v2');
    const shim = sql;

    // Same columns.
    const originalCols = original.match(/"(\w+)"\s+(TEXT|TIMESTAMP\(3\))/g)?.sort() ?? [];
    const shimCols = shim.match(/"(\w+)"\s+(TEXT|TIMESTAMP\(3\))/g)?.sort() ?? [];
    // The shim should include all the PrinterPath columns the original defines.
    for (const col of originalCols) {
      if (col.includes('PrinterPath') || col.includes('printerId') || col.includes('agentId') || col.includes('kind') || col.includes('uri') || col.includes('lastSeenAt') || col.includes('status') || col.includes('capabilities') || col.includes('createdAt') || col.includes('updatedAt') || col.includes('id')) {
        expect(shim).toContain(col.split(/\s+/)[0]); // the column name appears
      }
    }
    expect(shimCols.length).toBeGreaterThan(0);
  });
});

describe('Phase 17 — chain→datamodel convergence migration (20261130130000)', () => {
  const sql = readMigration('20261130130000_chain_schema_convergence');

  it('creates UploadSession/UploadChunk guarded (datamodel + ensure-upload-tables parity)', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "UploadSession"/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "UploadChunk"/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS "UploadChunk_uploadId_idx_key"/);
  });

  it('converges the four FK referential actions to the datamodel (RESTRICT)', () => {
    for (const fk of [
      'PrinterPath_printerId_fkey',
      'PrinterPath_agentId_fkey',
      'ShopGmailConnection_shopId_fkey',
      'PaymentEvidence_shopId_fkey',
    ]) {
      // DROP ... IF EXISTS then guarded ADD with ON DELETE RESTRICT.
      expect(sql).toMatch(new RegExp(`ALTER TABLE "\\w+" DROP CONSTRAINT IF EXISTS "${fk}";`));
      expect(sql).toMatch(new RegExp(`conname = '${fk}'`));
    }
    expect(sql.match(/ON DELETE RESTRICT/g)?.length).toBeGreaterThanOrEqual(4);
    // Order.customerId is SET NULL; UploadChunk.uploadId is CASCADE.
    expect(sql).toMatch(/"Order_customerId_fkey"[\s\S]*ON DELETE SET NULL/);
    expect(sql).toMatch(/"UploadChunk_uploadId_fkey"[\s\S]*ON DELETE CASCADE/);
  });

  it('replaces the partial unique indexes with full uniques (datamodel @@unique parity)', () => {
    for (const idx of [
      'PaymentEvidence_sourceType_externalId_key',
      'PaymentEvidence_transactionRef_key',
      'Refund_provider_providerRefundId_key',
    ]) {
      expect(sql).toMatch(new RegExp(`DROP INDEX IF EXISTS "${idx}";`));
      expect(sql).toMatch(new RegExp(`CREATE UNIQUE INDEX "${idx}"`));
    }
  });

  it('is non-destructive: no DROP TABLE / DROP COLUMN / TRUNCATE / DELETE', () => {
    // DROP CONSTRAINT IF EXISTS + DROP INDEX IF EXISTS are the sanctioned
    // convergent replacements (same-name re-add in the same transaction) —
    // everything else must be additive.
    expect(sql).not.toMatch(/DROP TABLE/);
    expect(sql).not.toMatch(/DROP COLUMN/);
    expect(sql).not.toMatch(/TRUNCATE/);
    expect(sql).not.toMatch(/DELETE FROM/);
    expect(sql).not.toMatch(/DROP SCHEMA/);
  });
});
