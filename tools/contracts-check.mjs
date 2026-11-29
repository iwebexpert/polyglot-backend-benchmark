// Contract compatibility: generates TypeScript types and Zod schemas from each
// backend's OpenAPI document with the same tool the frontend uses (hey-api),
// then checks that
//   1. every API type is mutually assignable to the reference (Go) type (tsc);
//   2. the Zod schemas accept and reject the same payloads.
//
//   node contracts-check.mjs [--json result.json]   (no backend needs to run: the committed specs are used)
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createClient } from '@hey-api/openapi-ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = fileURLToPath(new URL('.contracts/', import.meta.url));
const specs = {
  go: `${root}backend-go/openapi.yaml`,
  nest: `${root}backend-nest/openapi.json`,
  dotnet: `${root}backend-dotnet/openapi.json`,
  kotlin: `${root}backend-kotlin/openapi.json`,
  rust: `${root}backend-rust/openapi.json`,
  java: `${root}backend-java/openapi.json`,
  php: `${root}backend-php/openapi.json`,
  python: `${root}backend-python/openapi.json`,
};
const [reference, ...others] = Object.keys(specs);
const jsonIndex = process.argv.indexOf('--json');
const jsonFile = jsonIndex > 0 ? process.argv[jsonIndex + 1] : undefined;
const report = { reference, types: {}, zod: {} };

rmSync(out, { recursive: true, force: true });
for (const [name, input] of Object.entries(specs)) {
  await createClient({
    input,
    output: { path: `${out}${name}`, module: { extension: '.ts' } },
    plugins: ['@hey-api/typescript', 'zod'],
    logs: { level: 'silent' },
  });
}

// 1. Types ------------------------------------------------------------------
const apiTypes = ['CalculateRequest', 'CalculateResponse', 'Offer', 'Payment', 'Reason', 'ReasonCode', 'PropertyType',
  'Program', 'ProgramList', 'UpdateProgramRequest', 'Money', 'MoneyInput', 'Percent'];
const errorTypes = ['ErrorModel', 'ErrorDetail']; // framework-specific error models: informational
const lines = [
  ...Object.keys(specs).map((n) => `import type * as ${n} from './${n}/types.gen.ts';`),
  'type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;',
  'declare function same<T extends true>(): void;',
];
const checks = [];
for (const other of others)
  for (const type of [...apiTypes, ...errorTypes]) {
    checks.push({ other, type, line: lines.length + 1 });
    lines.push(`same<Same<${reference}.${type}, ${other}.${type}>>();`);
  }
writeFileSync(`${out}compat.ts`, lines.join('\n'));
let tscOutput = '';
try {
  execFileSync(`${root}node_modules/.bin/tsc`, ['--noEmit', '--strict', '--skipLibCheck', '--target', 'es2023', '--module', 'nodenext',
    '--allowImportingTsExtensions', `${out}compat.ts`], { encoding: 'utf8' });
} catch (error) {
  tscOutput = error.stdout;
}
const failedLines = new Set([...tscOutput.matchAll(/compat\.ts\((\d+),/g)].map((m) => Number(m[1])));

console.log(`TypeScript types generated from each spec, compared with ${reference}:`);
let failed = false;
for (const other of others) {
  const differ = checks.filter((c) => c.other === other && failedLines.has(c.line)).map((c) => c.type);
  const apiDiffer = differ.filter((t) => apiTypes.includes(t));
  failed ||= apiDiffer.length > 0;
  report.types[other] = { identical: apiTypes.length - apiDiffer.length, total: apiTypes.length, different: apiDiffer, errorModelDiffers: differ.filter((t) => errorTypes.includes(t)) };
  console.log(`  ${other}: ${apiTypes.length - apiDiffer.length}/${apiTypes.length} API types identical` +
    (apiDiffer.length ? `; DIFFERENT: ${apiDiffer.join(', ')}` : '') +
    (differ.some((t) => errorTypes.includes(t)) ? `; error model differs (informational): ${differ.filter((t) => errorTypes.includes(t)).join(', ')}` : ''));
}

// 2. Zod behaviour ------------------------------------------------------------
const zods = Object.fromEntries(
  await Promise.all(Object.keys(specs).map(async (n) => [n, await import(`${out}${n}/zod.gen.ts`)])),
);
const valid = { price: '500000', downPayment: '100000', termYears: 30, propertyType: 'new_building', familyProgram: true };
const samples = {
  zCalculateRequest: [
    valid,
    { ...valid, termYears: 5 }, { ...valid, termYears: 30 }, { ...valid, termYears: 4 }, { ...valid, termYears: 31 },
    { ...valid, termYears: 20.5 }, { ...valid, termYears: '20' }, { ...valid, price: 500000 }, { ...valid, price: '100.001' },
    { ...valid, price: '-1' }, { ...valid, price: '999999999999.99' }, { ...valid, price: '1000000000000' },
    { ...valid, propertyType: 'villa' }, { ...valid, familyProgram: undefined },
  ],
  zUpdateProgramRequest: [{ annualRate: '5.5' }, { annualRate: '99.99' }, { annualRate: '100' }, { annualRate: 5 }, { minDownPaymentPercent: '0' }],
  zCalculateResponse: [
    { offers: [{ programId: 'bank-b', programName: 'Bank B', available: false, annualRate: '12.00', loanAmount: '400000.00',
      reasons: [{ code: 'down_payment_too_low', message: 'm' }] }] },
    { offers: [{ programId: 'bank-a', programName: 'Bank A', available: true, annualRate: '6.00', loanAmount: '400000.00', reasons: [],
      payment: { monthly: '2398.20', total: '863352.00', overpayment: '463352.00' } }] },
    { offers: [{ programId: 'x', programName: 'X', available: true, annualRate: '6.00', loanAmount: '400000.0', reasons: [] }] },
    { offers: [{ programId: 'x', programName: 'X', available: true, annualRate: '6.00', loanAmount: '1.00', reasons: [{ code: 'other', message: 'm' }] }] },
  ],
};
console.log('Zod schemas generated from each spec, same payloads:');
for (const [schema, payloads] of Object.entries(samples)) {
  const verdicts = Object.fromEntries(Object.entries(zods).map(([n, z]) => [n, payloads.map((p) => z[schema].safeParse(p).success)]));
  const mismatches = others.filter((o) => JSON.stringify(verdicts[o]) !== JSON.stringify(verdicts[reference]));
  failed ||= mismatches.length > 0;
  report.zod[schema] = { payloads: payloads.length, mismatches };
  console.log(`  ${schema}: ${payloads.length} payloads, ` +
    (mismatches.length ? `DIFFERENT verdicts: ${mismatches.map((o) => `${o} ${JSON.stringify(verdicts[o])} vs ${JSON.stringify(verdicts[reference])}`).join('; ')}` : 'same verdicts in all backends'));
}
mkdirSync(out, { recursive: true });
if (jsonFile) writeFileSync(jsonFile, `${JSON.stringify({ ...report, passed: !failed }, null, 2)}\n`);
process.exitCode = failed ? 1 : 0;
