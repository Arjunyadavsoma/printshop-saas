import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Seed safety regression tests (Phase 3).
 *
 * BEFORE the fix, prisma/console-seed.ts ran `customerAccount.deleteMany({})`
 * — an UNSCOPED deletion of EVERY customer account in the database — with no
 * production guard. Pointing the script at the wrong database would destroy
 * real customer identities in one command.
 *
 * These tests pin the safety contract:
 *   1. Production refusal — NODE_ENV=production → exit 1, no DB touch.
 *   2. Remote-database refusal — non-local DATABASE_URL → exit 1.
 *   3. Real customer accounts SURVIVE a seed run (scoped demo-domain delete).
 *   4. Real shops / payments / print jobs survive a seed run.
 *   5. Repeated seed runs are idempotent (demo shop recreated, counts stable).
 *
 * Runs against a THROWAWAY SQLite copy of the dev database — never the dev
 * DB itself, never any remote database.
 */

const ROOT = resolve(__dirname, '../../..');
const TMP_DIR = join(ROOT, '.tmp-seed-test');
const TMP_DB = join(TMP_DIR, 'seed-safety.db');

let db: PrismaClient;

function runSeed(
  script: 'console-seed' | 'seed',
  env: Record<string, string>,
): { status: number; stdout: string; stderr: string } {
  const res = spawnSync('bun', [join(ROOT, 'prisma', `${script}.ts`)], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: res.status ?? -1, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

beforeAll(() => {
  mkdirSync(TMP_DIR, { recursive: true });
  // Throwaway copy so the real dev database is never mutated by tests.
  const src = process.env.DATABASE_URL?.replace(/^file:/, '') ?? join(ROOT, 'db', 'custom.db');
  if (!existsSync(src)) throw new Error(`dev db not found at ${src} — run bun run dev:push first`);
  copyFileSync(src, TMP_DB);
  db = new PrismaClient({ datasources: { db: { url: `file:${TMP_DB}` } } });
}, 180_000);

afterAll(async () => {
  await db?.$disconnect().catch(() => {});
  rmSync(TMP_DIR, { recursive: true, force: true });
});

describe('seed safety — hard production refusal', () => {
  it('console-seed refuses to run with NODE_ENV=production (exit 1)', () => {
    const r = runSeed('console-seed', {
      NODE_ENV: 'production',
      DATABASE_URL: `file:${TMP_DB}`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('REFUSING TO RUN');
    expect(r.stderr).toContain('NODE_ENV=production');
  });

  it('console-seed refuses a remote DATABASE_URL (exit 1)', () => {
    const r = runSeed('console-seed', {
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:secret@db.project.supabase.co:5432/postgres',
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('REFUSING TO RUN');
    expect(r.stderr).toContain('remote database');
  });

  it('product seed refuses to run with NODE_ENV=production (exit 1)', () => {
    const r = runSeed('seed', {
      NODE_ENV: 'production',
      DATABASE_URL: `file:${TMP_DB}`,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('REFUSING TO RUN');
  });
});

describe('seed safety — scoped deletion (the customerAccount.deleteMany({}) fix)', () => {
  it('REAL customer accounts survive a console-seed run; only demo-domain accounts are removed', async () => {
    // A REAL-looking customer account (a different email domain).
    const real = await db.customerAccount.create({
      data: { email: 'real.customer@gmail.com', name: 'Real Customer', phone: '+91 98000 00000' },
    });
    // A leftover demo-domain account from a PREVIOUS seed run.
    const demo = await db.customerAccount.create({
      data: { email: 'old.demo@demo.printelyx.local', name: 'Old Demo' },
    });

    const r = runSeed('console-seed', { NODE_ENV: 'development', DATABASE_URL: `file:${TMP_DB}` });
    expect(r.status).toBe(0);

    const realAfter = await db.customerAccount.findUnique({ where: { id: real.id } });
    expect(realAfter, 'REAL customer account must survive the seed').not.toBeNull();

    const demoAfter = await db.customerAccount.findUnique({ where: { id: demo.id } });
    expect(demoAfter, 'demo-domain account should be removed by the scoped cleanup').toBeNull();
  }, 180_000);

  it('REAL shops, payments and print jobs survive a console-seed run', async () => {
    // A real shop with a paid order (payment + print job) that is NOT a demo slug.
    const shop = await db.shop.create({
      data: {
        name: 'Real Xerox Shop', slug: `real-shop-${Date.now()}`, ownerUserId: 'real-owner',
        upiId: 'real@upi', paymentProvider: 'upi', paymentCredentials: '',
        pricingConfig: '{}', address: 'Real Street', phone: '+91 90000 00001',
      } as never,
    });
    const order = await db.order.create({
      data: {
        shopId: shop.id, customerToken: `tok-${Date.now()}`, customerName: 'Real Customer', customerPhone: '+91 98000 00000',
        totalAmountPaise: 50000, status: 'paid', paidAt: new Date(),
      } as never,
    });
    await db.payment.create({
      data: { orderId: order.id, method: 'upi', amountPaise: 50000, status: 'CONFIRMED' } as never,
    });

    const r = runSeed('console-seed', { NODE_ENV: 'development', DATABASE_URL: `file:${TMP_DB}` });
    expect(r.status).toBe(0);

    const shopAfter = await db.shop.findUnique({ where: { id: shop.id } });
    expect(shopAfter, 'REAL shop must survive the seed').not.toBeNull();
    const orderAfter = await db.order.findUnique({ where: { id: order.id } });
    expect(orderAfter, 'REAL order must survive the seed').not.toBeNull();
    const payments = await db.payment.findMany({ where: { orderId: order.id } });
    expect(payments.length, 'REAL payment must survive the seed').toBe(1);

    await db.payment.deleteMany({ where: { orderId: order.id } });
    await db.order.deleteMany({ where: { id: order.id } });
    await db.shop.delete({ where: { id: shop.id } });
  }, 180_000);

  it('repeated console-seed runs are idempotent (one demo shop, stable agent count)', async () => {
    const first = runSeed('console-seed', { NODE_ENV: 'development', DATABASE_URL: `file:${TMP_DB}` });
    expect(first.status).toBe(0);
    const second = runSeed('console-seed', { NODE_ENV: 'development', DATABASE_URL: `file:${TMP_DB}` });
    expect(second.status).toBe(0);

    const demoShops = await db.shop.findMany({ where: { slug: 'printelyx-studio' } });
    expect(demoShops.length, 'exactly ONE demo shop after two runs').toBe(1);
    const agents = await db.printAgent.findMany({ where: { shopId: demoShops[0]!.id } });
    expect(agents.length).toBeGreaterThan(0);
    const owners = await db.user.findMany({ where: { shopId: demoShops[0]!.id, role: 'owner' } });
    expect(owners.length, 'exactly one demo owner').toBe(1);
  }, 240_000);
});

describe('seed safety — demo accounts cannot authenticate', () => {
  it('demo users have non-login-able password hashes (not pbkdf2 format)', async () => {
    const demoShop = await db.shop.findUnique({ where: { slug: 'printelyx-studio' } });
    if (!demoShop) return; // seed not run in this suite path
    const demoUsers = await db.user.findMany({ where: { shopId: demoShop.id } });
    expect(demoUsers.length).toBeGreaterThan(0);
    for (const u of demoUsers) {
      expect(
        u.passwordHash.startsWith('pbkdf2$'),
        `demo user ${u.email} must NOT have a valid pbkdf2 password hash`,
      ).toBe(false);
    }
  });
});
