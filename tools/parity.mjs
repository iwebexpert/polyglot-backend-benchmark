// Differential test: sends identical random requests to every backend and
// compares the answers with the first one (Go, the reference).
//
//   node parity.mjs [requests=3000] [seed=42] [--json results.json]
//
// Success bodies and business-rule errors must match exactly. Structural
// errors come from different validators (Huma, Zod, Pydantic, custom pre-binding ones)
// with different wording, so for them only the status and the error locations
// are compared. Every successful calculation of the reference backend is also
// checked against oracle.mjs, an independent exact implementation; since the
// other backends must match the reference byte for byte, the check covers them too.
import { writeFileSync } from 'node:fs';

import { assertUp, backends, call, resetPrograms } from './backends.mjs';
import { exactAnnuity, expectedOffers } from './oracle.mjs';

const args = process.argv.slice(2);
const jsonIndex = args.indexOf('--json');
const jsonFile = jsonIndex >= 0 ? args.splice(jsonIndex, 2)[1] : undefined;
const N = Number(args[0] ?? 3000);
const initialSeed = Number(args[1] ?? 42);
let seed = initialSeed;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (xs) => xs[int(0, xs.length - 1)];
const amount = (maxInt) => String(int(0, maxInt)) + pick(['', '.' + int(0, 9), '.' + String(int(0, 99)).padStart(2, '0')]);

// Messages of the domain rules, identical in all eight implementations.
const businessMessages = new Set([
  'must be greater than 0',
  'must not be negative',
  'must be less than the property price',
  'must be within 5..30 years',
  'unknown property type',
  'must be greater than 0 and less than 100',
  'must be at least 0 and less than 100',
]);
const isStructural = (r) => r.status === 422 && r.body.errors?.some((e) => !businessMessages.has(e.message));
const locations = (r) => (r.body.errors ?? []).map((e) => e.location).sort();
const canon = (v) =>
  JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));

const [[refName, refBase], ...others] = Object.entries(backends);
const stats = Object.fromEntries(others.map(([name]) => [name, { identical: 0, different: 0, diffs: [] }]));
const kinds = {};
// Oracle check of the reference answers: offers compared, mismatches, and how often
// exact arithmetic (no intermediate rounding) would give a different cent.
const oracle = { offers: 0, mismatches: 0, examples: [], exactDiffers: 0, exactExamples: [] };
let programs; // current terms, as the reference reports them

function checkWithOracle(body, answer) {
  const expected = expectedOffers(body, programs);
  answer.offers.forEach((offer, i) => {
    const e = expected[i];
    oracle.offers++;
    const actual = {
      programId: offer.programId,
      available: offer.available,
      loanAmount: offer.loanAmount,
      reasons: offer.reasons.map((r) => r.code),
      payment: offer.payment,
    };
    if (canon(actual) !== canon(e)) {
      oracle.mismatches++;
      if (oracle.examples.length < 3) oracle.examples.push({ body, actual, expected: e });
    }
    if (e.payment) {
      const program = programs.find((p) => p.id === e.programId);
      const exact = exactAnnuity(e.loanAmount, program.annualRate, body.termYears * 12);
      if (exact.monthly !== e.payment.monthly) {
        oracle.exactDiffers++;
        if (oracle.exactExamples.length < 5) {
          oracle.exactExamples.push({ loan: e.loanAmount, rate: program.annualRate, months: body.termYears * 12, policy: e.payment.monthly, exact: exact.monthly });
        }
      }
    }
  });
}

async function compare(method, path, body) {
  const [ref, ...answers] = await Promise.all(Object.values(backends).map((base) => call(base, method, path, body)));
  const structural = isStructural(ref);
  const kind = ref.status === 200 ? 'success' : structural ? 'structural error' : `error ${ref.status}`;
  kinds[kind] = (kinds[kind] ?? 0) + 1;
  if (ref.status === 200 && path === '/api/calculate') checkWithOracle(body, ref.body);
  if (ref.status === 200 && method === 'PATCH') programs = programs.map((p) => (p.id === ref.body.id ? ref.body : p));
  const norm = (r) => (structural ? { status: r.status, locations: locations(r) } : r);
  others.forEach(([name], i) => {
    const s = stats[name];
    if (canon(norm(ref)) === canon(norm(answers[i]))) s.identical++;
    else {
      s.different++;
      if (s.diffs.length < 3) s.diffs.push({ method, path, body, [refName]: norm(ref), [name]: norm(answers[i]) });
    }
  });
}

for (const [name, base] of Object.entries(backends)) await assertUp(name, base);
await Promise.all(Object.values(backends).map(resetPrograms));
programs = (await call(refBase, 'GET', '/api/programs')).body.programs;

for (let i = 0; i < N; i++) {
  if (i % 50 === 0) {
    // Change program terms on every backend in the same order.
    const id = pick(['bank-a', 'bank-b', 'bank-c', 'missing']);
    const patch = pick([
      { annualRate: amount(99) },
      { minDownPaymentPercent: amount(99) },
      { annualRate: amount(99), minDownPaymentPercent: amount(60) },
      {},
    ]);
    await compare('PATCH', `/api/programs/${id}`, patch);
    await compare('GET', '/api/programs');
  }
  const price = rnd() < 0.05 ? '0' : amount(pick([999, 999999, 99999999, 999999999999]));
  const share = pick([0, 0.1, 0.149, 0.15, 0.2, 0.3, 0.5, 0.99, 1, 1.2]);
  const body = {
    price,
    downPayment: rnd() < 0.1 ? amount(999999999999) : (Number(price) * share).toFixed(pick([0, 1, 2])),
    termYears: rnd() < 0.1 ? int(0, 40) : int(5, 30),
    propertyType: rnd() < 0.05 ? 'villa' : pick(['new_building', 'secondary']),
    familyProgram: rnd() < 0.5,
  };
  if (rnd() < 0.03) body.price = Number(body.price); // wrong JSON type
  if (rnd() < 0.03) body.termYears = String(body.termYears); // number sent as a string
  if (rnd() < 0.03) body.extra = 'x'; // unknown property
  await compare('POST', '/api/calculate', body);
}

await Promise.all(Object.values(backends).map(resetPrograms));

console.log(`reference: ${refName}; cases by reference answer:`, kinds);
for (const [name, s] of Object.entries(stats)) {
  console.log(`${name}: identical ${s.identical}, different ${s.different}`);
  for (const d of s.diffs) console.log(JSON.stringify(d).slice(0, 1500));
}
console.log(`oracle (exact BigInt, documented rounding policy): ${oracle.offers} offers checked, ${oracle.mismatches} mismatches`);
for (const e of oracle.examples) console.log(JSON.stringify(e).slice(0, 1500));
console.log(`exact arithmetic without intermediate rounding: a different cent in ${oracle.exactDiffers} of the available offers`);
for (const e of oracle.exactExamples) console.log(`  ${JSON.stringify(e)}`);

if (jsonFile) {
  const summary = {
    requests: N,
    seed: initialSeed,
    reference: refName,
    casesByReferenceAnswer: kinds,
    backends: Object.fromEntries(Object.entries(stats).map(([name, s]) => [name, { identical: s.identical, different: s.different }])),
    oracle: { offersChecked: oracle.offers, mismatches: oracle.mismatches, exactArithmeticDiffers: oracle.exactDiffers, exactExamples: oracle.exactExamples },
  };
  writeFileSync(jsonFile, `${JSON.stringify(summary, null, 2)}\n`);
}
process.exitCode = Object.values(stats).some((s) => s.different) || oracle.mismatches ? 1 : 0;
