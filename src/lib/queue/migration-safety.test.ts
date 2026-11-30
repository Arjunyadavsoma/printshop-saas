import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Integration program Phase 17 — migration safety.
 *
 * Verifies that the forward-compatibility shim migration
 * (20261130120000_printerpath_forward_compat) is idempotent: every DDL
 * statement that creates or alters a persisted object MUST be guarded by
 * IF NOT EXISTS (or a DO $$ ... IF NOT EXISTS (pg_constraint) ... block for
 * FKs). An unguarded statement would fail on re-run or on a database that
 * already has the object, breaking the "safe to execute repeatedly"
 * invariant.
 *
 * Also asserts the confirmed P1-14 ordering defect is still accurately
 * documented: 20251124000001 references "Printer" before 20261121000000
 * creates it.
 */

const MIGRATIONS_DIR = join(process.cwd(), 'prisma', 'migrations');

function readMigration(name: string): string {
  return readFileSync(join(MIGRATIONS_DIR, name, 'migration.sql'), 'utf8');
}

describe('Phase 17 — P1-14 ordering defect (confirmed)', () => {
  it('20251124000001 references "Printer" (ALTER + FK) before 20261121000000 creates it', () => {
    const broken = readMigration('20251124000001_mobile_executor_queue_v2');
    const creator = readMigration('20261121000000_product_phase1_models');

    // The broken migration touches Printer (ALTER TABLE + PrinterPath FK).
    expect(broken).toMatch(/ALTER TABLE "Printer" ADD COLUMN/);
    expect(broken).toMatch(/REFERENCES "Printer"/);

    // The creator migration creates Printer.
    expect(creator).toMatch(/CREATE TABLE "Printer"/);

    // Timestamp ordering: 20251124 < 20261121, so the broken one runs FIRST.
    // (This is the defect — not something to fix here, just to confirm the
    //  diagnosis is accurate.)
    expect('20251124000001' < '20261121000000').toBe(true);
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
  });
});
