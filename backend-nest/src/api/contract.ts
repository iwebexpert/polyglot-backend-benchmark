import type { Decimal } from 'decimal.js';
import { z } from 'zod';

import * as domain from '../mortgage/index.js';

// The API contract: Zod schemas validate requests, document the API in
// OpenAPI and give the handlers their TypeScript types.

// ---------------------------------------------------------------------------
// Wire types.
//
// Decimals travel as JSON strings: JavaScript parses JSON numbers into binary
// floats, which cannot hold amounts like 0.1 exactly. `.meta({ id })` turns a
// schema into a named OpenAPI component (Money, Percent, ...).
// ---------------------------------------------------------------------------

export const MoneyInput = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/)
  .meta({
    id: 'MoneyInput',
    description: 'Non-negative amount in US dollars: a decimal string with up to 12 integer and 2 fractional digits.',
    examples: ['500000.00'],
  });

export const Money = z
  .string()
  .regex(/^-?\d+\.\d{2}$/)
  .meta({
    id: 'Money',
    description: 'Amount in US dollars: a decimal string with exactly 2 fractional digits.',
    examples: ['2398.20'],
  });

export const Percent = z
  .string()
  .regex(/^\d{1,2}(\.\d{1,2})?$/)
  .meta({
    id: 'Percent',
    description: 'Percentage from 0 to 99.99: a decimal string with up to 2 fractional digits.',
    examples: ['6.00'],
  });

export const PropertyType = z.enum(domain.PROPERTY_TYPES).meta({
  id: 'PropertyType',
  description: '`new_building` — primary market, `secondary` — resale.',
});

export const ReasonCode = z.enum(domain.REASON_CODES).meta({
  id: 'ReasonCode',
  description: 'Machine-readable reason why a program is unavailable.',
});

// ---------------------------------------------------------------------------
// Programs.
// ---------------------------------------------------------------------------

export const Program = z
  .object({
    id: z.string().meta({ examples: ['bank-a'] }),
    name: z.string().meta({ examples: ['Bank A'] }),
    annualRate: Percent.describe('Annual interest rate, %.'),
    minDownPaymentPercent: Percent.meta({ description: 'Minimum down payment, % of the property price.', examples: ['20.00'] }),
    propertyTypes: z.array(PropertyType).meta({ description: 'Allowed property types; empty means any.', examples: [['new_building']] }),
    familyProgramOnly: z.boolean().describe('Only for borrowers who meet the family program conditions.'),
  })
  .meta({ id: 'Program' });
export type Program = z.infer<typeof Program>;

export const ProgramList = z.object({ programs: z.array(Program) }).meta({ id: 'ProgramList' });
export type ProgramList = z.infer<typeof ProgramList>;

export const ProgramId = z.string().max(64).meta({ description: 'Program ID.', examples: ['bank-a'] });

export const UpdateProgramRequest = z
  .strictObject({
    annualRate: Percent.meta({ description: 'New annual interest rate, %. Must be greater than 0.', examples: ['5.50'] }).optional(),
    minDownPaymentPercent: Percent.meta({ description: 'New minimum down payment, % of the property price.', examples: ['15.00'] }).optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, 'expected at least one property')
  .meta({ id: 'UpdateProgramRequest', minProperties: 1 }); // refine() is code; meta documents the same rule
export type UpdateProgramRequest = z.infer<typeof UpdateProgramRequest>;

// ---------------------------------------------------------------------------
// Calculation.
// ---------------------------------------------------------------------------

export const CalculateRequest = z
  .strictObject({
    price: MoneyInput.meta({ description: 'Property price. Must be greater than 0.', examples: ['500000'] }),
    downPayment: MoneyInput.meta({ description: 'Down payment. Must be less than the price.', examples: ['100000'] }),
    termYears: z
      .int32()
      .min(domain.MIN_TERM_YEARS)
      .max(domain.MAX_TERM_YEARS)
      .meta({ description: 'Loan term in years.', examples: [30] }),
    propertyType: PropertyType.meta({ examples: ['new_building'] }),
    familyProgram: z.boolean().meta({ description: 'The borrower meets the family mortgage program conditions.', examples: [true] }),
  })
  .meta({ id: 'CalculateRequest' });
export type CalculateRequest = z.infer<typeof CalculateRequest>;

export const Payment = z
  .object({
    monthly: Money.describe('Monthly annuity payment.'),
    total: Money.meta({ description: 'Sum of all payments.', examples: ['863352.00'] }),
    overpayment: Money.meta({ description: 'Total minus loan amount.', examples: ['463352.00'] }),
  })
  .meta({ id: 'Payment' });

export const Reason = z
  .object({
    code: ReasonCode.meta({ examples: ['down_payment_too_low'] }),
    message: z.string().meta({ examples: ['down payment must be at least 30% of the price (3000000.00)'] }),
  })
  .meta({ id: 'Reason' });

export const Offer = z
  .object({
    programId: z.string().meta({ examples: ['bank-a'] }),
    programName: z.string().meta({ examples: ['Bank A'] }),
    available: z.boolean(),
    annualRate: Percent.describe('Annual interest rate, %.'),
    loanAmount: Money.meta({ description: 'Price minus down payment.', examples: ['400000.00'] }),
    payment: Payment.optional().describe('Present only when the program is available.'),
    reasons: z.array(Reason).describe('Why the program is unavailable; empty when available.'),
  })
  .meta({ id: 'Offer' });
export type Offer = z.infer<typeof Offer>;

export const CalculateResponse = z
  .object({ offers: z.array(Offer).describe('One offer per program, in program order.') })
  .meta({ id: 'CalculateResponse' });
export type CalculateResponse = z.infer<typeof CalculateResponse>;

// ---------------------------------------------------------------------------
// Errors: RFC 9457 problem details, the same shape as the Go (Huma) API.
// ---------------------------------------------------------------------------

export const ErrorDetail = z
  .object({
    location: z.string().optional().describe("Where the error occurred, e.g. 'body.price' or 'path.id'"),
    message: z.string().optional().describe('Error message text'),
    value: z.unknown().optional().describe('The value at the given location'),
  })
  .meta({ id: 'ErrorDetail' });

export const ErrorModel = z
  .object({
    status: z.int32().optional().describe('HTTP status code'),
    title: z.string().optional().describe('A short, human-readable summary of the problem type.'),
    detail: z.string().optional().describe('A human-readable explanation specific to this occurrence of the problem.'),
    errors: z.array(ErrorDetail).optional().describe('Optional list of individual error details'),
  })
  .meta({ id: 'ErrorModel' });
export type ErrorModel = z.infer<typeof ErrorModel>;

// ---------------------------------------------------------------------------
// Mapping between the contract and the domain.
// ---------------------------------------------------------------------------

export function toApplication(r: CalculateRequest): domain.Application {
  return {
    price: new domain.Dec(r.price),
    downPayment: new domain.Dec(r.downPayment),
    termYears: r.termYears,
    propertyType: r.propertyType,
    familyProgram: r.familyProgram,
  };
}

export function toTermsUpdate(r: UpdateProgramRequest): domain.TermsUpdate {
  return {
    ...(r.annualRate !== undefined && { annualRate: new domain.Dec(r.annualRate) }),
    ...(r.minDownPaymentPercent !== undefined && { minDownPaymentPercent: new domain.Dec(r.minDownPaymentPercent) }),
  };
}

const money = (d: Decimal) => d.toFixed(domain.MONEY_SCALE);

export function toProgram(p: domain.Program): Program {
  return {
    id: p.id,
    name: p.name,
    annualRate: p.annualRate.toFixed(2),
    minDownPaymentPercent: p.minDownPaymentPercent.toFixed(2),
    propertyTypes: [...p.propertyTypes],
    familyProgramOnly: p.familyProgramOnly,
  };
}

export function toOffer(o: domain.Offer): Offer {
  return {
    programId: o.program.id,
    programName: o.program.name,
    available: o.reasons.length === 0,
    annualRate: o.program.annualRate.toFixed(2),
    loanAmount: money(o.loanAmount),
    ...(o.payment && {
      payment: { monthly: money(o.payment.monthly), total: money(o.payment.total), overpayment: money(o.payment.overpayment) },
    }),
    reasons: o.reasons.map((r) => ({ code: r.code, message: r.message })),
  };
}
