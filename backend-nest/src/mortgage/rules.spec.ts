import { describe, expect, it } from 'vitest';

import { invalidFields, validApplication } from '../../test/fixtures.js';
import {
  type Application,
  checkEligibility,
  Dec,
  defaultPrograms,
  MAX_TERM_YEARS,
  MIN_TERM_YEARS,
  type Program,
  type PropertyType,
  type ReasonCode,
  rules,
  validateApplication,
} from './index.js';

describe('validateApplication', () => {
  it.each<[string, Partial<Application>, string[]]>([
    ['valid', {}, []],
    ['zero down payment', { downPayment: new Dec(0) }, []],
    ['down payment one cent below price', { downPayment: new Dec('9999999.99') }, []],
    ['term at lower bound', { termYears: MIN_TERM_YEARS }, []],
    ['term at upper bound', { termYears: MAX_TERM_YEARS }, []],

    ['term below lower bound', { termYears: MIN_TERM_YEARS - 1 }, ['termYears']],
    ['term above upper bound', { termYears: MAX_TERM_YEARS + 1 }, ['termYears']],
    ['negative down payment', { downPayment: new Dec('-0.01') }, ['downPayment']],
    ['down payment equal to price', { downPayment: new Dec('10000000') }, ['downPayment']],
    ['unknown property type', { propertyType: 'villa' as PropertyType }, ['propertyType']],
    // Price 0 also makes the down payment not less than the price: both are reported.
    ['zero price', { price: new Dec(0) }, ['price', 'downPayment']],
    [
      'every violation is reported',
      { price: new Dec(-1), downPayment: new Dec(-2), termYears: 0, propertyType: '' as PropertyType },
      ['price', 'downPayment', 'termYears', 'propertyType'],
    ],
  ])('%s', (_, change, want) => {
    expect(invalidFields(() => validateApplication({ ...validApplication(), ...change }))).toEqual(want);
  });
});

describe('eligibility rules', () => {
  const program: Program = {
    id: 'p',
    name: 'P',
    annualRate: new Dec(6),
    minDownPaymentPercent: new Dec(20),
    propertyTypes: ['new_building'],
    familyProgramOnly: true,
  };

  it.each<[string, keyof typeof rules, Partial<Program>, Partial<Application>, ReasonCode | undefined]>([
    ['down payment exactly at minimum', 'minDownPayment', {}, {}, undefined],
    ['down payment one cent below minimum', 'minDownPayment', {}, { downPayment: new Dec('1999999.99') }, 'down_payment_too_low'],
    [
      'fractional minimum, just enough',
      'minDownPayment',
      { minDownPaymentPercent: new Dec('15.5') },
      { price: new Dec('1234567.89'), downPayment: new Dec('191358.03') },
      undefined,
    ],
    [
      'fractional minimum, one cent short',
      'minDownPayment',
      { minDownPaymentPercent: new Dec('15.5') },
      { price: new Dec('1234567.89'), downPayment: new Dec('191358.02') },
      'down_payment_too_low',
    ],
    ['allowed property type', 'allowedPropertyType', {}, {}, undefined],
    ['disallowed property type', 'allowedPropertyType', {}, { propertyType: 'secondary' }, 'property_type_not_allowed'],
    ['empty list allows any type', 'allowedPropertyType', { propertyTypes: [] }, { propertyType: 'secondary' }, undefined],
    ['family program met', 'familyProgramOnly', {}, {}, undefined],
    ['family program not met', 'familyProgramOnly', {}, { familyProgram: false }, 'family_program_required'],
    ['family program not required', 'familyProgramOnly', { familyProgramOnly: false }, { familyProgram: false }, undefined],
  ])('%s', (_, rule, programChange, appChange, want) => {
    expect(rules[rule]({ ...program, ...programChange }, { ...validApplication(), ...appChange })?.code).toBe(want);
  });

  it('reports every reason', () => {
    const app = { ...validApplication(), downPayment: new Dec(1000000), propertyType: 'secondary', familyProgram: false } as const;
    expect(checkEligibility(defaultPrograms()[0], app).map((r) => r.code)).toEqual([
      'down_payment_too_low',
      'property_type_not_allowed',
      'family_program_required',
    ]);
  });

  it('explains the required down payment', () => {
    const app = { ...validApplication(), downPayment: new Dec(1000000) };
    expect(rules.minDownPayment({ ...program, minDownPaymentPercent: new Dec(30) }, app)?.message).toBe(
      'down payment must be at least 30% of the price (3000000.00)',
    );
  });
});
