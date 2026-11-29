import type { Decimal } from 'decimal.js';

import { Dec, INTERMEDIATE_SCALE, MAX_TERM_YEARS, MONEY_SCALE, type Payment } from './model.js';

const MAX_MONTHS = MAX_TERM_YEARS * 12;

/**
 * Fixed monthly payment of an annuity loan:
 *
 *     A = P × r × (1+r)^n / ((1+r)^n − 1),  where r = annual rate / 12 / 100,
 *
 * and A = P / n for a zero rate. `total` is A × n: the last-payment adjustment
 * of a real repayment schedule is out of scope.
 */
export function annuityPayment(principal: Decimal, annualRatePercent: Decimal, months: number): Payment {
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) {
    throw new RangeError(`months must be within 1..${MAX_MONTHS}, got ${months}`);
  }

  const n = new Dec(months);
  const r = new Dec(annualRatePercent).div(1200).toDecimalPlaces(INTERMEDIATE_SCALE);

  let monthly: Decimal;
  if (r.isZero()) {
    monthly = new Dec(principal).div(n).toDecimalPlaces(MONEY_SCALE);
  } else {
    const growth = r.plus(1).pow(months).toDecimalPlaces(INTERMEDIATE_SCALE);
    monthly = new Dec(principal).mul(r).mul(growth).div(growth.minus(1)).toDecimalPlaces(MONEY_SCALE);
  }

  const total = monthly.mul(n);
  return { monthly, total, overpayment: total.minus(principal) };
}
