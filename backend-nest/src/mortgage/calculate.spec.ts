import { describe, expect, it } from 'vitest';

import { invalidFields, validApplication } from '../../test/fixtures.js';
import { calculate, Dec, defaultPrograms, withTerms } from './index.js';

describe('calculate', () => {
  it('builds an offer per program', () => {
    // 10M price, 2M (20%) down, new building, family program, 20 years.
    const offers = calculate(validApplication(), defaultPrograms());
    expect(
      offers.map((o) => ({
        id: o.program.id,
        loan: o.loanAmount.toFixed(2),
        monthly: o.payment?.monthly.toFixed(2),
        reasons: o.reasons.map((r) => r.code),
      })),
    ).toEqual([
      { id: 'bank-a', loan: '8000000.00', monthly: '57314.48', reasons: [] },
      { id: 'bank-b', loan: '8000000.00', monthly: undefined, reasons: ['down_payment_too_low'] }, // needs 30%
      { id: 'bank-c', loan: '8000000.00', monthly: '99481.66', reasons: [] },
    ]);
  });

  it('rejects an invalid application', () => {
    const app = { ...validApplication(), downPayment: new Dec('10000000') };
    expect(invalidFields(() => calculate(app, defaultPrograms()))).toEqual(['downPayment']);
  });
});

describe('withTerms', () => {
  it('applies valid terms without touching the original', () => {
    const original = defaultPrograms()[0];
    const updated = withTerms(original, { annualRate: new Dec('5.5') });
    expect([updated.annualRate.toString(), updated.minDownPaymentPercent.toString()]).toEqual(['5.5', '20']);
    expect(original.annualRate.toString()).toBe('6');
  });

  it('rejects invalid terms', () => {
    const update = { annualRate: new Dec(0), minDownPaymentPercent: new Dec(100) };
    expect(invalidFields(() => withTerms(defaultPrograms()[0], update))).toEqual(['annualRate', 'minDownPaymentPercent']);
  });
});
