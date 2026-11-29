import { describe, expect, it } from 'vitest';

import { annuityPayment, Dec, MAX_TERM_YEARS } from './index.js';

// Expected values come from an independent implementation (Python decimal,
// 60 significant digits, ROUND_HALF_UP), not from this code.
describe('annuityPayment', () => {
  it.each([
    ['textbook 100k at 6% for 30y', '100000', '6', 360, '599.55', '215838.00', '115838.00'],
    ['8M at 6% for 20y', '8000000', '6', 240, '57314.48', '13755475.20', '5755475.20'],
    ['8M at 14% for 20y, non-terminating rate', '8000000', '14', 240, '99481.66', '23875598.40', '15875598.40'],
    ['7M at 12% for 30y', '7000000', '12', 360, '72002.88', '25921036.80', '18921036.80'],
    ['rounds up from .xx5066', '4250000', '14', 60, '98890.07', '5933404.20', '1683404.20'],
    ['tiny rate', '1000000', '0.01', 12, '83337.85', '1000054.20', '54.20'],
    ['zero rate', '1200000', '0', 120, '10000.00', '1200000.00', '0.00'],
    // 99.90 / 60 = 1.665 exactly: half away from zero gives 1.67 (banker's rounding would give 1.66).
    ['exact tie rounds away from zero', '99.90', '0', 60, '1.67', '100.20', '0.30'],
  ])('%s', (_, principal, rate, months, monthly, total, overpayment) => {
    const p = annuityPayment(new Dec(principal), new Dec(rate), months);
    expect([p.monthly, p.total, p.overpayment].map((d) => d.toFixed(2))).toEqual([monthly, total, overpayment]);
  });

  it('rejects invalid months', () => {
    for (const months of [0, -1, 1.5, MAX_TERM_YEARS * 12 + 1]) {
      expect(() => annuityPayment(new Dec(100000), new Dec(6), months)).toThrow(RangeError);
    }
  });
});
