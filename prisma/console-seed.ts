/**
 * PRINTELYX operator console seed.
 *
 * Creates a realistic demo dataset for the shopkeeper console so every
 * screen renders against real database rows: shop, owner, devices
 * (PrintAgent), printers, price rules, addons, customers, orders with
 * lifecycle events, print jobs across the full status set, notifications,
 * device commands and an audit trail.
 *
 * Idempotent: wipes ONLY the demo shop's rows and demo-owned customer
 * accounts first (FK-safe order). All timestamps are relative to "now" so
 * Today-metrics show data.
 *
 * SAFETY (2026-12-04 remediation): this script previously ran
 * `customerAccount.deleteMany({})` — an UNSCOPED deletion of EVERY
 * customer account in the database — with no production guard. It now:
 *   1. HARD-REFUSES to run when NODE_ENV=production (exit 1).
 *   2. HARD-REFUSES non-local database URLs (anything that is not
 *      localhost/127.0.0.1/file: — e.g. a Supabase production URL) unless
 *      DEMO_SEED_ALLOW_REMOTE=1 is set for a deliberate disposable run.
 *   3. Deletes customer accounts ONLY by the reserved demo email domain
 *      @demo.printelyx.local (real users can never be caught — the domain
 *      is not routable and only this seed creates it).
 *   4. Demo users carry the non-login-able passwordHash
 *      'seed-disabled-no-login' (not a valid pbkdf2$… hash → the login
 *      path always rejects them).
 *
 * Run (local dev only): bun prisma/console-seed.ts
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

const db = new PrismaClient();

const SHOP_SLUG = 'printelyx-studio';

/** Reserved, non-routable domain — only this seed creates accounts here. */
const DEMO_EMAIL_DOMAIN = '@demo.printelyx.local';

/** Refuse to run anywhere that could hold real data. */
function assertSafeEnvironment(): void {
  if (process.env.NODE_ENV === 'production') {
    console.error(
      '[console-seed] REFUSING TO RUN: NODE_ENV=production. ' +
        'This demo seed deletes data and must never touch a production database.',
    );
    process.exit(1);
  }
  const url = process.env.DATABASE_URL ?? '';
  const isLocal =
    url.startsWith('file:') ||
    /@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url) ||
    url === '';
  if (!isLocal && process.env.DEMO_SEED_ALLOW_REMOTE !== '1') {
    console.error(
      '[console-seed] REFUSING TO RUN: DATABASE_URL points at a remote database. ' +
        'The demo seed deletes rows and is only safe against a local/dev database. ' +
        'If this is a deliberate disposable/staging run, set DEMO_SEED_ALLOW_REMOTE=1.',
    );
    process.exit(1);
  }
}

const now = Date.now();
const minAgo = (m: number) => new Date(now - m * 60_000);
const hrAgo = (h: number) => new Date(now - h * 3_600_000);
const dayAgo = (d: number) => new Date(now - d * 86_400_000);
const minAhead = (m: number) => new Date(now + m * 60_000);

async function main() {
  assertSafeEnvironment();
  console.log('Seeding PRINTELYX console dataset…');

  // ── Wipe previous seed (FK-safe order) ─────────────────────────────
  const oldShop = await db.shop.findUnique({ where: { slug: SHOP_SLUG } });
  if (oldShop) {
    console.log(`Removing previous seed shop (${oldShop.id})…`);
    await db.notification.deleteMany({ where: { shopId: oldShop.id } });
    await db.deviceCommand.deleteMany({ where: { shopId: oldShop.id } });
    await db.printJob.deleteMany({ where: { shopId: oldShop.id } });
    await db.orderEvent.deleteMany({ where: { orderId: { in: (await db.order.findMany({ where: { shopId: oldShop.id }, select: { id: true } })).map(o => o.id) } } });
    await db.printFile.deleteMany({ where: { order: { shopId: oldShop.id } } });
    await db.order.deleteMany({ where: { shopId: oldShop.id } });
    await db.printerPath.deleteMany({ where: { agent: { shopId: oldShop.id } } });
    await db.printer.deleteMany({ where: { shopId: oldShop.id } });
    await db.printAgent.deleteMany({ where: { shopId: oldShop.id } });
    await db.pairingTicket.deleteMany({ where: { shopId: oldShop.id } });
    await db.priceRule.deleteMany({ where: { shopId: oldShop.id } });
    await db.addon.deleteMany({ where: { shopId: oldShop.id } });
    await db.auditLog.deleteMany({ where: { shopId: oldShop.id } });
    await db.user.deleteMany({ where: { shopId: oldShop.id } });
    await db.customer.deleteMany({ where: { shopId: oldShop.id } });
    await db.shop.delete({ where: { id: oldShop.id } });
  }

  // Demo-owned customer accounts ONLY (reserved domain) — unconditional:
  // accounts on @demo.printelyx.local are seed-owned BY DEFINITION, so their
  // cleanup must not depend on the demo shop's existence. Real customer
  // accounts are never touched — the old unscoped deleteMany({}) is gone.
  const demoAccounts = await db.customerAccount.deleteMany({
    where: { email: { endsWith: DEMO_EMAIL_DOMAIN } },
  });
  if (demoAccounts.count > 0) {
    console.log(`Removed ${demoAccounts.count} demo customer accounts (${DEMO_EMAIL_DOMAIN}).`);
  }

  // ── Shop ───────────────────────────────────────────────────────────
  const shop = await db.shop.create({
    data: {
      name: 'PRINTELYX Print Studio',
      slug: SHOP_SLUG,
      ownerUserId: 'seed-owner',
      upiId: 'printelyx@upi',
      upiPayeeName: 'PRINTELYX Print Studio',
      paymentProvider: 'upi',
      paymentCredentials: '',
      pricingConfig: '{}',
      address: '12, MG Road, Bengaluru',
      fullAddress: '12, MG Road, Off Brigade Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      phone: '+91 98450 12345',
      timezone: 'Asia/Kolkata',
      isActive: true,
      isOpen: true,
      acceptingOrders: true,
      paymentMethods: 'both',
      paymentMode: 'UPI_THEN_PRINT',
      subscriptionTier: 'pro',
      description: 'Documents, photos, binding and stationery — same-day pickup.',
      businessHours: 'Mon–Sat 09:00–20:30, Sun 10:00–18:00',
      openingHours: {
        mon: { open: '09:00', close: '20:30' },
        tue: { open: '09:00', close: '20:30' },
        wed: { open: '09:00', close: '20:30' },
        thu: { open: '09:00', close: '20:30' },
        fri: { open: '09:00', close: '20:30' },
        sat: { open: '09:00', close: '20:30' },
        sun: { open: '10:00', close: '18:00' },
      },
      languages: ['en', 'kn', 'hi'],
      urgencySurchargePaise: 2000,
      minutesPerPageBw: 1,
      minutesPerPageColor: 2,
    },
  });

  // ── Owner + staff users ────────────────────────────────────────────
  const owner = await db.user.create({
    data: {
      email: 'owner@printelyx.demo',
      phone: '+91 98450 12345',
      passwordHash: 'seed-disabled-no-login',
      role: 'owner',
      name: 'Arjun Yadav',
      shopId: shop.id,
      lastLoginAt: minAgo(14),
    },
  });
  const operator = await db.user.create({
    data: {
      email: 'counter@printelyx.demo',
      phone: '+91 98450 12346',
      passwordHash: 'seed-disabled-no-login',
      role: 'operator',
      name: 'Meera Kulkarni',
      shopId: shop.id,
    },
  });

  // ── Devices (PrintAgent) ───────────────────────────────────────────
  const frontPc = await db.printAgent.create({
    data: {
      shopId: shop.id,
      name: 'Front Desk PC',
      tokenHash: randomUUID().replace(/-/g, ''),
      kind: 'PC',
      platform: 'windows',
      os: 'Windows 11 Pro 23H2',
      appVersion: '2.4.1',
      capabilities: '["queue.v2","printer.discovery","remote.commands","pdf.verify"]',
      agentName: 'Front counter workstation',
      machineId: 'fpc-7c1a-4b2e-9d30',
      isOnline: true,
      lastSeenAt: minAgo(0.3),
      isEnabled: true,
      printerName: 'HP LaserJet Pro M404dn',
    },
  });
  const backPc = await db.printAgent.create({
    data: {
      shopId: shop.id,
      name: 'Back Office PC',
      tokenHash: randomUUID().replace(/-/g, ''),
      kind: 'PC',
      platform: 'windows',
      os: 'Windows 10 Pro 22H2',
      appVersion: '2.3.9',
      capabilities: '["queue.v2","printer.discovery"]',
      agentName: 'Back office workstation',
      machineId: 'bpc-3e5f-8a90-1c2d',
      isOnline: false,
      lastSeenAt: hrAgo(3.2),
      isEnabled: true,
    },
  });
  const tablet = await db.printAgent.create({
    data: {
      shopId: shop.id,
      name: 'Store Tablet',
      tokenHash: randomUUID().replace(/-/g, ''),
      kind: 'MOBILE',
      platform: 'android',
      os: 'Android 14',
      appVersion: '1.8.0',
      capabilities: '["queue.v2","notifications"]',
      agentName: 'Counter tablet',
      machineId: 'tab-9a2b-6f4d-0e8c',
      isOnline: true,
      lastSeenAt: minAgo(1.4),
      isEnabled: true,
    },
  });

  // ── Printers ───────────────────────────────────────────────────────
  const hpLaser = await db.printer.create({
    data: {
      shopId: shop.id,
      agentId: frontPc.id,
      systemName: 'HP LaserJet Pro M404dn',
      displayName: 'HP LaserJet — Front Counter',
      supportsColor: false,
      supportsDuplex: true,
      paperSizes: ['A4', 'A5', 'Letter'],
      isDefaultBw: true,
      status: 'ONLINE',
      speedPpm: 38,
      pagesPrintedToday: 214,
      counterDate: new Date(),
      lastSeenAt: minAgo(0.3),
      enabled: true,
      printerUuid: 'uuid-hp-m404-front',
    },
  });
  const canonG3 = await db.printer.create({
    data: {
      shopId: shop.id,
      agentId: frontPc.id,
      systemName: 'Canon PIXMA G3010',
      displayName: 'Canon Color — Front Counter',
      supportsColor: true,
      supportsDuplex: false,
      paperSizes: ['A4', 'A5', '4x6'],
      isDefaultColor: true,
      status: 'ONLINE',
      statusDetail: 'Ink low — magenta (est. 120 pages left)',
      speedPpm: 11,
      pagesPrintedToday: 86,
      counterDate: new Date(),
      lastSeenAt: minAgo(0.3),
      enabled: true,
      printerUuid: 'uuid-canon-g3010',
    },
  });
  const epsonL3 = await db.printer.create({
    data: {
      shopId: shop.id,
      agentId: frontPc.id,
      systemName: 'Epson EcoTank L3250',
      displayName: 'Epson EcoTank — Front Counter',
      supportsColor: true,
      supportsDuplex: true,
      paperSizes: ['A4', 'A5', 'Letter'],
      status: 'ONLINE',
      speedPpm: 15,
      pagesPrintedToday: 43,
      counterDate: new Date(),
      lastSeenAt: minAgo(0.3),
      enabled: true,
      printerUuid: 'uuid-epson-l3250',
    },
  });
  const brother = await db.printer.create({
    data: {
      shopId: shop.id,
      agentId: backPc.id,
      systemName: 'Brother HL-L2350DW',
      displayName: 'Brother Mono — Back Office',
      supportsColor: false,
      supportsDuplex: true,
      paperSizes: ['A4'],
      status: 'OFFLINE',
      statusDetail: 'Device lost connection 3h ago — last known ready',
      speedPpm: 32,
      pagesPrintedToday: 12,
      counterDate: new Date(),
      lastSeenAt: hrAgo(3.2),
      enabled: true,
      printerUuid: 'uuid-brother-hll2350',
    },
  });
  await db.printer.create({
    data: {
      shopId: shop.id,
      agentId: backPc.id,
      systemName: 'Xerox WorkCentre 3025',
      displayName: 'Xerox Backup — Back Office',
      supportsColor: false,
      supportsDuplex: false,
      paperSizes: ['A4'],
      status: 'OFFLINE',
      statusDetail: 'Disabled for maintenance — drum replacement pending',
      speedPpm: 21,
      enabled: false,
      lastSeenAt: hrAgo(26),
      printerUuid: 'uuid-xerox-wc3025',
    },
  });

  // Printer paths (multi-route access evidence)
  await db.printerPath.create({
    data: { printerId: hpLaser.id, agentId: frontPc.id, kind: 'WINDOWS_QUEUE', uri: 'windows:HP_LaserJet_Pro_M404dn', lastSeenAt: minAgo(0.3), status: 'online', capabilities: '{}' },
  });
  await db.printerPath.create({
    data: { printerId: canonG3.id, agentId: frontPc.id, kind: 'WINDOWS_QUEUE', uri: 'windows:Canon_PIXMA_G3010', lastSeenAt: minAgo(0.3), status: 'online', capabilities: '{}' },
  });
  await db.printerPath.create({
    data: { printerId: epsonL3.id, agentId: frontPc.id, kind: 'LAN_IPP', uri: 'ipp://192.168.1.62:631/ipp/print', lastSeenAt: minAgo(0.3), status: 'online', capabilities: '{}' },
  });
  await db.printerPath.create({
    data: { printerId: brother.id, agentId: backPc.id, kind: 'WINDOWS_QUEUE', uri: 'windows:Brother_HL-L2350DW', lastSeenAt: hrAgo(3.2), status: 'offline', capabilities: '{}' },
  });

  // ── Pricing ────────────────────────────────────────────────────────
  const rulesData = [
    { paperSize: 'A4', paperType: 'PLAIN', colorMode: 'BW', sides: 'SINGLE', slabs: [{ minPages: 1, perPagePaise: 200 }, { minPages: 50, perPagePaise: 150 }, { minPages: 200, perPagePaise: 120 }] },
    { paperSize: 'A4', paperType: 'PLAIN', colorMode: 'BW', sides: 'DOUBLE', slabs: [{ minPages: 1, perPagePaise: 150 }, { minPages: 50, perPagePaise: 110 }] },
    { paperSize: 'A4', paperType: 'PLAIN', colorMode: 'COLOR', sides: 'SINGLE', slabs: [{ minPages: 1, perPagePaise: 1000 }, { minPages: 20, perPagePaise: 800 }] },
    { paperSize: 'A4', paperType: 'PLAIN', colorMode: 'COLOR', sides: 'DOUBLE', slabs: [{ minPages: 1, perPagePaise: 800 }] },
    { paperSize: 'A4', paperType: 'BOND', colorMode: 'BW', sides: 'SINGLE', slabs: [{ minPages: 1, perPagePaise: 300 }] },
    { paperSize: 'A4', paperType: 'BOND', colorMode: 'COLOR', sides: 'SINGLE', slabs: [{ minPages: 1, perPagePaise: 1200 }] },
    { paperSize: 'A3', paperType: 'PLAIN', colorMode: 'BW', sides: 'SINGLE', slabs: [{ minPages: 1, perPagePaise: 400 }] },
    { paperSize: 'A3', paperType: 'PLAIN', colorMode: 'COLOR', sides: 'SINGLE', slabs: [{ minPages: 1, perPagePaise: 2000 }] },
  ];
  for (const r of rulesData) {
    await db.priceRule.create({ data: { shopId: shop.id, ...r, slabs: r.slabs, effectiveFrom: dayAgo(12) } });
  }
  await db.addon.createMany({
    data: [
      { shopId: shop.id, kind: 'staple', label: 'Stapling', pricePaise: 500, pricingUnit: 'PER_ORDER' },
      { shopId: shop.id, kind: 'spiral_bind', label: 'Spiral binding', pricePaise: 6000, pricingUnit: 'PER_ORDER' },
      { shopId: shop.id, kind: 'laminate', label: 'Lamination (per sheet)', pricePaise: 2000, pricingUnit: 'PER_SHEET' },
    ],
  });

  // ── Customers ──────────────────────────────────────────────────────
  const cust = (name: string, localPart: string, phone: string) =>
    db.customerAccount.create({ data: { name, email: `${localPart}${DEMO_EMAIL_DOMAIN}`, phone } });
  const cAarav = await cust('Aarav Sharma', 'aarav.sharma', '+91 90080 11111');
  const cPriya = await cust('Priya Patel', 'priya.patel', '+91 90080 22222');
  const cVikram = await cust('Vikram Singh', 'vikram.singh', '+91 90080 33333');
  const cNeha = await cust('Neha Gupta', 'neha.gupta', '+91 90080 44444');
  const cRohan = await cust('Rohan Mehta', 'rohan.mehta', '+91 90080 55555');
  const cSneha = await cust('Sneha Iyer', 'sneha.iyer', '+91 90080 66666');

  // Shop-scoped customer directory rows (what /shop/customers shows)
  const custRows: Array<{ name: string; phone: string; account: string }> = [
    { name: 'Aarav Sharma', phone: '+91 90080 11111', account: cAarav.id },
    { name: 'Priya Patel', phone: '+91 90080 22222', account: cPriya.id },
    { name: 'Vikram Singh', phone: '+91 90080 33333', account: cVikram.id },
    { name: 'Neha Gupta', phone: '+91 90080 44444', account: cNeha.id },
    { name: 'Rohan Mehta', phone: '+91 90080 55555', account: cRohan.id },
    { name: 'Sneha Iyer', phone: '+91 90080 66666', account: cSneha.id },
  ];
  for (const c of custRows) {
    await db.customer.create({ data: { shopId: shop.id, name: c.name, phone: c.phone, email: `${c.name.split(' ')[0].toLowerCase()}@demo.printelyx.local` } });
  }

  // ── Orders + files + events + jobs ─────────────────────────────────
  type SeedFile = { filename: string; pages: number; color: 'bw' | 'color'; copies: number; duplex: boolean; sizeMb: number; paperSize?: string };
  type SeedOrder = {
    number: string; customer: string; customerAccount?: string; phone: string;
    status: string; totalPaise: number; placed: Date; paidAt?: Date; readyAt?: Date; collectedAt?: Date;
    urgent?: boolean; pickup?: string; token: string; files: SeedFile[]; cancelReason?: string;
    paidLabel?: string;
  };

  const orders: SeedOrder[] = [
    // ── Awaiting payment (today) ──
    {
      number: 'PX-1041', customer: 'Aarav Sharma', customerAccount: cAarav.id, phone: '+91 90080 11111',
      status: 'awaiting_payment', totalPaise: 8000, placed: minAgo(6), token: 'K4XTN2',
      files: [{ filename: 'physics-assignment-4.pdf', pages: 40, color: 'bw', copies: 1, duplex: true, sizeMb: 2.1 }],
    },
    {
      number: 'PX-1040', customer: 'Walk-in — Rahul Verma', phone: '+91 90080 77777',
      status: 'awaiting_payment', totalPaise: 2500, placed: minAgo(18), token: 'P9WLQ7',
      files: [{ filename: 'train-ticket.pdf', pages: 2, color: 'bw', copies: 1, duplex: false, sizeMb: 0.4 }],
    },
    // ── Paid, queued (today) ──
    {
      number: 'PX-1039', customer: 'Priya Patel', customerAccount: cPriya.id, phone: '+91 90080 22222',
      status: 'paid', totalPaise: 24000, placed: minAgo(32), paidAt: minAgo(31), token: 'M2RBH8', urgent: true, pickup: '4821',
      files: [
        { filename: 'project-report-final.pdf', pages: 60, color: 'bw', copies: 2, duplex: true, sizeMb: 5.8 },
        { filename: 'cover-page.pdf', pages: 1, color: 'color', copies: 2, duplex: false, sizeMb: 1.2 },
      ],
    },
    {
      number: 'PX-1038', customer: 'Vikram Singh', customerAccount: cVikram.id, phone: '+91 90080 33333',
      status: 'paid', totalPaise: 9000, placed: hrAgo(1.1), paidAt: hrAgo(1.0), token: 'T7YDN4', pickup: '4819',
      files: [{ filename: 'kannada-notes-unit3.pdf', pages: 45, color: 'bw', copies: 1, duplex: true, sizeMb: 3.3 }],
    },
    {
      number: 'PX-1037', customer: 'Sneha Iyer', customerAccount: cSneha.id, phone: '+91 90080 66666',
      status: 'paid', totalPaise: 4000, placed: hrAgo(1.8), paidAt: hrAgo(1.7), token: 'R3KFM6', pickup: '4817',
      files: [{ filename: 'poster-draft.png', pages: 2, color: 'color', copies: 2, duplex: false, sizeMb: 6.0, paperSize: 'A3' }],
    },
    // ── Printing (now) ──
    {
      number: 'PX-1036', customer: 'Neha Gupta', customerAccount: cNeha.id, phone: '+91 90080 44444',
      status: 'printing', totalPaise: 15500, placed: hrAgo(2.2), paidAt: hrAgo(2.1), token: 'N8QJT5', pickup: '4812',
      files: [{ filename: 'thesis-chapter2.pdf', pages: 110, color: 'bw', copies: 1, duplex: true, sizeMb: 9.4 }],
    },
    {
      number: 'PX-1035', customer: 'Rohan Mehta', customerAccount: cRohan.id, phone: '+91 90080 55555',
      status: 'printing', totalPaise: 6500, placed: hrAgo(2.6), paidAt: hrAgo(2.5), token: 'H5VXC9', pickup: '4810',
      files: [{ filename: 'portfolio-prints.pdf', pages: 8, color: 'color', copies: 1, duplex: false, sizeMb: 14.2 }],
    },
    // ── Ready for pickup ──
    {
      number: 'PX-1034', customer: 'Priya Patel', customerAccount: cPriya.id, phone: '+91 90080 22222',
      status: 'ready', totalPaise: 3000, placed: hrAgo(3.4), paidAt: hrAgo(3.3), readyAt: hrAgo(3.0), token: 'B6GZL1', pickup: '4808',
      files: [{ filename: 'presentation-slides.pdf', pages: 15, color: 'color', copies: 1, duplex: false, sizeMb: 4.5 }],
    },
    {
      number: 'PX-1033', customer: 'Aarav Sharma', customerAccount: cAarav.id, phone: '+91 90080 11111',
      status: 'ready', totalPaise: 12000, placed: hrAgo(4.1), paidAt: hrAgo(4.0), readyAt: hrAgo(3.6), token: 'Z9WPV3', pickup: '4805',
      files: [{ filename: 'chemistry-lab-manual.pdf', pages: 80, color: 'bw', copies: 1, duplex: true, sizeMb: 6.7 }],
    },
    {
      number: 'PX-1032', customer: 'Walk-in — Divya Rao', phone: '+91 90080 88888',
      status: 'ready', totalPaise: 500, placed: hrAgo(5), paidAt: hrAgo(5), readyAt: hrAgo(4.8), token: 'C4MLN7', pickup: '4801',
      files: [{ filename: 'xerox-id-proof.pdf', pages: 1, color: 'bw', copies: 2, duplex: false, sizeMb: 0.3 }],
    },
    // ── Collected ──
    {
      number: 'PX-1031', customer: 'Vikram Singh', customerAccount: cVikram.id, phone: '+91 90080 33333',
      status: 'collected', totalPaise: 7500, placed: hrAgo(7), paidAt: hrAgo(7), readyAt: hrAgo(6.4), collectedAt: hrAgo(6.1), token: 'L2HTK8', pickup: '4797',
      files: [{ filename: 'gst-invoices-oct.pdf', pages: 25, color: 'bw', copies: 3, duplex: false, sizeMb: 1.9 }],
    },
    {
      number: 'PX-1030', customer: 'Neha Gupta', customerAccount: cNeha.id, phone: '+91 90080 44444',
      status: 'collected', totalPaise: 18000, placed: dayAgo(1), paidAt: dayAgo(1), readyAt: dayAgo(1), collectedAt: hrAgo(20), token: 'J7DQB4', pickup: '4790',
      files: [{ filename: 'thesis-chapter1.pdf', pages: 130, color: 'bw', copies: 1, duplex: true, sizeMb: 11.0 }],
    },
    {
      number: 'PX-1029', customer: 'Sneha Iyer', customerAccount: cSneha.id, phone: '+91 90080 66666',
      status: 'collected', totalPaise: 2600, placed: dayAgo(1), paidAt: dayAgo(1), readyAt: dayAgo(1), collectedAt: dayAgo(1), token: 'W8NRX2', pickup: '4786',
      files: [{ filename: 'wedding-card-proof.pdf', pages: 4, color: 'color', copies: 3, duplex: false, sizeMb: 8.4 }],
    },
    {
      number: 'PX-1028', customer: 'Rohan Mehta', customerAccount: cRohan.id, phone: '+91 90080 55555',
      status: 'collected', totalPaise: 4400, placed: dayAgo(2), paidAt: dayAgo(2), readyAt: dayAgo(2), collectedAt: dayAgo(2), token: 'F5CJW6', pickup: '4779',
      files: [{ filename: 'gym-flyers.pdf', pages: 22, color: 'color', copies: 2, duplex: false, sizeMb: 12.6 }],
    },
    // ── Cancelled / refunded ──
    {
      number: 'PX-1027', customer: 'Walk-in — Sameer Khan', phone: '+91 90080 99999',
      status: 'cancelled', totalPaise: 1500, placed: dayAgo(1), token: 'V3TRP9',
      cancelReason: 'Customer did not pay within the 30-minute hold window',
      files: [{ filename: 'boarding-pass.pdf', pages: 1, color: 'bw', copies: 1, duplex: false, sizeMb: 0.2 }],
    },
    {
      number: 'PX-1026', customer: 'Aarav Sharma', customerAccount: cAarav.id, phone: '+91 90080 11111',
      status: 'refunded', totalPaise: 6000, placed: dayAgo(2), paidAt: dayAgo(2), token: 'Q6YBN5',
      cancelReason: 'Duplicate order — refunded via UPI',
      files: [{ filename: 'maths-notes.pdf', pages: 30, color: 'bw', copies: 1, duplex: true, sizeMb: 2.8 }],
    },
  ];

  const createdJobs: Array<{ jobId: string; printerId: string | null; agentId: string | null; status: string }> = [];

  let orderIdx = 0;
  for (const o of orders) {
    const order = await db.order.create({
      data: {
        shopId: shop.id,
        orderNumber: o.number,
        customerToken: o.token,
        customerId: o.customerAccount ?? null,
        customerName: o.customer,
        customerPhone: o.phone,
        status: o.status,
        totalAmountPaise: o.totalPaise,
        subtotalPaise: o.totalPaise,
        addonsPaise: 0,
        paymentProvider: o.paidAt ? 'upi' : null,
        paymentTxnId: o.paidAt ? `UPI${Math.floor(Math.random() * 9e9 + 1e9)}` : null,
        paymentUtr: o.paidAt ? `UTR${Math.floor(Math.random() * 9e11 + 1e11)}` : null,
        paidAt: o.paidAt ?? null,
        placedAt: o.placed,
        readyAt: o.readyAt ?? null,
        collectedAt: o.collectedAt ?? null,
        cancelledAt: o.status === 'cancelled' || o.status === 'refunded' ? dayAgo(1) : null,
        cancelReason: o.cancelReason ?? null,
        pickupCode: o.pickup ?? null,
        urgent: o.urgent ?? false,
        createdAt: o.placed,
        priceSnapshot: { currency: 'INR', lines: o.files.map(f => ({ label: f.filename, pages: f.pages, copies: f.copies, colorMode: f.color, perPagePaise: f.color === 'color' ? 1000 : 200 })) },
      },
    });

    // Lifecycle events
    const events: Array<{ type: string; at: Date; actor: string; data?: object }> = [
      { type: 'order_created', at: o.placed, actor: 'customer', data: { orderNumber: o.number, channel: 'web' } },
    ];
    if (o.paidAt) events.push({ type: 'payment_confirmed', at: o.paidAt, actor: 'system', data: { provider: 'upi', amountPaise: o.totalPaise } });
    if (o.status === 'printing' || o.status === 'ready' || o.status === 'collected') {
      events.push({ type: 'print_started', at: new Date((o.paidAt ?? o.placed).getTime() + 4 * 60_000), actor: 'agent' });
      events.push({ type: 'print_completed', at: new Date((o.paidAt ?? o.placed).getTime() + 18 * 60_000), actor: 'agent' });
    }
    if (o.readyAt) events.push({ type: 'order_ready', at: o.readyAt, actor: 'system', data: { pickupCode: o.pickup } });
    if (o.collectedAt) events.push({ type: 'order_collected', at: o.collectedAt, actor: 'shop', data: { collectedBy: 'Meera Kulkarni' } });
    if (o.status === 'cancelled') events.push({ type: 'order_cancelled', at: dayAgo(1), actor: 'system', data: { reason: o.cancelReason } });
    if (o.status === 'refunded') events.push({ type: 'order_refunded', at: dayAgo(1), actor: 'shop', data: { reason: o.cancelReason } });
    for (const e of events) {
      await db.orderEvent.create({
        data: { orderId: order.id, type: e.type, actorType: e.actor, data: (e.data ?? {}) as object, createdAt: e.at },
      });
    }

    // Files + jobs for orders that reached paid or beyond
    const progressed = ['paid', 'printing', 'ready', 'collected'].includes(o.status);
    for (const f of o.files) {
      const file = await db.printFile.create({
        data: {
          orderId: order.id,
          originalFilename: f.filename,
          storageKey: `uploads/${order.id}/${f.filename}`,
          mimeType: f.filename.endsWith('.png') ? 'image/png' : 'application/pdf',
          sizeBytes: Math.round(f.sizeMb * 1024 * 1024),
          pageCount: f.pages,
          pageCountSource: 'parsed',
          copies: f.copies,
          colorMode: f.color,
          paperSize: f.paperSize ?? 'a4',
          duplex: f.duplex,
          pricePaise: f.pages * f.copies * (f.color === 'color' ? 1000 : 200),
          status: progressed ? 'ready' : 'pending',
          createdAt: o.placed,
        },
      });

      if (!progressed) continue;

      // Job status heuristics per order status
      let jobStatus = 'printed';
      let dispatchedAt: Date | null = null;
      let startedAt: Date | null = null;
      let completedAt: Date | null = null;
      let lastError: string | null = null;
      let printerId: string | null = f.color === 'color' ? canonG3.id : hpLaser.id;
      let agentId: string | null = frontPc.id;
      let attempts = 1;
      let isHeld = false;

      if (o.status === 'paid') {
        jobStatus = 'queued';
        printerId = null; agentId = null; dispatchedAt = null; attempts = 0;
        // One queued job is held for a tray swap (queue shows "Held")
        if (o.number === 'PX-1038') { isHeld = true; }
      } else if (o.status === 'printing') {
        jobStatus = 'printing';
        dispatchedAt = new Date((o.paidAt ?? o.placed).getTime() + 4 * 60_000);
        startedAt = new Date((dispatchedAt as Date).getTime() + 60_000);
      } else {
        dispatchedAt = new Date((o.paidAt ?? o.placed).getTime() + 4 * 60_000);
        startedAt = new Date(dispatchedAt.getTime() + 60_000);
        completedAt = new Date(startedAt.getTime() + 14 * 60_000);
      }

      // One failed job (from the ready order that had a retry) and one outcome-unknown
      if (o.number === 'PX-1033') {
        jobStatus = 'failed'; attempts = 2;
        lastError = 'AGENT_OFFLINE: Could not dispatch to Brother Mono — Back Office (device offline). Retry from queue.';
        printerId = brother.id; agentId = backPc.id;
        dispatchedAt = null; startedAt = null; completedAt = null;
      }
      if (o.number === 'PX-1031' && f.filename.includes('gst')) {
        jobStatus = 'outcome_unknown';
        lastError = null;
        dispatchedAt = hrAgo(7); startedAt = hrAgo(6.9); completedAt = hrAgo(6.8);
      }

      const job = await db.printJob.create({
        data: {
          shopId: shop.id,
          fileId: file.id,
          agentId,
          printerId,
          kind: f.color === 'color' ? 'full' : 'bw_set',
          sourcePages: Array.from({ length: Math.min(f.pages, 200) }, (_, i) => i + 1),
          sheetCount: f.duplex ? Math.ceil(f.pages / 2) : f.pages,
          copies: f.copies,
          colorMode: f.color === 'color' ? 'COLOR' : 'BW',
          paperSize: (f.paperSize ?? 'a4').toUpperCase(),
          duplex: f.duplex,
          pagesPerSheet: 1,
          orientation: 'PORTRAIT',
          setLabel: f.color === 'color' ? 'Color set' : 'B&W set',
          idempotencyKey: randomUUID(),
          status: jobStatus,
          attempts,
          lastError,
          queuedAt: o.paidAt ?? o.placed,
          dispatchedAt,
          startedAt,
          completedAt,
          isHeld,
          priority: o.urgent ? 10 : 0,
          position: `a${orderIdx}`,
          lastExecutorKind: agentId ? 'PC' : null,
        },
      });
      createdJobs.push({ jobId: job.id, printerId, agentId, status: jobStatus });
    }
    orderIdx += 1;
  }

  // ── Notifications ──────────────────────────────────────────────────
  const notifs: Array<{ kind: string; at: Date; read: boolean; title: string; body: string }> = [
    { kind: 'new_order', at: minAgo(6), read: false, title: 'New order PX-1041', body: 'Aarav Sharma placed a ₹80 order (40 pages, duplex B&W).' },
    { kind: 'printer_offline', at: minAgo(26), read: false, title: 'Printer warning — Canon Color', body: 'Magenta ink low. Estimated 120 pages remaining.' },
    { kind: 'job_failed', at: minAgo(44), read: false, title: 'Print job failed', body: 'PX-1033 chemistry-lab-manual.pdf could not be dispatched — Back Office PC offline.' },
    { kind: 'payment_received', at: minAgo(31), read: true, title: 'Payment received — PX-1039', body: '₹240 confirmed via UPI (urgent order).' },
    { kind: 'print_completed', at: hrAgo(3), read: true, title: 'Print completed — PX-1034', body: '15 color pages finished on Canon Color — Front Counter.' },
    { kind: 'device_disconnected', at: hrAgo(3.2), read: true, title: 'Device offline — Back Office PC', body: 'Lost connection at 10:42. Jobs routed to this device are held.' },
    { kind: 'new_order', at: hrAgo(4.1), read: true, title: 'New order PX-1033', body: 'Aarav Sharma placed a ₹120 order (80 pages, duplex B&W).' },
    { kind: 'device_reconnected', at: hrAgo(9), read: true, title: 'Device online — Front Desk PC', body: 'Reconnected after 40s. Printer inventory synced — no changes.' },
    { kind: 'config_changed', at: hrAgo(26), read: true, title: 'Pricing updated', body: 'A4 B&W slab pricing updated (new 200+ page slab added).' },
    { kind: 'security', at: dayAgo(1), read: true, title: 'Device token rotated', body: 'Front Desk PC token rotated by Arjun Yadav.' },
  ];
  for (const n of notifs) {
    await db.notification.create({
      data: {
        shopId: shop.id,
        kind: n.kind,
        payload: { title: n.title, body: n.body },
        readAt: n.read ? new Date(n.at.getTime() + 5 * 60_000) : null,
        createdAt: n.at,
      },
    });
  }

  // ── Device commands ────────────────────────────────────────────────
  const cmds: Array<{ agent: string; type: string; payload: object; status: string; at: Date; result?: object }> = [
    { agent: frontPc.id, type: 'set_default_printer', payload: { printerId: hpLaser.id, systemName: 'HP LaserJet Pro M404dn' }, status: 'succeeded', at: hrAgo(2.1), result: { ok: true, message: 'Default printer set on device' } },
    { agent: frontPc.id, type: 'rename_printer', payload: { printerId: canonG3.id, from: 'Canon PIXMA G3010', to: 'Canon Color — Front Counter' }, status: 'succeeded', at: hrAgo(2.4), result: { ok: true, message: 'Display name updated' } },
    { agent: frontPc.id, type: 'refresh_printers', payload: {}, status: 'succeeded', at: hrAgo(2.6), result: { ok: true, found: 3 } },
    { agent: backPc.id, type: 'cancel_job', payload: { jobId: 'job-px-1033' }, status: 'failed', at: hrAgo(1.9), result: { ok: false, error: 'DELIVERY_TIMEOUT: device did not acknowledge within 90s' } },
    { agent: frontPc.id, type: 'diagnostics', payload: { scope: 'full' }, status: 'succeeded', at: hrAgo(5), result: { ok: true, diskFreeGb: 128, ramUsedPct: 41, spooler: 'running' } },
    { agent: frontPc.id, type: 'set_default_printer', payload: { printerId: epsonL3.id, systemName: 'Epson EcoTank L3250' }, status: 'executing', at: minAgo(4) },
    { agent: backPc.id, type: 'refresh_printers', payload: {}, status: 'requested', at: minAgo(2) },
    { agent: backPc.id, type: 'pause', payload: { reason: 'maintenance' }, status: 'expired', at: dayAgo(1) },
  ];
  for (const c of cmds) {
    await db.deviceCommand.create({
      data: {
        shopId: shop.id,
        agentId: c.agent,
        commandType: c.type,
        payload: JSON.stringify(c.payload),
        status: c.status,
        initiatedBy: owner.id,
        result: c.result ? JSON.stringify(c.result) : null,
        idempotencyKey: randomUUID(),
        expiresAt: new Date(c.at.getTime() + 10 * 60_000),
        deliveredAt: c.status === 'requested' ? null : new Date(c.at.getTime() + 2_000),
        executedAt: ['succeeded', 'failed'].includes(c.status) ? new Date(c.at.getTime() + 5_000) : null,
        createdAt: c.at,
      },
    });
  }

  // ── Audit log ──────────────────────────────────────────────────────
  const audits: Array<{ action: string; entity: string; id: string; at: Date; user: string; meta: object }> = [
    { action: 'shop.update', entity: 'shop', id: shop.id, at: hrAgo(26), user: owner.id, meta: { field: 'pricing', change: 'A4 BW slabs updated' } },
    { action: 'device.command', entity: 'device_command', id: 'set-default-epson', at: minAgo(4), user: owner.id, meta: { type: 'set_default_printer', agent: 'Front Desk PC' } },
    { action: 'device.command', entity: 'device_command', id: 'cancel-job', at: hrAgo(1.9), user: owner.id, meta: { type: 'cancel_job', agent: 'Back Office PC', outcome: 'failed' } },
    { action: 'printer.rename', entity: 'printer', id: canonG3.id, at: hrAgo(2.4), user: owner.id, meta: { from: 'Canon PIXMA G3010', to: 'Canon Color — Front Counter' } },
    { action: 'printer.disable', entity: 'printer', id: 'xerox-wc3025', at: dayAgo(1.2), user: owner.id, meta: { reason: 'drum replacement' } },
    { action: 'auth.login', entity: 'user', id: owner.id, at: minAgo(14), user: owner.id, meta: { method: 'password', ip: '103.21.58.4' } },
    { action: 'order.refund', entity: 'order', id: 'PX-1026', at: dayAgo(1), user: owner.id, meta: { amountPaise: 6000, reason: 'duplicate order' } },
    { action: 'device.token.rotate', entity: 'device', id: frontPc.id, at: dayAgo(1), user: owner.id, meta: { agent: 'Front Desk PC' } },
    { action: 'staff.create', entity: 'user', id: operator.id, at: dayAgo(3), user: owner.id, meta: { role: 'operator', name: 'Meera Kulkarni' } },
    { action: 'queue.hold', entity: 'print_job', id: 'job-px-1038', at: minAgo(38), user: operator.id, meta: { reason: 'waiting for tray swap' } },
  ];
  for (const a of audits) {
    await db.auditLog.create({
      data: { shopId: shop.id, userId: a.user, action: a.action, entityType: a.entity, entityId: a.id, metadata: JSON.stringify(a.meta), ip: '103.21.58.4', createdAt: a.at },
    });
  }

  const counts = {
    orders: await db.order.count({ where: { shopId: shop.id } }),
    printers: await db.printer.count({ where: { shopId: shop.id } }),
    devices: await db.printAgent.count({ where: { shopId: shop.id } }),
    jobs: await db.printJob.count({ where: { shopId: shop.id } }),
    notifications: await db.notification.count({ where: { shopId: shop.id } }),
    commands: await db.deviceCommand.count({ where: { shopId: shop.id } }),
  };
  console.log('Seed complete:', JSON.stringify(counts, null, 2));
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => db.$disconnect());
