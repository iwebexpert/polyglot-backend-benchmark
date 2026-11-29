import { Decimal } from 'decimal.js';

/**
 * Decimal for money. Rounding policy, kept in one place:
 * - money is rounded once, at the end, to MONEY_SCALE digits, half away from zero;
 * - non-terminating intermediate values keep INTERMEDIATE_SCALE fractional digits;
 * - every operation runs with 60 significant digits, far above what those scales need;
 * - toString() never switches to exponential notation.
 * A dedicated clone keeps this configuration away from the global `Decimal`.
 */
export const Dec = Decimal.clone({
  precision: 60,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -9e15,
  toExpPos: 9e15,
});
export const MONEY_SCALE = 2;
export const INTERMEDIATE_SCALE = 20;

export const PROPERTY_TYPES = ['new_building', 'secondary'] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const MIN_TERM_YEARS = 5;
export const MAX_TERM_YEARS = 30;

/** What a borrower submits to get offers. */
export interface Application {
  price: Decimal;
  downPayment: Decimal;
  termYears: number;
  propertyType: PropertyType;
  familyProgram: boolean; // the borrower meets the family mortgage program conditions
}

/** A bank mortgage program. Percent values are plain numbers: 6 means 6%. */
export interface Program {
  id: string;
  name: string;
  annualRate: Decimal;
  minDownPaymentPercent: Decimal;
  propertyTypes: PropertyType[]; // allowed property types; empty means any
  familyProgramOnly: boolean;
}

/** Program terms to change; omitted fields stay as they are. */
export interface TermsUpdate {
  annualRate?: Decimal;
  minDownPaymentPercent?: Decimal;
}

export interface Payment {
  monthly: Decimal; // fixed monthly payment
  total: Decimal; // monthly × number of months
  overpayment: Decimal; // total − principal
}

export const REASON_CODES = ['down_payment_too_low', 'property_type_not_allowed', 'family_program_required'] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

/** Why a program is unavailable. Clients branch on codes; messages are for people. */
export interface Reason {
  code: ReasonCode;
  message: string;
}

/** The outcome of matching an application against one program. */
export interface Offer {
  program: Program;
  loanAmount: Decimal;
  payment?: Payment; // absent when the program is unavailable
  reasons: Reason[]; // empty when available
}

/** The fictional programs the service starts with. */
export function defaultPrograms(): Program[] {
  return [
    {
      id: 'bank-a',
      name: 'Bank A',
      annualRate: new Dec(6),
      minDownPaymentPercent: new Dec(20),
      propertyTypes: ['new_building'],
      familyProgramOnly: true,
    },
    {
      id: 'bank-b',
      name: 'Bank B',
      annualRate: new Dec(12),
      minDownPaymentPercent: new Dec(30),
      propertyTypes: [],
      familyProgramOnly: false,
    },
    {
      id: 'bank-c',
      name: 'Bank C',
      annualRate: new Dec(14),
      minDownPaymentPercent: new Dec(15),
      propertyTypes: [],
      familyProgramOnly: false,
    },
  ];
}
