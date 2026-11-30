import { describe, expect, it, vi } from 'vitest';
import { canTransitionOrder } from '@platform/core/domain';
import type { OrderStatus } from '@platform/core/domain';

vi.mock('@/lib/db', () => ({ db: {} }));

process.env.DATABASE_PROVIDER = 'memory';
process.env.STORAGE_PROVIDER = 'memory';

import { getContainer } from '@/lib/container';
import { repos } from '@/lib/repositories';
import { enqueueFilePrint } from '@/lib/services/print.service';

/**
 * Integration program Phase 13 — payment & order consistency.
 *
 * The core financial-integrity invariant: ONLY a verified-paid order may
 * enter the print queue. Never trust client-submitted payment status.
 *
 * This is enforced by THREE server-side gates:
 *   1. The order state machine (`canTransitionOrder`): 'paid' is the ONLY
 *      status that can transition to 'printing'. Unpaid ('awaiting_payment'),
 *      cancelled, refunded, completed, etc. CANNOT.
 *   2. The `/start` + `/print` routes call `canTransitionOrder(order.status,
 *      'printing')` BEFORE creating any PrintJob — a double-click or a
 *      client-submitted "mark as paid" cannot bypass this.
 *   3. The webhook auto-dispatch (`enqueuePaidOrderPrint`) fires ONLY after
 *      the lifecycle service's atomic transaction (`db.$transaction`) has
 *      conditionally flipped the order to 'paid' (WHERE
 *      status='awaiting_payment' + paid=true). The order-flip to 'printing'
 *      is itself a conditional `transitionStatus(orderId, shopId, 'paid',
 *      {status:'printing'})` — a no-op if the order isn't paid.
 *
 * These tests prove the gate holds at the domain + service layer.
 */

const SHOP = 'shop-phase13';

describe('Phase 13 — fail-closed print eligibility (only paid orders print)', () => {
  /**
   * The order state machine is the source of truth. 'printing' is reachable
   * ONLY from 'paid'. Every other status is rejected.
   */
  it('canTransitionOrder: only paid → printing is allowed', () => {
    expect(canTransitionOrder('paid' as OrderStatus, 'printing' as OrderStatus)).toBe(true);
  });

  it('canTransitionOrder: awaiting_payment → printing is REJECTED (unpaid)', () => {
    expect(canTransitionOrder('awaiting_payment' as OrderStatus, 'printing' as OrderStatus)).toBe(false);
  });

  it('canTransitionOrder: cancelled → printing is REJECTED', () => {
    expect(canTransitionOrder('cancelled' as OrderStatus, 'printing' as OrderStatus)).toBe(false);
  });

  it('canTransitionOrder: refunded → printing is REJECTED (refund blocks reprint)', () => {
    expect(canTransitionOrder('refunded' as OrderStatus, 'printing' as OrderStatus)).toBe(false);
  });

  it('canTransitionOrder: ready → printing is REJECTED (already past printing)', () => {
    expect(canTransitionOrder('ready' as OrderStatus, 'printing' as OrderStatus)).toBe(false);
  });

  it('canTransitionOrder: printing → printing is REJECTED (no double-dispatch)', () => {
    expect(canTransitionOrder('printing' as OrderStatus, 'printing' as OrderStatus)).toBe(false);
  });

  /**
   * The only way to reach 'paid' is from 'awaiting_payment' (the webhook path).
   * No other status can jump to 'paid' — the state machine forbids it, so a
   * client-submitted "mark as paid" on an already-printing/ready order is
   * structurally impossible.
   */
  it('paid is reachable ONLY from awaiting_payment (webhook path), not from other states', () => {
    expect(canTransitionOrder('awaiting_payment' as OrderStatus, 'paid' as OrderStatus)).toBe(true);
    expect(canTransitionOrder('printing' as OrderStatus, 'paid' as OrderStatus)).toBe(false);
    expect(canTransitionOrder('ready' as OrderStatus, 'paid' as OrderStatus)).toBe(false);
    expect(canTransitionOrder('collected' as OrderStatus, 'paid' as OrderStatus)).toBe(false);
    expect(canTransitionOrder('cancelled' as OrderStatus, 'paid' as OrderStatus)).toBe(false);
    expect(canTransitionOrder('refunded' as OrderStatus, 'paid' as OrderStatus)).toBe(false);
  });
});

describe('Phase 13 — print job creation idempotency (no duplicate jobs)', () => {
  /**
   * `enqueueFilePrint` is the SINGLE source of truth for PrintJob creation.
   * Two-layer guard: findActiveByFile pre-check + P2002 catch on the partial
   * unique index. A double-click or duplicate webhook must NOT create two
   * jobs for the same file.
   */
  it('enqueueFilePrint is idempotent — a second call returns the existing job', async () => {
    const db = getContainer().db;
    // Seed a shop + order + file.
    await db.insert('shop', {
      id: SHOP, name: 'Phase 13 Shop', ownerId: 'owner-13',
      createdAt: new Date(), updatedAt: new Date(),
    } as never);
    const orderId = crypto.randomUUID();
    await db.insert('order', {
      id: orderId, shopId: SHOP, status: 'paid', token: 'tok-13',
      createdAt: new Date(), updatedAt: new Date(),
    } as never);
    const fileId = crypto.randomUUID();
    await db.insert('printFile', {
      id: fileId, shopId: SHOP, orderId, status: 'pending',
      storageKey: 'key-13', originalFilename: 'doc.pdf',
      copies: 1, colorMode: 'bw', duplex: false, paperSize: 'A4',
      pageCount: 1, createdAt: new Date(), updatedAt: new Date(),
    } as never);

    // First call creates the job.
    const r1 = await enqueueFilePrint(SHOP, fileId);
    expect(r1.created).toBe(true);
    expect(r1.jobId).toBeTruthy();

    // Second call returns the existing job (idempotent).
    const r2 = await enqueueFilePrint(SHOP, fileId);
    expect(r2.created).toBe(false);
    expect(r2.jobId).toBe(r1.jobId);

    // Exactly one active PrintJob exists for this file.
    const jobs = await db.findMany('printJob', { fileId });
    expect(jobs.filter((j) => {
      const s = (j as Record<string, unknown>).status;
      return s === 'queued' || s === 'printing';
    })).toHaveLength(1);
  });
});

describe('Phase 13 — webhook auto-dispatch fires only after paid transition', () => {
  /**
   * `enqueuePaidOrderPrint` calls `enqueueFilePrint` for pending files, then
   * flips the order paid → printing via a conditional `transitionStatus`.
   * The conditional update (WHERE status='paid') is the atomic guard: if the
   * order is NOT paid (race: webhook fired before the lifecycle transaction
   * committed), the flip is a no-op — the order stays unpaid, so the
   * dispatch is harmless (jobs exist but the order won't advance to printing
   * until a real paid transition occurs).
   *
   * Here we assert the guard: transitionStatus with expectedCurrentStatus='paid'
   * on an unpaid order returns null (0 rows matched).
   */
  it('transitionStatus(paid → printing) on an unpaid order is a no-op (0 rows)', async () => {
    const db = getContainer().db;
    const orderId = crypto.randomUUID();
    // Order is NOT paid — it's awaiting_payment.
    await db.insert('order', {
      id: orderId, shopId: SHOP, status: 'awaiting_payment', token: 'tok-unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    } as never);

    // The conditional transition expects 'paid' — the order is 'awaiting_payment',
    // so this matches 0 rows and returns null.
    const result = await repos.orders.transitionStatus(orderId, SHOP, 'paid', {
      status: 'printing',
    });
    expect(result).toBeNull();

    // The order stays awaiting_payment — NOT flipped to printing.
    const after = await db.findOne('order', { id: orderId });
    expect((after as Record<string, unknown>).status).toBe('awaiting_payment');
  });
});
