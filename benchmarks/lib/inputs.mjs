// Deterministic inputs shared by all benchmarks: the same seed gives the same
// requests and the same in-process workloads for every backend.

export function rng(seed) {
  let state = seed >>> 0;
  const next = () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const int = (a, b) => a + Math.floor(next() * (b - a + 1));
  return { next, int, pick: (xs) => xs[int(0, xs.length - 1)] };
}

const cents = (r, minDollars, maxDollars) => `${r.int(minDollars, maxDollars)}.${String(r.int(0, 99)).padStart(2, '0')}`;

/** Valid loan applications with varied amounts, terms and eligibility outcomes. */
export function applications(count, seed) {
  const r = rng(seed);
  return Array.from({ length: count }, () => {
    const price = r.int(50_000, 3_000_000);
    const share = r.pick([5, 10, 15, 18, 20, 25, 30, 40, 50]);
    const down = Math.floor((price * share) / 100) + r.int(0, 999);
    return {
      price: `${price}.${String(r.int(0, 99)).padStart(2, '0')}`,
      downPayment: String(Math.min(down, price - 1)),
      termYears: r.int(5, 30),
      propertyType: r.pick(['new_building', 'secondary']),
      familyProgram: r.next() < 0.5,
    };
  });
}

/** Annuity inputs: principals, rates with up to two decimals, terms of 5–30 years. */
export function annuities(count, seed) {
  const r = rng(seed);
  const list = [{ principal: '400000.00', rate: '6.5', months: 360 }]; // the single-calculation case
  while (list.length < count) {
    list.push({ principal: cents(r, 10_000, 2_000_000), rate: `${r.int(0, 24)}.${String(r.int(1, 99)).padStart(2, '0')}`, months: r.int(5, 30) * 12 });
  }
  return list;
}

/** The programs every backend starts with, in the wire format. */
export const defaultPrograms = [
  { id: 'bank-a', name: 'Bank A', annualRate: '6.00', minDownPaymentPercent: '20.00', propertyTypes: ['new_building'], familyProgramOnly: true },
  { id: 'bank-b', name: 'Bank B', annualRate: '12.00', minDownPaymentPercent: '30.00', propertyTypes: [], familyProgramOnly: false },
  { id: 'bank-c', name: 'Bank C', annualRate: '14.00', minDownPaymentPercent: '15.00', propertyTypes: [], familyProgramOnly: false },
];
