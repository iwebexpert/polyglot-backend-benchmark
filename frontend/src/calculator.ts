import type { CalculateRequest, PropertyType } from '@mortgage-lab/contracts';
import { zCalculateRequest, zMoneyInput } from '@mortgage-lab/contracts/zod';

import { type FieldErrors, zodErrors } from './errors.ts';

/** Form state: inputs hold raw text, the request is built on submit. */
export type CalculatorValues = {
  price: string;
  downPayment: string;
  termYears: string;
  propertyType: PropertyType;
  familyProgram: boolean;
};
export type CalculatorField = keyof CalculatorValues;
export const calculatorFields: readonly CalculatorField[] = [
  'price',
  'downPayment',
  'termYears',
  'propertyType',
  'familyProgram',
];

/** Calculated on page load; checked by the compiler against the generated type. */
export const initialRequest: CalculateRequest = {
  price: '500000',
  downPayment: '100000',
  termYears: 30,
  propertyType: 'new_building',
  familyProgram: true,
};

export const initialValues: CalculatorValues = { ...initialRequest, termYears: String(initialRequest.termYears) };

/** Accepts "500,000" and "1 500.50": thousands separators are dropped, "." is the decimal point. */
export const normalizeDecimal = (value: string): string => value.replace(/[\s,]/g, '');

/** Exact amount in cents; the input already matches the MoneyInput pattern. */
const cents = (amount: string): bigint => {
  const [dollars, fraction = ''] = amount.split('.');
  return BigInt(dollars + fraction.padEnd(2, '0'));
};

// zCalculateRequest is generated from Go: types, required fields, patterns,
// the termYears range and the propertyType enum come from there.
// Cross-field rules do not travel through OpenAPI. They are repeated here
// for instant feedback and must match the backends' business rules; the API
// checks them again either way.
const withBusinessRules = zCalculateRequest.superRefine((req, ctx) => {
  // Zod 4 runs this even when a field failed its pattern (a "continuable" issue):
  // compare only well-formed amounts.
  if (!zMoneyInput.safeParse(req.price).success || !zMoneyInput.safeParse(req.downPayment).success) return;
  if (cents(req.price) <= 0n) {
    ctx.addIssue({ code: 'custom', path: ['price'], message: 'Price must be greater than 0' });
  }
  if (cents(req.downPayment) >= cents(req.price)) {
    ctx.addIssue({ code: 'custom', path: ['downPayment'], message: 'Down payment must be less than the price' });
  }
});

export type ValidationResult =
  | { ok: true; request: CalculateRequest }
  | { ok: false; errors: FieldErrors<CalculatorField> };

export function validateCalculator(form: CalculatorValues, checkBusinessRules: boolean): ValidationResult {
  const schema = checkBusinessRules ? withBusinessRules : zCalculateRequest;
  const result = schema.safeParse({
    ...form,
    price: normalizeDecimal(form.price),
    downPayment: normalizeDecimal(form.downPayment),
    termYears: form.termYears.trim() === '' ? undefined : Number(form.termYears),
  });
  return result.success ? { ok: true, request: result.data } : { ok: false, errors: zodErrors(result.error) };
}
