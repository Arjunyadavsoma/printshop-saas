import { describe, expect, it } from 'vitest';
import { estimateWaitMinutes } from '@/lib/queue/wait-estimate';

/**
 * Unit tests for the pure wait estimator (research item #8) — no container,
 * no mocks, just arithmetic. The contract that matters most:
 *   - null (render nothing) whenever no honest estimate exists
 *   - exact whole minutes, always rounded UP
 */
describe('estimateWaitMinutes', () => {
  it('multiplies pages by the matching per-page rate', () => {
    expect(estimateWaitMinutes({ pages: 10, colorMode: 'bw', minutesPerPageBw: 1, minutesPerPageColor: 2 })).toBe(10);
    expect(estimateWaitMinutes({ pages: 10, colorMode: 'color', minutesPerPageBw: 1, minutesPerPageColor: 2 })).toBe(20);
    // 'colour' — the UI spelling — is accepted and equals 'color'.
    expect(estimateWaitMinutes({ pages: 5, colorMode: 'colour', minutesPerPageBw: 1, minutesPerPageColor: 3 })).toBe(15);
  });

  it('uses the average rate for mixed jobs and ceils to whole minutes', () => {
    // (1 + 2) / 2 = 1.5 min/page → 5 × 1.5 = 7.5 → 8.
    expect(estimateWaitMinutes({ pages: 5, colorMode: 'mixed', minutesPerPageBw: 1, minutesPerPageColor: 2 })).toBe(8);
  });

  it('prefers physical sheets when provided (duplex: 2 pages = 1 sheet)', () => {
    expect(
      estimateWaitMinutes({ pages: 10, colorMode: 'bw', minutesPerPageBw: 1, minutesPerPageColor: 2, sheets: 5 }),
    ).toBe(5);
  });

  it('never rounds below one minute for a printable job', () => {
    expect(estimateWaitMinutes({ pages: 1, colorMode: 'bw', minutesPerPageBw: 1, minutesPerPageColor: 2 })).toBe(1);
  });

  it('returns null when both rates are 0 (shopkeeper opt-out)', () => {
    expect(estimateWaitMinutes({ pages: 10, colorMode: 'bw', minutesPerPageBw: 0, minutesPerPageColor: 0 })).toBeNull();
    // Missing fields behave like 0 — no estimate, never NaN.
    expect(estimateWaitMinutes({ pages: 10, colorMode: 'bw', minutesPerPageBw: NaN, minutesPerPageColor: NaN })).toBeNull();
  });

  it('returns null when the applicable rate is 0 or there is nothing to print', () => {
    // Colour job at a shop that only configured a B&W rate.
    expect(estimateWaitMinutes({ pages: 10, colorMode: 'color', minutesPerPageBw: 1, minutesPerPageColor: 0 })).toBeNull();
    expect(estimateWaitMinutes({ pages: 0, colorMode: 'bw', minutesPerPageBw: 1, minutesPerPageColor: 2 })).toBeNull();
    // Negative rates are config garbage — clamped, not propagated.
    expect(estimateWaitMinutes({ pages: 10, colorMode: 'bw', minutesPerPageBw: -5, minutesPerPageColor: 2 })).toBeNull();
  });
});
