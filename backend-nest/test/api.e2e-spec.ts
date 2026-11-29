import { readFile } from 'node:fs/promises';

import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CalculateResponse, ErrorModel, Program, ProgramList } from '../src/api/contract.js';
import { createApp } from '../src/app.js';

let app: NestExpressApplication;
let document: unknown;

beforeEach(async () => {
  ({ app, document } = await createApp({ logger: false }));
  await app.init();
});
afterEach(() => app.close());

const api = () => request(app.getHttpServer());

const validRequest = {
  price: '10000000',
  downPayment: '2000000',
  termYears: 20,
  propertyType: 'new_building',
  familyProgram: true,
};

/** Asserts a 422 problem response and returns its sorted error locations. */
function errorLocations(res: request.Response): string[] {
  expect(res.status).toBe(422);
  expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  return (ErrorModel.parse(res.body).errors ?? []).map((e) => e.location ?? '').sort();
}

describe('GET /api/programs', () => {
  it('lists programs', async () => {
    const res = await api().get('/api/programs').expect(200);
    expect(res.body).toEqual({
      programs: [
        { id: 'bank-a', name: 'Bank A', annualRate: '6.00', minDownPaymentPercent: '20.00', propertyTypes: ['new_building'], familyProgramOnly: true },
        { id: 'bank-b', name: 'Bank B', annualRate: '12.00', minDownPaymentPercent: '30.00', propertyTypes: [], familyProgramOnly: false },
        { id: 'bank-c', name: 'Bank C', annualRate: '14.00', minDownPaymentPercent: '15.00', propertyTypes: [], familyProgramOnly: false },
      ],
    });
  });
});

describe('POST /api/calculate', () => {
  it('calculates offers', async () => {
    const res = await api().post('/api/calculate').send(validRequest).expect(200);
    expect(res.body).toEqual({
      offers: [
        {
          programId: 'bank-a', programName: 'Bank A', available: true, annualRate: '6.00', loanAmount: '8000000.00', reasons: [],
          payment: { monthly: '57314.48', total: '13755475.20', overpayment: '5755475.20' },
        },
        {
          programId: 'bank-b', programName: 'Bank B', available: false, annualRate: '12.00', loanAmount: '8000000.00',
          reasons: [{ code: 'down_payment_too_low', message: 'down payment must be at least 30% of the price (3000000.00)' }],
        },
        {
          programId: 'bank-c', programName: 'Bank C', available: true, annualRate: '14.00', loanAmount: '8000000.00', reasons: [],
          payment: { monthly: '99481.66', total: '23875598.40', overpayment: '15875598.40' },
        },
      ],
    });
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    // Stage 1: structure, checked by the Zod schema.
    ['term below minimum', { termYears: 4 }, ['body.termYears']],
    ['term above maximum', { termYears: 31 }, ['body.termYears']],
    ['unknown property type', { propertyType: 'villa' }, ['body.propertyType']],
    ['amount as JSON number', { price: 10000000 }, ['body.price']],
    ['negative amount', { downPayment: '-1' }, ['body.downPayment']],
    ['three fractional digits', { price: '100.001' }, ['body.price']],
    // Unlike Huma, Zod points at the missing property itself.
    ['missing field', { familyProgram: undefined }, ['body.familyProgram']],
    ['unknown field', { income: '1' }, ['body.income']],
    ['several structural errors', { termYears: 3, propertyType: 'villa' }, ['body.propertyType', 'body.termYears']],
    // Business rules run only on structurally valid input.
    ['structure is checked first', { termYears: 3, downPayment: '20000000' }, ['body.termYears']],

    // Stage 2: business rules, checked by the domain code.
    ['zero price', { price: '0', downPayment: '0' }, ['body.downPayment', 'body.price']],
    ['down payment equal to price', { downPayment: '10000000' }, ['body.downPayment']],
  ])('rejects: %s', async (_, change, want) => {
    const res = await api()
      .post('/api/calculate')
      .send({ ...validRequest, ...change });
    expect(errorLocations(res)).toEqual(want);
  });

  it('reports business errors in the problem format', async () => {
    const res = await api()
      .post('/api/calculate')
      .send({ ...validRequest, downPayment: '10000000' });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      status: 422,
      title: 'Unprocessable Entity',
      detail: 'validation failed',
      errors: [{ location: 'body.downPayment', message: 'must be less than the property price', value: '10000000' }],
    });
  });
});

describe('PATCH /api/programs/:id', () => {
  it('updates terms used by the next calculation', async () => {
    const res = await api().patch('/api/programs/bank-b').send({ annualRate: '5.5', minDownPaymentPercent: '20' }).expect(200);
    expect(res.body).toEqual({
      id: 'bank-b', name: 'Bank B', annualRate: '5.50', minDownPaymentPercent: '20.00', propertyTypes: [], familyProgramOnly: false,
    });

    const calc = await api().post('/api/calculate').send(validRequest).expect(200);
    expect(calc.body.offers[1]).toMatchObject({ available: true, annualRate: '5.50' });
  });

  it('returns 404 for an unknown program', async () => {
    await api().patch('/api/programs/missing').send({ annualRate: '5' }).expect(404);
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ['empty patch', {}, ['body']],
    ['rate out of pattern range', { annualRate: '100' }, ['body.annualRate']],
    ['rate as JSON number', { annualRate: 5 }, ['body.annualRate']],
    ['zero rate (business rule)', { annualRate: '0' }, ['body.annualRate']],
  ])('rejects: %s', async (_, body, want) => {
    expect(errorLocations(await api().patch('/api/programs/bank-a').send(body))).toEqual(want);
  });
});

describe('contract', () => {
  // The documented schemas are the Zod schemas, so parsing proves conformance.
  it('responses match the documented schemas', async () => {
    ProgramList.parse((await api().get('/api/programs')).body);
    CalculateResponse.parse((await api().post('/api/calculate').send(validRequest)).body);
    CalculateResponse.parse((await api().post('/api/calculate').send({ ...validRequest, propertyType: 'secondary', downPayment: '0' })).body);
    Program.parse((await api().patch('/api/programs/bank-c').send({ annualRate: '9.99' })).body);
    ErrorModel.parse((await api().patch('/api/programs/missing').send({ annualRate: '5' })).body);
  });

  it('serves the docs', async () => {
    await api().get('/docs').expect(200).expect('content-type', /text\/html/);
    await api().get('/openapi.json').expect(200);
    await api().get('/openapi.yaml').expect(200);
  });

  it('openapi.json is up to date: run `npm run openapi`', async () => {
    const committed = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'));
    expect(JSON.parse(JSON.stringify(document))).toEqual(committed);
  });
});
