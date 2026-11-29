// What the generated contract gives a frontend, and what it does not.
//
//   npm run demo                                  Zod checks only
//   API_URL=http://localhost:8888 npm run demo    also calls the running API via the SDK

import { client } from './generated/client.gen.ts';
import { calculateOffers } from './generated/sdk.gen.ts';
import type { CalculateRequest } from './generated/types.gen.ts';
import { zCalculateRequest } from './generated/zod.gen.ts';

declare const process: { env: Record<string, string | undefined> };

const valid: CalculateRequest = {
  price: '500000',
  downPayment: '100000',
  termYears: 20,
  propertyType: 'new_building',
  familyProgram: true,
};

// Compile-time check: enums become string unions (`npm run check` fails without this error).
// @ts-expect-error 'villa' is not a PropertyType
const typo: CalculateRequest = { ...valid, propertyType: 'villa' };
void typo;

function check(label: string, value: unknown): void {
  const result = zCalculateRequest.safeParse(value);
  console.log(`${result.success ? 'pass' : 'FAIL'}  ${label}`);
  for (const issue of result.success ? [] : result.error.issues) {
    console.log(`      ${issue.path.join('.')}: ${issue.message}`);
  }
}

console.log('Rules carried over from Go into Zod automatically:');
check('valid request', valid);
check('termYears = 31', { ...valid, termYears: 31 });
check('price sent as a number', { ...valid, price: 500000 });
check('price with 3 fractional digits', { ...valid, price: '100.001' });
check('unknown propertyType', { ...valid, propertyType: 'villa' });
check('missing familyProgram', { ...valid, familyProgram: undefined });

console.log('\nGo business rules are NOT carried over: Zod accepts these, the API answers 422:');
check('downPayment >= price', { ...valid, downPayment: '1000000' });
check('price = 0', { ...valid, price: '0', downPayment: '0' });

if (process.env.API_URL) {
  client.setConfig({ baseUrl: process.env.API_URL });

  console.log('\nSDK call, response validated with Zod:');
  const { data } = await calculateOffers({ body: valid });
  for (const o of data?.offers ?? []) {
    const detail = o.payment ? `monthly ${o.payment.monthly}` : o.reasons.map((r) => r.code).join(', ');
    console.log(`  ${o.programName}: ${o.available ? 'available' : 'unavailable'}, ${detail}`);
  }

  const { error, response } = await calculateOffers({ body: { ...valid, downPayment: '1000000' } });
  console.log(`\nBusiness rule rejected by the API: ${response?.status}`);
  console.log(JSON.stringify(error, null, 2));
}
