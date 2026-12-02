import { describe, expect, it } from 'vitest';
import { ALLOWED_ORDER_TRANSITIONS, canTransitionOrder } from './order';

/**
 * Phase 16 / P2 regression: `canTransitionOrder` crashed with
 * `allowed.includes is not a function` (HTTP 500 in verify-payment/start)
 * whenever `from` was a live order status that ALLOWED_ORDER_TRANSITIONS
 * does not list (payment_submitted, queued, ...). Unknown origins must
 * return false so callers answer with a controlled ValidationError.
 */
describe('canTransitionOrder (order state machine)', () => {
  it('allows exactly the documented legal transitions', () => {
    const legal: Array<[string, string]> = [
      ['awaiting_payment', 'paid'],
      ['awaiting_payment', 'cancelled'],
      ['paid', 'printing'],
      ['paid', 'cancelled'],
      ['paid', 'refunded'],
      ['printing', 'ready'],
      ['printing', 'cancelled'],
      ['ready', 'collected'],
      ['ready', 'cancelled'],
    ];
    for (const [from, to] of legal) {
      expect(canTransitionOrder(from as never, to as never), `${from} → ${to}`).toBe(true);
    }
  });

  it('rejects illegal transitions from every listed state', () => {
    const states = Object.keys(ALLOWED_ORDER_TRANSITIONS) as string[];
    const illegal: Array<[string, string]> = [
      ['awaiting_payment', 'printing'],
      ['awaiting_payment', 'ready'],
      ['awaiting_payment', 'collected'],
      ['awaiting_payment', 'refunded'],
      ['paid', 'ready'],
      ['paid', 'collected'],
      ['paid', 'awaiting_payment'],
      ['printing', 'paid'],
      ['printing', 'awaiting_payment'],
      ['printing', 'collected'],
      ['ready', 'printing'],
      ['ready', 'paid'],
      ['collected', 'ready'],
      ['cancelled', 'paid'],
      ['cancelled', 'awaiting_payment'],
      ['refunded', 'paid'],
    ];
    for (const [from, to] of illegal) {
      expect(canTransitionOrder(from as never, to as never), `${from} → ${to} must be illegal`).toBe(false);
    }
    // terminal states transition nowhere
    for (const terminal of ['collected', 'cancelled', 'refunded']) {
      for (const to of states) {
        expect(canTransitionOrder(terminal as never, to as never), `${terminal} → ${to}`).toBe(false);
      }
    }
  });

  it('returns false (never crashes) for live statuses missing from the map', () => {
    // These statuses exist in live order rows (see the routes and the
    // PrintMobile live E2E tier) but are not keys of the map yet.
    const unlisted = ['payment_submitted', 'queued', 'processing', 'completed'];
    for (const from of unlisted) {
      expect(() => canTransitionOrder(from as never, 'paid' as never), from).not.toThrow();
      expect(canTransitionOrder(from as never, 'paid' as never), `${from} → paid`).toBe(false);
    }
  });

  it('returns false for arbitrary runtime strings (no 500s from malformed state)', () => {
    for (const from of ['', 'unknown', 'PAID', 'null', '[]']) {
      expect(() => canTransitionOrder(from as never, 'paid' as never), JSON.stringify(from)).not.toThrow();
      expect(canTransitionOrder(from as never, 'paid' as never)).toBe(false);
    }
  });
});
