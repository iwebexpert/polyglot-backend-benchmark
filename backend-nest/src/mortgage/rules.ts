import {
  type Application,
  Dec,
  MAX_TERM_YEARS,
  MIN_TERM_YEARS,
  MONEY_SCALE,
  PROPERTY_TYPES,
  type Program,
  type Reason,
  type TermsUpdate,
} from './model.js';

// ---------------------------------------------------------------------------
// Input validation: the input itself is wrong, the request must be rejected.
// ---------------------------------------------------------------------------

/** One invalid input field. `field` is the name API clients see; empty means the whole input. */
export interface FieldError {
  field: string;
  message: string;
  value?: unknown;
}

/** Lists every rule an input violates. */
export class ValidationError extends Error {
  constructor(readonly errors: FieldError[]) {
    super(`validation failed: ${errors.map((e) => `${e.field}: ${e.message}`).join('; ')}`);
  }
}

/** One validation rule. Returns undefined when the value passes. */
export type Check<T> = (value: T) => FieldError | undefined;

/** Runs all checks and reports every violation at once. */
function validate<T>(value: T, checks: readonly Check<T>[]): void {
  const errors = checks.map((check) => check(value)).filter((e) => e !== undefined);
  if (errors.length > 0) throw new ValidationError(errors);
}

const pricePositive: Check<Application> = (a) =>
  a.price.greaterThan(0)
    ? undefined
    : { field: 'price', message: 'must be greater than 0', value: a.price.toString() };

const downPaymentNotNegative: Check<Application> = (a) =>
  a.downPayment.lessThan(0)
    ? { field: 'downPayment', message: 'must not be negative', value: a.downPayment.toString() }
    : undefined;

const downPaymentBelowPrice: Check<Application> = (a) =>
  a.downPayment.lessThan(a.price)
    ? undefined
    : { field: 'downPayment', message: 'must be less than the property price', value: a.downPayment.toString() };

const termWithinLimits: Check<Application> = (a) =>
  Number.isInteger(a.termYears) && a.termYears >= MIN_TERM_YEARS && a.termYears <= MAX_TERM_YEARS
    ? undefined
    : { field: 'termYears', message: `must be within ${MIN_TERM_YEARS}..${MAX_TERM_YEARS} years`, value: a.termYears };

const knownPropertyType: Check<Application> = (a) =>
  PROPERTY_TYPES.includes(a.propertyType)
    ? undefined
    : { field: 'propertyType', message: 'unknown property type', value: a.propertyType };

const applicationChecks: readonly Check<Application>[] = [
  pricePositive,
  downPaymentNotNegative,
  downPaymentBelowPrice,
  termWithinLimits,
  knownPropertyType,
];

/** Throws ValidationError. Does not trust any outer layer to have validated the input already. */
export function validateApplication(app: Application): void {
  validate(app, applicationChecks);
}

const annualRateInRange: Check<Program> = (p) =>
  p.annualRate.greaterThan(0) && p.annualRate.lessThan(100)
    ? undefined
    : { field: 'annualRate', message: 'must be greater than 0 and less than 100', value: p.annualRate.toString() };

const minDownPaymentInRange: Check<Program> = (p) =>
  p.minDownPaymentPercent.greaterThanOrEqualTo(0) && p.minDownPaymentPercent.lessThan(100)
    ? undefined
    : {
        field: 'minDownPaymentPercent',
        message: 'must be at least 0 and less than 100',
        value: p.minDownPaymentPercent.toString(),
      };

const programChecks: readonly Check<Program>[] = [annualRateInRange, minDownPaymentInRange];

/** Returns a copy of the program with the update applied; throws ValidationError for invalid terms. */
export function withTerms(program: Program, update: TermsUpdate): Program {
  const updated = { ...program, ...update };
  validate(updated, programChecks);
  return updated;
}

// ---------------------------------------------------------------------------
// Eligibility: the input is valid, but a particular program cannot be offered.
// ---------------------------------------------------------------------------

/** One eligibility condition. Returns undefined when the condition holds. */
export type Rule = (program: Program, app: Application) => Reason | undefined;

const minDownPayment: Rule = (p, a) => {
  // downPayment / price >= min / 100, rewritten without division to stay exact.
  if (a.downPayment.mul(100).greaterThanOrEqualTo(a.price.mul(p.minDownPaymentPercent))) return undefined;
  const required = new Dec(a.price).mul(p.minDownPaymentPercent).div(100).toDecimalPlaces(MONEY_SCALE, Dec.ROUND_CEIL);
  return {
    code: 'down_payment_too_low',
    message: `down payment must be at least ${p.minDownPaymentPercent.toString()}% of the price (${required.toFixed(MONEY_SCALE)})`,
  };
};

const allowedPropertyType: Rule = (p, a) =>
  p.propertyTypes.length === 0 || p.propertyTypes.includes(a.propertyType)
    ? undefined
    : { code: 'property_type_not_allowed', message: `property type must be one of: ${p.propertyTypes.join(', ')}` };

const familyProgramOnly: Rule = (p, a) =>
  !p.familyProgramOnly || a.familyProgram
    ? undefined
    : { code: 'family_program_required', message: 'available only to family program participants' };

const eligibilityRules: readonly Rule[] = [minDownPayment, allowedPropertyType, familyProgramOnly];

/** Every reason the program is unavailable for a valid application; empty means available. */
export function checkEligibility(program: Program, app: Application): Reason[] {
  return eligibilityRules.map((rule) => rule(program, app)).filter((r) => r !== undefined);
}

// Exported for unit tests of individual rules.
export const rules = { minDownPayment, allowedPropertyType, familyProgramOnly };
