// Independent reference implementation of the financial calculation.
//
// It shares no code and no decimal library with the eight backends: every value is
// an exact rational number built from BigInt, so the only rounding is the rounding
// the policy asks for. Two variants:
//
//   policyAnnuity  the documented rounding policy (docs/financial-arithmetic.md):
//                  r = rate / 1200 rounded to 20 places, g = (1 + r)^n computed
//                  exactly and rounded to 20 places, A = P·r·g / (g − 1) rounded to
//                  cents, half away from zero. All eight backends must match it.
//   exactAnnuity   the same formula without intermediate rounding: the
//                  mathematically exact payment, rounded to cents only at the end.
//                  It measures how far the policy itself is from exact arithmetic.

const SCALE = 20;
const TEN = 10n;

/** "123.45" → { n: 12345n, s: 2 }: an exact decimal as an integer and a scale. */
export function parseDecimal(text) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(text));
  if (!match) throw new Error(`not a decimal: ${text}`);
  const fraction = match[3] ?? '';
  const n = BigInt(match[2] + fraction);
  return { n: match[1] ? -n : n, s: fraction.length };
}

/** Integer division of non-negative values, rounding half away from zero. */
function divRound(num, den) {
  if (num < 0n || den <= 0n) throw new Error('divRound expects num >= 0 and den > 0');
  const q = num / den;
  return (num % den) * 2n >= den ? q + 1n : q;
}

const pow10 = (k) => TEN ** BigInt(k);

/** Formats an integer number of cents as "1234.50". */
export function formatCents(cents) {
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function payment(monthlyCents, principal, months) {
  const total = monthlyCents * BigInt(months);
  const principalCents = (principal.n * 100n) / pow10(principal.s); // principals have at most 2 places
  return { monthly: formatCents(monthlyCents), total: formatCents(total), overpayment: formatCents(total - principalCents) };
}

/** Monthly payment under the documented rounding policy. */
export function policyAnnuity(principalText, ratePercentText, months) {
  const P = parseDecimal(principalText);
  const rate = parseDecimal(ratePercentText);
  // r = rate / 1200, rounded to SCALE places: r20 / 10^SCALE.
  const r20 = divRound(rate.n * pow10(SCALE), 1200n * pow10(rate.s));
  if (r20 === 0n) return payment(divRound(P.n * 100n, pow10(P.s) * BigInt(months)), P, months);
  // g = (1 + r)^n exactly, then rounded to SCALE places: g20 / 10^SCALE.
  const base = pow10(SCALE) + r20;
  const g20 = divRound(base ** BigInt(months), pow10(SCALE * (months - 1)));
  // A = P·r·g / (g − 1), one rounding to cents.
  const cents = divRound(P.n * r20 * g20 * 100n, pow10(P.s + SCALE) * (g20 - pow10(SCALE)));
  return payment(cents, P, months);
}

/** Monthly payment with exact rational arithmetic, rounded to cents only at the end. */
export function exactAnnuity(principalText, ratePercentText, months) {
  const P = parseDecimal(principalText);
  const rate = parseDecimal(ratePercentText);
  // r = a / b exactly.
  const a = rate.n;
  const b = 1200n * pow10(rate.s);
  if (a === 0n) return payment(divRound(P.n * 100n, pow10(P.s) * BigInt(months)), P, months);
  const n = BigInt(months);
  // g = ((b + a) / b)^n;  A = P·(a/b)·g / (g − 1) = P·a·(b+a)^n / (b·((b+a)^n − b^n)).
  const gn = (b + a) ** n;
  const bn = b ** n;
  const cents = divRound(P.n * a * gn * 100n, pow10(P.s) * b * (gn - bn));
  return payment(cents, P, months);
}

/**
 * Expected offers for a valid application, as the API returns them (money fields only).
 * Programs use the wire format: { id, annualRate, minDownPaymentPercent, propertyTypes, familyProgramOnly }.
 */
export function expectedOffers(app, programs, annuity = policyAnnuity) {
  const price = parseDecimal(app.price);
  const down = parseDecimal(app.downPayment);
  const common = Math.max(price.s, down.s);
  const loanUnits = price.n * pow10(common - price.s) - down.n * pow10(common - down.s);
  const loan = `${loanUnits / pow10(common)}${common ? `.${String(loanUnits % pow10(common)).padStart(common, '0')}` : ''}`;
  const loanAmount = formatCents((loanUnits * 100n) / pow10(common));
  return programs.map((p) => {
    const min = parseDecimal(p.minDownPaymentPercent);
    // downPayment / price >= min / 100  ⇔  downPayment · 100 · 10^min.s >= price · min.n (same scales)
    const lhs = down.n * pow10(common - down.s) * 100n * pow10(min.s);
    const rhs = price.n * pow10(common - price.s) * min.n;
    const reasons = [];
    if (lhs < rhs) reasons.push('down_payment_too_low');
    if (p.propertyTypes.length > 0 && !p.propertyTypes.includes(app.propertyType)) reasons.push('property_type_not_allowed');
    if (p.familyProgramOnly && !app.familyProgram) reasons.push('family_program_required');
    return {
      programId: p.id,
      available: reasons.length === 0,
      loanAmount,
      reasons,
      payment: reasons.length === 0 ? annuity(loan, p.annualRate, app.termYears * 12) : undefined,
    };
  });
}
