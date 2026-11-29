import { annuityPayment } from './annuity.js';
import type { Application, Offer, Program } from './model.js';
import { checkEligibility, validateApplication } from './rules.js';

/**
 * Validates the application and builds an offer for every program.
 *
 * Invalid input throws ValidationError. An unavailable program is not an
 * error: it is an offer with reasons and without a payment.
 */
export function calculate(app: Application, programs: readonly Program[]): Offer[] {
  validateApplication(app);

  const loanAmount = app.price.minus(app.downPayment);
  return programs.map((program) => {
    const reasons = checkEligibility(program, app);
    const payment = reasons.length === 0 ? annuityPayment(loanAmount, program.annualRate, app.termYears * 12) : undefined;
    return { program, loanAmount, payment, reasons };
  });
}
